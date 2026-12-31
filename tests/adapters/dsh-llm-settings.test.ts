import { test } from "node:test";
import assert from "node:assert/strict";
import { nativeLlm } from "../../src/adapters/dsh/settings/native-llm.js";
import { defaultLlmSettings, llmCredentialRef, type LlmSettings } from "../../src/shared/llm-settings.js";
import { NativeConfig } from "../../src/adapters/dsh/settings/config.js";

test("native settings register separately, watch endpoint changes and revoke removed credentials", async () => {
  let value: LlmSettings = { ...defaultLlmSettings }, watch!: () => Promise<void>, changed!: () => Promise<void>;
  const secrets = new Map<string, string>();
  const ctx = {
    settings: { register: (name: string, schema: any) => {
      assert.equal(name, "resume-grill-llm");
      assert.deepEqual(schema({}), defaultLlmSettings);
      return { get: () => value, watch: (f: typeof watch) => { watch = f; } };
    } },
    credentials: { describe: async (ref: string) => ({ configured: secrets.has(ref) }), resolve: async (ref: string) => ({ value: secrets.get(ref) }) },
    effect: (fn: () => unknown) => fn(),
    on: (name: string, fn: typeof changed) => { assert.equal(name, "credentials/reference-updated"); changed = fn; },
  };
  const previous = process.env.RESUME_LLM_ENABLED;
  delete process.env.RESUME_LLM_ENABLED;
  try {
    const llm = await nativeLlm(ctx);
    assert.equal(llm.enabled(), false);
    value = { ...value, provider: "custom", enabled: true, model: "mock", baseUrl: "https://one.example/v1" };
    const ref = llmCredentialRef(value.provider, value.baseUrl);
    secrets.set(ref, "native-credential-fixture");
    await watch();
    assert.equal(llm.enabled(), true);
    assert.doesNotMatch(JSON.stringify(llm.provider.currentMeta()), /credential-fixture/);
    value = { ...value, baseUrl: "https://two.example/v1" };
    assert.equal(llm.enabled(), false);
    await watch(); assert.equal(llm.enabled(), false);
    value = { ...value, baseUrl: "https://one.example/v1/" };
    await watch(); assert.equal(llm.enabled(), true);
    secrets.clear(); await changed(); assert.equal(llm.enabled(), false);
    value = { ...value, provider: "ollama", baseUrl: "" };
    await watch(); assert.equal(llm.enabled(), true);
    assert.equal(llm.provider.currentMeta().isLoopback, true);
  } finally {
    if (previous === undefined) delete process.env.RESUME_LLM_ENABLED;
    else process.env.RESUME_LLM_ENABLED = previous;
  }
});
test("volatile entry configuration takes precedence and reacts to boot reload", async () => {
  let reload!: () => Promise<void>;
  const config = { ...NativeConfig({ llmEnabled: true, llmProvider: "ollama" }), llmModel: "old" };
  const llm = await nativeLlm({
    effect: (f: () => unknown) => f(),
    on: (event: string, f: typeof reload) => { if (event === "app-boot/config-reload") reload = f; },
    settings: { register: () => assert.fail("entry config must take precedence") },
    credentials: { describe: async () => ({ configured: false }) },
  }, config);
  assert.equal(llm.enabled(), true);
  config.llmModel = "new";
  await reload();
  assert.equal(llm.provider.currentMeta().model, "new");
});
