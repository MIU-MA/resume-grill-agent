import { z } from "zod";

const amount = z.number({ error: "薪资金额必须是有效数字" }).positive("薪资金额必须大于零");
export const salaryFilter = z.object({
  period: z.enum(["month", "day"]),
  min: amount.optional(),
  max: amount.optional(),
}).refine(({ min, max }) => min !== undefined || max !== undefined, "至少填写一个薪资边界")
  .refine(({ min, max }) => min === undefined || max === undefined || min <= max, "薪资下限不能高于上限");
export type SalaryFilter = z.infer<typeof salaryFilter>;
export type SalaryMatch = "match" | "outside" | "different_period" | "unknown";

type PayPeriod = SalaryFilter["period"] | "year";
const periods: Record<string, PayPeriod> = {
  月薪: "month", 月: "month", 日薪: "day", 日: "day", 天: "day", 年薪: "year", 年包: "year", 年: "year",
};
const number = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;
const unit = "(?:[kKwW千萬万]元?|元)";
const endMarker = String.raw`及以上|及以下|以上|以下|起步|起|\+`;
const range = new RegExp(
  `^(?<prefix>月薪|日薪|年薪|年包)?[:：]?(?:人民币|CNY|RMB|¥)?` +
  `(?<first>${number})(?<firstUnit>${unit})?` +
  `(?:[-–—~至到](?<last>${number})(?<lastUnit>${unit})?)?` +
  `(?<bound>${endMarker})?(?:(?:/|每)(?<period>月|年|天|日)(?<periodBound>${endMarker})?)?` +
  `(?<bonus>[·•×*]?\\d{1,2}薪)?$`, "i",
);

function yuan(value: string, unit: string) {
  let multiple = 1;
  if (/^[k千]/i.test(unit)) multiple = 1000;
  if (/^[w万萬]/i.test(unit)) multiple = 10000;
  return Number(value.replaceAll(",", "")) * multiple;
}

/** Parse a standalone advertised RMB rate. K without a period is the BOSS monthly convention. */
export function parseSalary(text?: string): SalaryFilter | undefined {
  if (!text || text.length > 200) return;
  const groups = range.exec(text.normalize("NFKC").trim().replace(/[^\S\r\n]+/g, ""))?.groups;
  if (!groups) return;
  const { prefix, period, first, last, firstUnit, lastUnit, bonus } = groups;
  if (groups.bound && groups.periodBound) return;
  const bound = groups.bound || groups.periodBound;
  if (prefix && period && periods[prefix] !== periods[period]) return;
  const basis = periods[prefix] ?? periods[period] ??
    (/^[k千]/i.test(firstUnit || lastUnit || "") ? "month" : undefined);
  if (!basis || (bonus && basis !== "month") || (last && bound)) return;

  // In 10–15K the last unit applies to both ends. Explicit units stay attached
  // to their own amounts, e.g. 8千–1.2万/月.
  const firstAmount = yuan(first, firstUnit || lastUnit || "");
  const lastAmount = last ? yuan(last, lastUnit || firstUnit || "") : firstAmount;
  if (!(firstAmount > 0 && lastAmount >= firstAmount && lastAmount <= Number.MAX_SAFE_INTEGER)) return;
  const months = basis === "year" ? 12 : 1;
  const payPeriod = basis === "year" ? "month" : basis;
  if (bound?.endsWith("以下")) return { period: payPeriod, max: lastAmount / months };
  if (bound) return { period: payPeriod, min: firstAmount / months };
  return { period: payPeriod, min: firstAmount / months, max: lastAmount / months };
}

function compareSalary(rate: SalaryFilter | undefined, filter: SalaryFilter): SalaryMatch {
  if (!rate) return "unknown";
  if (rate.period !== filter.period) return "different_period";
  if ((rate.max !== undefined && filter.min !== undefined && rate.max < filter.min) ||
      (rate.min !== undefined && filter.max !== undefined && rate.min > filter.max)) return "outside";
  // “5K起” gives no evidence that the employer offers 20K.
  if (rate.max === undefined && rate.min !== undefined && filter.min !== undefined && rate.min < filter.min) return "unknown";
  if (rate.min === undefined && rate.max !== undefined && filter.max !== undefined && rate.max > filter.max) return "unknown";
  return "match";
}

export function matchSalary(text: string | undefined, filter?: SalaryFilter): SalaryMatch {
  return filter ? compareSalary(parseSalary(text), filter) : "match";
}

/** Prefer a known starting rate meeting the requested minimum over a possible raise within the range. */
export function salaryPriority(text: string | undefined, filter?: SalaryFilter): number {
  if (!filter) return 0;
  const rate = parseSalary(text);
  if (!rate || compareSalary(rate, filter) !== "match") return 2;
  return filter.min === undefined || (rate.min !== undefined && rate.min >= filter.min) ? 0 : 1;
}
