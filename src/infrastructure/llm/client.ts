import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import {
  llmEndpoint,
  llmPresets,
  matchingModelPreset,
  sanitizeLlmError,
  type LlmJsonRequest,
  type LlmJsonResponse,
  type LlmMeta,
  type LlmProvider,
  type LlmProviderKind,
  type ResolvedLlmConfig,
} from "../../shared/llm-settings.js";
export type {
  LlmMessage,
  LlmJsonRequest,
  LlmJsonResponse,
  LlmProvider,
  ResolvedLlmConfig,
} from "../../shared/llm-settings.js";

const byteLimit = 512 * 1024;

function beforeAbort<T>(task: Promise<T>, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new Error("模型连接超时或已取消。"));
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    void task
      .then(
        (value) => {
          if (!signal.aborted) resolve(value);
        },
        (error) => {
          if (!signal.aborted) reject(error);
        },
      )
      .finally(() => signal.removeEventListener("abort", abort));
  });
}

type PinnedAddress = { address: string; family: number };

async function resolvePinnedAddress(
  url: URL,
  local: boolean,
): Promise<PinnedAddress> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const ipFamily = isIP(host);
  const addresses: PinnedAddress[] = ipFamily
    ? [{ address: host, family: ipFamily }]
    : await lookup(host, { all: true });
  const expectedRange = local ? "loopback" : "unicast";
  if (
    !addresses.length ||
    !addresses.every((a) => ipaddr.parse(a.address).range() === expectedRange)
  ) {
    throw new Error("模型地址不符合网络访问规则。");
  }
  return addresses[0];
}

function postJsonBounded(
  url: URL,
  pinned: PinnedAddress,
  headers: Record<string, string>,
  payload: string,
  signal: AbortSignal,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("模型连接超时或已取消。"));
      return;
    }
    const requester = url.protocol === "https:" ? httpsRequest : httpRequest;
    const bodyBytes = Buffer.from(payload, "utf8");
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      fn();
    };
    const req = requester(
      url,
      {
        method: "POST",
        signal,
        headers: {
          ...headers,
          "Content-Length": String(bodyBytes.byteLength),
        },
        family: pinned.family,
        lookup: (_hostname, options, cb) => {
          if (typeof options === "object" && options.all) {
            cb(null, [{ address: pinned.address, family: pinned.family }]);
          } else {
            cb(null, pinned.address, pinned.family);
          }
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          req.destroy();
          finish(() => reject(new Error("模型地址禁止重定向。")));
          return;
        }
        const chunks: Buffer[] = [];
        let bytes = 0;
        res.on("data", (chunk: Buffer | string) => {
          const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
          bytes += buf.byteLength;
          if (bytes > byteLimit) {
            res.destroy();
            req.destroy();
            finish(() => reject(new Error("模型响应超过 512 KiB。")));
            return;
          }
          chunks.push(buf);
        });
        res.on("end", () => {
          finish(() =>
            resolve({
              status,
              body: Buffer.concat(chunks).toString("utf8"),
            }),
          );
        });
        res.on("error", (error) => finish(() => reject(error)));
        res.on("close", () => {
          if (!res.complete) {
            finish(() => reject(new Error("模型连接提前中断。")));
          }
        });
      },
    );
    req.on("error", (error) => finish(() => reject(error)));
    req.end(bodyBytes);
  });
}

function jsonObject(content: string) {
  let start = -1,
    depth = 0,
    quoted = false,
    escaped = false;
  for (let i = 0; i < content.length; i++) {
    const c = content[i];
    if (depth === 0 && c !== "{") continue;
    if (quoted) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "{") {
      if (!depth) start = i;
      depth++;
    } else if (c === "}" && --depth === 0)
      return JSON.parse(content.slice(start, i + 1));
  }
  throw new Error("无效的模型 JSON。");
}

function meta(config?: LlmMeta): LlmMeta {
  if (!config) return {};
  const { provider, model, baseUrl, redactPii, isLoopback, timeoutMs } = config;
  return { provider, model, baseUrl, redactPii, isLoopback, timeoutMs };
}
function ready(config?: ResolvedLlmConfig) {
  return !!config && (!config.requiresApiKey || !!config.apiKey?.trim());
}

export function completionParameters(endpoint: ResolvedLlmConfig, maxTokens: number, temperature: number) {
  const preset = matchingModelPreset(endpoint);
  if (preset?.provider === "openai")
    return { max_completion_tokens: maxTokens, reasoning_effort: "low" };
  const sampling = { max_tokens: maxTokens, temperature };
  if (preset?.provider === "ollama") return { ...sampling, reasoning_effort: "none" };
  if (preset?.provider === "deepseek") return { ...sampling, thinking: { type: "disabled" } };
  if (preset?.provider === "dashscope") return { ...sampling, enable_thinking: false };
  // Saved 0.4.10 presets still need their provider-specific request fields.
  if (endpoint.baseUrl === llmPresets[endpoint.provider].baseUrl) {
    if (endpoint.provider === "openai" && endpoint.model === "gpt-5.4-mini")
      return { max_completion_tokens: maxTokens, reasoning_effort: "none" };
    if (endpoint.provider === "dashscope" && ["qwen-plus", "qwen-flash"].includes(endpoint.model))
      return { ...sampling, enable_thinking: false };
  }
  return sampling;
}

type Resolver = () =>
  | ResolvedLlmConfig
  | undefined
  | Promise<ResolvedLlmConfig | undefined>;

export class OpenAiCompatibleLlmClient implements LlmProvider {
  private initial?: LlmMeta;
  constructor(
    private readonly resolve: Resolver,
    private readonly snapshot?: () => LlmMeta | undefined,
  ) {
    if (!snapshot) {
      const set = (c?: ResolvedLlmConfig) => {
        this.initial = ready(c) ? meta(c) : undefined;
      };
      try {
        const c = resolve();
        if (c instanceof Promise) void c.then(set, () => set());
        else set(c);
      } catch {
        this.initial = undefined;
      }
    }
  }
  enabled() {
    return Boolean(this.snapshot ? this.snapshot() : this.initial);
  }
  currentMeta() {
    return meta(this.snapshot ? this.snapshot() : this.initial);
  }

  async completeJson(req: LlmJsonRequest): Promise<LlmJsonResponse> {
    let key: string | undefined;
    try {
      const started = Date.now();
      const timeout = AbortSignal.timeout(this.currentMeta().timeoutMs ?? 20000);
      const setupSignal = req.signal
        ? AbortSignal.any([req.signal, timeout])
        : timeout;
      let config: ResolvedLlmConfig | undefined;
      try {
        config = await beforeAbort(Promise.resolve(this.resolve()), setupSignal);
      } catch {
        throw new Error("无法读取模型配置。");
      }
      key = config?.apiKey?.trim();
      const endpoint = config && llmEndpoint(config);
      if (!endpoint || (endpoint.requiresApiKey && !key))
        throw new Error("模型未启用或缺少 API Key。");
      if (
        req.expectedMeta &&
        Object.entries(req.expectedMeta).some(
          ([k, v]) =>
            v !== undefined && endpoint[k as keyof typeof endpoint] !== v,
        )
      )
        throw new Error("模型设置已更改。");
      const deadline = AbortSignal.timeout(
        Math.max(1, endpoint.timeoutMs - (Date.now() - started)),
      );
      const signal = req.signal
        ? AbortSignal.any([deadline, req.signal])
        : deadline;
      signal.throwIfAborted();
      const url = new URL(endpoint.baseUrl + "/chat/completions");
      const pinned = await beforeAbort(
        resolvePinnedAddress(url, endpoint.isLoopback),
        signal,
      );
      const maxTokens = Math.min(
        4096,
        Math.max(16, Math.trunc(req.maxTokens ?? 2200)),
      );
      const temperature =
        typeof req.temperature === "number" &&
        Number.isFinite(req.temperature) &&
        req.temperature >= 0 &&
        req.temperature <= 1
          ? req.temperature
          : 0.1;
      let format = true,
        repaired = false;
      while (true) {
        if (this.snapshot) {
          const live = this.snapshot();
          if (
            !live ||
            Object.entries(meta(live)).some(
              ([k, v]) =>
                v !== undefined && endpoint[k as keyof typeof endpoint] !== v,
            )
          )
            throw new Error("模型设置已更改。");
        }
        const payload = JSON.stringify({
          model: endpoint.model,
          ...completionParameters(endpoint, maxTokens, temperature),
          messages: repaired
            ? [
                ...req.messages,
                {
                  role: "user",
                  content:
                    "Return one strict JSON object matching the requested schema.",
                },
              ]
            : req.messages,
          ...(format ? { response_format: { type: "json_object" } } : {}),
        });
        const { status, body } = await postJsonBounded(
          url,
          pinned,
          {
            "Content-Type": "application/json",
            ...(key ? { Authorization: "Bearer " + key } : {}),
          },
          payload,
          signal,
        );
        if (status < 200 || status >= 300) {
          if (
            status === 400 &&
            format &&
            /response_format|json_object/i.test(body)
          ) {
            format = false;
            continue;
          }
          throw new Error("模型返回 HTTP " + status);
        }
        // Terminal guard: never retry if response echoes credentials.
        if (key && body.includes(key)) throw new Error("模型响应包含敏感凭据。");
        let parsed: { json: unknown; promptTokens?: number; completionTokens?: number };
        try {
          const envelope = JSON.parse(body);
          const content = envelope?.choices?.[0]?.message?.content;
          if (typeof content !== "string") throw new Error();
          const json: unknown = jsonObject(content);
          const usage = envelope.usage;
          parsed = {
            json,
            promptTokens: Number.isSafeInteger(usage?.prompt_tokens)
              ? usage.prompt_tokens
              : undefined,
            completionTokens: Number.isSafeInteger(usage?.completion_tokens)
              ? usage.completion_tokens
              : undefined,
          };
        } catch {
          if (repaired) throw new Error("模型未返回有效 JSON。");
          repaired = true;
          continue;
        }
        if (key && JSON.stringify(parsed.json).includes(key)) {
          throw new Error("模型响应包含敏感凭据。");
        }
        return parsed;
      }
    } catch (error) {
      throw new Error(
        sanitizeLlmError(
          error instanceof Error ? error.message : "模型连接失败。",
          key,
        ),
      );
    }
  }
  async verify() {
    const start = Date.now();
    const { provider = "", model = "" } = this.currentMeta();
    try {
      const { json } = await this.completeJson({
        messages: [{ role: "user", content: 'Return only JSON {"ok":true}.' }],
        // GPT-6.2 counts reasoning and visible output against the same limit.
        maxTokens: provider === "openai" && model.startsWith("gpt-6.2-") ? 1024 : 32,
        temperature: 0,
      });
      if ((json as { ok?: boolean })?.ok !== true)
        throw new Error("模型检查响应无效。");
      return {
        provider,
        model,
        connected: true,
        latencyMs: Date.now() - start,
        message: "模型连接成功。",
      };
    } catch {
      return {
        provider,
        model,
        connected: false,
        latencyMs: Date.now() - start,
        message: "模型连接失败，请检查设置。",
      };
    }
  }
}

export function llmEnvironmentConfig(): ResolvedLlmConfig | undefined {
  const env = process.env;
  if (!/^(?:1|true)$/i.test(env.RESUME_LLM_ENABLED ?? "")) return;
  const endpoint = llmEndpoint({
    provider: env.RESUME_LLM_PROVIDER as LlmProviderKind | undefined,
    baseUrl: env.RESUME_LLM_BASE_URL,
    model: env.RESUME_LLM_MODEL,
    redactPii: !/^(?:0|false)$/i.test(env.RESUME_LLM_REDACT_PII ?? ""),
    timeoutMs: Number(env.RESUME_LLM_TIMEOUT_MS),
  });
  if (endpoint) return { ...endpoint, apiKey: env.RESUME_LLM_API_KEY };
}
export function createEnvLlmClient() {
  return new OpenAiCompatibleLlmClient(llmEnvironmentConfig, () => {
    const config = llmEnvironmentConfig();
    return ready(config) ? meta(config) : undefined;
  });
}
