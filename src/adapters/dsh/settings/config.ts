import Schema from "@deepseek-ai/schemastery";
import { z } from "zod";
import { capabilities } from "../../../shared/capabilities.js";
import { llmProviderKinds } from "../../../shared/llm-settings.js";

export const NativeConfig = Schema.object({
  llmEnabled: Schema.boolean().default(false).volatile(),
  llmProvider: Schema.union(llmProviderKinds).default("deepseek").volatile(),
  llmBaseUrl: Schema.string().default("").volatile(),
  llmModel: Schema.string().default("").volatile(),
  llmRedactPii: Schema.boolean().default(true).volatile(),
  llmTimeoutMs: Schema.number().default(20000).volatile(),
  address: Schema.string().default("").volatile(),
  provider: Schema.union(["qq", "163", "126", "custom"]).default("qq").volatile(),
  enabled: Schema.boolean().default(false).volatile(),
  host: Schema.string().default("").volatile(),
  port: Schema.number().default(465).volatile(),
  security: Schema.union(["tls", "starttls"]).default("tls").volatile(),
  // DSH exposes volatile fields to its settings client. The host reads this
  // selection once per mount so an edit cannot interrupt an active batch.
  disabledCapabilities: Schema.array(Schema.union(capabilities))
    .default([])
    .volatile(),
});

const disabledModules = z.array(z.enum(capabilities)).default([]);

export function activeCapabilities(disabled: unknown) {
  const value =
    disabled &&
    typeof disabled === "object" &&
    "get" in disabled &&
    typeof disabled.get === "function"
      ? disabled.get()
      : disabled;
  const excluded = new Set(disabledModules.parse(value));
  return capabilities.filter((capability) => !excluded.has(capability));
}
