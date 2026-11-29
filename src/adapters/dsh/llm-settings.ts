import Schema from "@deepseek-ai/schemastery";
import { defaultLlmSettings, llmCredentialRef, llmEndpoint, type LlmSettings } from "../../shared/llm-settings.js";
import { llmEnvironmentConfig, OpenAiCompatibleLlmClient } from "../../infrastructure/llm/client.js";

const schema = Schema.object({
  enabled: Schema.boolean().default(false), provider: Schema.union(["deepseek", "openai", "ollama", "custom"]).default("deepseek"),
  baseUrl: Schema.string().default(""), model: Schema.string().default(""),
  redactPii: Schema.boolean().default(true), timeoutMs: Schema.number().default(20000),
});

export async function nativeLlm(ctx: any, entryConfig?: any) {
  const scope = !entryConfig && ctx.settings?.register?.("resume-grill-llm", schema, { applies: "live" });
  const settings = (): LlmSettings => {
    if (scope) return scope.get();
    const result = { ...defaultLlmSettings };
    for (const key of Object.keys(result) as (keyof LlmSettings)[]) {
      const field = entryConfig?.["llm" + key[0].toUpperCase() + key.slice(1)];
      const value = typeof field?.get === "function" ? field.get() : field;
      if (value !== undefined) Object.assign(result, { [key]: value });
    }
    return result;
  };
  let readyRef = "", generation = 0;
  const refresh = async () => {
    const turn = ++generation;
    readyRef = "";
    const value = settings(), endpoint = llmEndpoint(value);
    if (!value.enabled || !endpoint?.requiresApiKey) return;
    const ref = llmCredentialRef(value.provider, endpoint.baseUrl);
    try {
      const info = await ctx.credentials.describe(ref);
      if (turn === generation && info?.configured) readyRef = ref;
    } catch { /* A missing credential service disables remote analysis. */ }
  };
  await refresh();
  ctx.effect(() => scope ? scope.watch(refresh) : ctx.on("app-boot/config-reload", refresh));
  ctx.effect(() => ctx.on("credentials/reference-updated", refresh));
  const snapshot = () => {
    const value = settings();
    if (!value.enabled) {
      const env = llmEnvironmentConfig();
      if (!env || (env.requiresApiKey && !env.apiKey?.trim())) return;
      return llmEndpoint(env);
    }
    const endpoint = llmEndpoint(value);
    if (endpoint && (!endpoint.requiresApiKey || readyRef === llmCredentialRef(value.provider, endpoint.baseUrl))) return endpoint;
  };
  const provider = new OpenAiCompatibleLlmClient(async () => {
    const value = settings();
    if (!value.enabled) return llmEnvironmentConfig();
    const endpoint = snapshot();
    if (!endpoint) return;
    try {
      const apiKey = (await ctx.credentials?.resolve?.(llmCredentialRef(endpoint.provider, endpoint.baseUrl)))?.value;
      return { ...endpoint, apiKey };
    } catch {
      return endpoint.requiresApiKey ? undefined : endpoint;
    }
  }, snapshot);
  return { provider, enabled: () => provider.enabled(), refresh, verify: () => provider.verify() };
}
