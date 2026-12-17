import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer, type RequestListener } from "node:http";
import { once } from "node:events";
import { completionParameters, OpenAiCompatibleLlmClient } from "../../src/infrastructure/llm/client.js";
import { llmEndpoint, llmCredentialRef, llmModelPresets, matchingModelPreset, redactResumePii, restoreRedactedPii, sanitizeLlmError } from "../../src/shared/llm-settings.js";

const req = { messages: [{ role: "user" as const, content: "test JSON" }] };
const envelope = (content: string) => JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 12, completion_tokens: 4 } });
async function mock(t: TestContext, handler: RequestListener, apiKey?: string) {
  const server = createServer(handler).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>(done => { server.close(() => done()); server.closeAllConnections(); }));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const config = { ...llmEndpoint({ provider: "ollama", baseUrl: "http://127.0.0.1:" + address.port + "/v1", timeoutMs: 5000 })!, apiKey };
  return new OpenAiCompatibleLlmClient(() => config);
}
test("settings normalize endpoints, isolate credentials and reverse collision-free PII placeholders", () => {
  assert.equal(llmEndpoint({})?.provider, "deepseek");
  for (const baseUrl of ["http://10.0.0.1", "http://127.1", "http://2130706433", "file:///etc", "https://key@example.com", "https://example.com/?key=secret"])
    assert.equal(llmEndpoint({ provider: "custom", model: "m", baseUrl }), undefined);
  assert.equal(llmEndpoint({ provider: "openai", baseUrl: "http://127.0.0.1" }), undefined);
  assert.equal(llmEndpoint({ provider: "custom", model: "m", baseUrl: "http://[::1]:123/v1///", timeoutMs: 100 })?.timeoutMs, 5000);
  assert.equal(llmCredentialRef("openai"), llmCredentialRef("openai", "https://API.OPENAI.COM/v1/"));
  assert.notEqual(llmCredentialRef("openai"), llmCredentialRef("custom", "https://api.openai.com/v1"));
  const text = "[PHONE_1] 138-0013-8000 138-0013-8000 a+b@example.org 11010119900101001X";
  const r = redactResumePii(text);
  assert.equal(r.text, "[PHONE_1] [PHONE_2] [PHONE_2] [EMAIL_1] [ID_1]");
  assert.equal(restoreRedactedPii(r.text, r.replacements), text);
});
test("model presets round-trip with endpoint-specific request parameters", () => {
  for (const preset of llmModelPresets) {
    const endpoint = llmEndpoint(preset)!;
    assert.equal(matchingModelPreset(endpoint), preset);
    assert.equal(endpoint.requiresApiKey, preset.provider !== "ollama");
    const params = completionParameters(endpoint, 32, 0);
    const expected = { max_tokens: 32, temperature: 0 };
    switch (preset.provider) {
      case "openai": assert.deepEqual(params, { max_completion_tokens: 32, reasoning_effort: "low" }); break;
      case "dashscope": assert.deepEqual(params, { ...expected, enable_thinking: false }); break;
      case "deepseek": assert.deepEqual(params, { ...expected, thinking: { type: "disabled" } }); break;
      case "ollama": assert.deepEqual(params, { ...expected, reasoning_effort: "none" }); break;
    }
    const proxy = llmEndpoint({ ...preset, baseUrl: "https://example.com/v1" })!;
    assert.equal(matchingModelPreset(proxy), undefined);
    assert.deepEqual(completionParameters(proxy, 32, 0), expected);
  }
  assert.equal(llmEndpoint({ provider: "openai" })?.model, "gpt-4o-mini");
  assert.equal(llmEndpoint({ provider: "deepseek", model: "saved-model" })?.model, "saved-model");
});
test("saved models removed from the picker keep their previous request format", () => {
  const sampling = { max_tokens: 650, temperature: 0 };
  const legacy = [
    ["openai", "gpt-5.4-mini", { max_completion_tokens: 650, reasoning_effort: "none" }],
    ["dashscope", "qwen-flash", { ...sampling, enable_thinking: false }],
    ["dashscope", "qwen-plus", { ...sampling, enable_thinking: false }],
    ["ollama", "qwen2.5:7b", sampling],
    ["ollama", "qwen2.5:14b", sampling],
  ] as const;
  for (const [provider, model, expected] of legacy) {
    const endpoint = llmEndpoint({ provider, model })!;
    assert.equal(matchingModelPreset(endpoint), undefined);
    assert.deepEqual(completionParameters(endpoint, 650, 0), expected);
    const proxy = llmEndpoint({ provider, model, baseUrl: "https://example.com/v1" })!;
    assert.deepEqual(completionParameters(proxy, 650, 0), sampling);
  }
});
test("local completions support JSON, fenced objects, quoted braces, usage and verification", async t => {
  let calls = 0;
  const client = await mock(t, (request, res) => {
    assert.equal(request.url, "/v1/chat/completions");
    assert.equal(request.headers.authorization, "Bearer fixture-secret");
    res.end(envelope(calls++ === 0 ? '\x60\x60\x60json\n{"text":"a}b"}\n\x60\x60\x60' : '{"ok":true}'));
  }, "fixture-secret");
  assert.ok(client.enabled());
  assert.deepEqual(await client.completeJson(req), { json: { text: "a}b" }, promptTokens: 12, completionTokens: 4 });
  assert.equal((await client.verify()).connected, true);
  assert.equal(calls, 2);
});
test("400 response_format negotiation retries once without format", async t => {
  const bodies: any[] = [];
  const client = await mock(t, async (request, res) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    bodies.push(JSON.parse(body));
    if (bodies.length === 1) res.writeHead(400).end("unsupported response_format");
    else res.end(envelope('{"ok":true}'));
  });
  await client.completeJson(req);
  assert.deepEqual(bodies.map(b => b.response_format), [{ type: "json_object" }, undefined]);
});
test("invalid JSON has one repair attempt, including a non-JSON HTTP envelope", async t => {
  let calls = 0;
  const client = await mock(t, (_r, res) => res.end(++calls === 2 ? envelope('{"repaired":true}') : "invalid"));
  assert.deepEqual((await client.completeJson(req)).json, { repaired: true });
  await assert.rejects(client.completeJson(req), /JSON/);
  assert.equal(calls, 4);
});
test("redirects, auth errors, throttling and server errors are terminal and scrub secrets", async t => {
  for (const status of [302, 401, 403, 429, 500]) {
    let calls = 0;
    const client = await mock(t, (_req, res) => {
      calls++;
      res.writeHead(status, { Location: "/stolen" }).end("Bearer fixture-key");
    }, "fixture-key");
    await assert.rejects(client.completeJson(req), (e: Error) => !e.message.includes("fixture-key"));
    assert.equal(calls, 1);
  }
  let leakCalls = 0;
  const leaking = await mock(t, (_req, res) => {
    leakCalls++;
    res.end(envelope('{"echo":"fixture-key"}'));
  }, "fixture-key");
  await assert.rejects(leaking.completeJson(req), (e: Error) => !e.message.includes("fixture-key"));
  assert.equal(leakCalls, 1);
  assert.doesNotMatch(sanitizeLlmError("fixture-key Bearer another-token", "fixture-key"), /fixture-key|another-token/);
});
test("rejects oversized streamed replies and respects caller abort and configured deadline", async t => {
  const large = await mock(t, (_req, res) => { res.write("x".repeat(300000)); res.end("x".repeat(230000)); });
  await assert.rejects(large.completeJson(req), /512/);
  const slow = await mock(t, () => {});
  await assert.rejects(slow.completeJson({ ...req, signal: AbortSignal.timeout(30) }));
  const start = Date.now();
  await assert.rejects(slow.completeJson(req));
  assert.ok(Date.now() - start >= 4900 && Date.now() - start < 15000);
});
test("private, metadata, mapped, loopback and carrier-grade addresses fail before transport", async () => {
  for (const host of ["169.254.169.254", "10.0.0.1", "127.0.0.1", "[fc00::1]", "[::ffff:127.0.0.1]", "100.64.0.1"]) {
    const config = llmEndpoint({ provider: "openai", baseUrl: "https://" + host })!;
    const client = new OpenAiCompatibleLlmClient(() => ({ ...config, apiKey: "test" }));
    await assert.rejects(client.completeJson(req), /网络访问规则/);
  }
});
