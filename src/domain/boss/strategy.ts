import { z } from "zod";

export const bossMatchStrategy = z.enum(["precise", "balanced", "broad"]);
export type BossMatchStrategy = z.infer<typeof bossMatchStrategy>;
export const bossStrategies = {
  precise: { label: "精准投递", description: "方向高度匹配，核心技能有直接证据", accepted: ["match"] },
  balanced: { label: "均衡投递", description: "同方向有一项具体实践即可，接受框架不同或可迁移的经历", accepted: ["match", "partial_match"] },
  broad: { label: "广泛投递", description: "也投相近方向，有能迁移到具体职责的经历即可", accepted: ["match", "partial_match", "adjacent_match"] },
} satisfies Record<BossMatchStrategy, { label: string; description: string; accepted: string[] }>;

export const bossRunLabels = {
  running: "进行中", holding: "已暂停", stopping: "正在结束", ended: "已结束", finished: "已完成", paused: "已中断",
} as const;
export type BossRunState = keyof typeof bossRunLabels;
export function liveBossRun(status?: BossRunState) {
  return status === "running" || status === "holding" || status === "stopping";
}
