export const bossSkipLabels = {
  history: "历史去重",
  unread: "岗位详情未核实",
  constraint: "用户限定条件不符",
  mismatch: "岗位方向或必备资格不符",
  strategy: "未达到本轮匹配要求",
  evidence: "判断依据不足",
  invalid_review: "模型输出未通过校验",
  legacy: "旧版模型判断（未复核）",
} as const;
export type BossSkipKind = keyof typeof bossSkipLabels;
export type BossSkip = { kind: BossSkipKind; reason: string };

// Older runs saved the reason and whether a verified JD had been read, but no category.
export function bossSkipKind(item: { skipKind?: BossSkipKind; jobId?: string; reason: string }): BossSkipKind {
  if (item.skipKind) return item.skipKind;
  if (!item.jobId) {
    if (item.reason === "该岗位已准备或处理过，或命中跳过已投公司的设置" ||
        item.reason === "已有其他渠道的投递记录") return "history";
    return "unread";
  }
  if (item.reason.startsWith("命中已保存的排除条件：")) return "constraint";
  if (["无法从工作地点核实指定城市", "已披露的薪资无法满足或核实所选范围",
    "模型判断缺少可核实的原文依据"].includes(item.reason)) return "evidence";
  return "legacy";
}
