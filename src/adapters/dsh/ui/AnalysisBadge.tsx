import type { AnalysisMeta } from "../../../domain/llm-analysis.js";

export function AnalysisBadge({ meta }: { meta?: AnalysisMeta }) {
  return <small className="rg-note">{meta?.mode === "llm-hybrid" ? `规则 + LLM 语义增强（${meta.model}）` : "规则引擎基线"}
    {meta?.fallbackReason && " · " + meta.fallbackReason}</small>;
}
