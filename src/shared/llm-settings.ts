// Empty model fields in older saved configurations still resolve to their original defaults.
export const llmPresets = {
  deepseek: { baseUrl: "https://api.deepseek.com/v1", model: "deepseek-flash", requiresApiKey: true },
  dashscope: { baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen-plus", requiresApiKey: true },
  openai: { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", requiresApiKey: true },
  ollama: { baseUrl: "http://127.0.0.1:11434/v1", model: "qwen2.5:14b", requiresApiKey: false },
  custom: { baseUrl: "", model: "", requiresApiKey: true },
} as const;
export type LlmProviderKind = keyof typeof llmPresets;
export const llmProviderKinds = Object.keys(llmPresets) as LlmProviderKind[];
export const llmModelPresets = [
  { provider: "deepseek", model: llmPresets.deepseek.model, label: "DeepSeek V4.1 Flash · 2026.10" },
  { provider: "deepseek", model: "deepseek-v4-pro", label: "DeepSeek V4 Pro · 2026.08" },
  { provider: "dashscope", model: "qwen4-35b-a3b", label: "百炼 Qwen4 35B-A3B · 2026.12" },
  { provider: "dashscope", model: "qwen4-max", label: "百炼 Qwen4 Max · 2026.11" },
  { provider: "openai", model: "gpt-6.2-sol", label: "OpenAI GPT-6.2 Sol · 2026.11" },
  { provider: "openai", model: "gpt-6.2-astra", label: "OpenAI GPT-6.2 Astra · 2026.11" },
  { provider: "ollama", model: "qwen4:35b-a3b", label: "本机 Qwen4 35B-A3B · 2026.12 · 下载约 37 GB" },
  { provider: "ollama", model: "granite4.2:3b", label: "本机 Granite 4.2 3B · 2026.08 · 下载约 2.2 GB" },
] as const satisfies ReadonlyArray<{ provider: LlmProviderKind; model: string; label: string }>;

export function matchingModelPreset(endpoint: ReturnType<typeof llmEndpoint>) {
  return llmModelPresets.find(preset => endpoint?.provider === preset.provider &&
    endpoint.model === preset.model && endpoint.baseUrl === llmPresets[preset.provider].baseUrl);
}
export type LlmSettings = {
  enabled: boolean; provider: LlmProviderKind; baseUrl: string; model: string; redactPii: boolean; timeoutMs: number;
};
export const defaultLlmSettings: LlmSettings = {
  enabled: false, provider: "deepseek", baseUrl: "", model: "", redactPii: true, timeoutMs: 20000,
};

export function llmEndpoint(settings: Partial<LlmSettings>) {
  const provider = settings.provider ?? defaultLlmSettings.provider;
  if (!Object.hasOwn(llmPresets, provider)) return;
  const preset = llmPresets[provider];
  try {
    const input = settings.baseUrl?.trim() || preset.baseUrl;
    const url = new URL(input);
    const model = settings.model?.trim() || preset.model;
    if (url.username || url.password || url.search || url.hash || !model || model.length > 200) return;
    // Check the original authority too: URL normalizes octal, integer and shortened IPv4 literals.
    const explicitLocal = /^(?:http|https):\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(input);
    if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && !explicitLocal) return;
    const isLoopback = explicitLocal && (provider === "ollama" || provider === "custom");
    if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback)) return;
    const timeoutMs = Number.isFinite(settings.timeoutMs)
      ? Math.min(60000, Math.max(5000, Math.trunc(settings.timeoutMs!))) : 20000;
    return { provider, baseUrl: url.href.replace(/\/+$/, ""), model, timeoutMs, isLoopback,
      redactPii: settings.redactPii !== false, requiresApiKey: provider !== "ollama" && !isLoopback };
  } catch { return; }
}

export function llmCredentialRef(provider: string, baseUrl?: string) {
  const endpoint = llmEndpoint({ provider: provider as LlmProviderKind, baseUrl, model: "credential" });
  const identity = provider + ":" + (endpoint?.baseUrl ?? "");
  return "RESUME_GRILL_LLM_" + Array.from(identity, c => c.codePointAt(0)!.toString(16).padStart(4, "0")).join("");
}

type Replacement = { token: string; value: string };
export function redactResumePii(text: string) {
  const replacements: Replacement[] = [];
  const counts = { PHONE: 0, EMAIL: 0, ID: 0 };
  const reserved = new Set(text.match(/\[(?:PHONE|EMAIL|ID)_\d+\]/g));
  const values = new Map<string, string>();
  const result = text.replace(/(?<EMAIL>[\w.+-]+@[\w.-]+\.[A-Za-z]{2,})|(?<ID>(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d))|(?<PHONE>(?<!\d)1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?!\d))/g,
    (value, email, id) => {
      const existing = values.get(value);
      if (existing) return existing;
      const kind = email ? "EMAIL" : id ? "ID" : "PHONE";
      let token: string;
      do { token = "[" + kind + "_" + ++counts[kind] + "]"; } while (reserved.has(token));
      replacements.push({ value, token });
      values.set(value, token);
      return token;
    });
  return { text: result, replacements };
}
export function restoreRedactedPii(text: string, replacements: ReadonlyArray<Replacement>) {
  const values = new Map(replacements.map(({ token, value }) => [token, value]));
  return text.replace(/\[(?:PHONE|EMAIL|ID)_\d+\]/g, token => values.get(token) ?? token);
}
export function sanitizeLlmError(message: string, apiKey?: string) {
  return (apiKey ? message.replaceAll(apiKey, "[redacted]") : message).replace(/Bearer\s+[^\s,"'}]+/gi, "[redacted]");
}

export type ResolvedLlmConfig = NonNullable<ReturnType<typeof llmEndpoint>> & { apiKey?: string };
export type LlmMeta = { provider?: string; model?: string; baseUrl?: string; redactPii?: boolean; isLoopback?: boolean; timeoutMs?: number };
export type LlmMessage = { role: "system" | "user"; content: string };
export type LlmJsonRequest = {
  messages: LlmMessage[];
  signal?: AbortSignal;
  expectedMeta?: LlmMeta;
  maxTokens?: number;
  temperature?: number;
};
export type LlmJsonResponse = { json: unknown; promptTokens?: number; completionTokens?: number };
export type ConnectionTest = { connected: boolean; provider: string; model: string; latencyMs: number; message: string };
export interface LlmProvider {
  enabled(): boolean;
  currentMeta(): LlmMeta;
  completeJson(req: LlmJsonRequest): Promise<LlmJsonResponse>;
  verify(): Promise<ConnectionTest>;
}
