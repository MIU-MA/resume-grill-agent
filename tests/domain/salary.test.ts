import assert from "node:assert/strict";
import { test } from "node:test";
import { matchSalary, parseSalary, salaryFilter, salaryPriority } from "../../src/domain/salary.js";

test("识别 BOSS 以 K 显示的月薪、官网的明确元/月，以及单独标注的日薪", () => {
  for (const value of ["15-25K·13薪", "１５ ～ ２５ｋ", "月薪：1.5万-2.5万元", "RMB15,000–25,000元/月"]) {
    assert.deepEqual(parseSalary(value), { period: "month", min: 15_000, max: 25_000 }, value);
  }
  assert.deepEqual(parseSalary("8千-1.2万/月"), { period: "month", min: 8000, max: 12_000 });
  assert.deepEqual(parseSalary("200-300元/天"), { period: "day", min: 200, max: 300 });
  assert.deepEqual(parseSalary("日薪￥250"), { period: "day", min: 250, max: 250 });
  assert.deepEqual(parseSalary("280元/日以上"), { period: "day", min: 280 });
  assert.deepEqual(parseSalary("年包 30–48 万"), { period: "month", min: 25_000, max: 40_000 });
});

test("只根据薪资字段判断，不猜币种、周期、乱码或正文里的数字", () => {
  for (const value of [
    "", "面议", "待遇从优", "年终奖 5 万元", "15-25", "300元", "300元/小时", "30-50万",
    "$15-25K/月", "20-30K USD", "月薪10K/天", "实习三个月，每周到岗三天，日薪200元",
    "15K/月（折合日薪680元）", "5-3K", "0-5K", "10-20K以上", "\uE100\uE101-20K",
  ]) assert.equal(parseSalary(value), undefined, value);
});

test("范围端点相交即满足，同薪酬周期比较；不能以假设的工作日折算", () => {
  const monthly = { period: "month", min: 15_000, max: 25_000 } as const;
  assert.equal(matchSalary("10-15K", monthly), "match");
  assert.equal(matchSalary("25-40K", monthly), "match");
  assert.equal(matchSalary("10-14K", monthly), "outside");
  assert.equal(matchSalary("26K", monthly), "outside");
  assert.equal(matchSalary("180-220元/天", monthly), "different_period");
  assert.equal(matchSalary("年薪30万元", monthly), "match");
  assert.equal(matchSalary("面议", monthly), "unknown");
  assert.equal(matchSalary(undefined, monthly), "unknown");
  assert.equal(matchSalary("面议"), "match");
});

test("单侧搜索不会把未说明的上限当作高薪机会", () => {
  assert.equal(matchSalary("15-20K", { period: "month", min: 20_000 }), "match");
  assert.equal(matchSalary("200元/天", { period: "day", max: 180 }), "outside");
  assert.equal(matchSalary("5K起", { period: "month", min: 20_000 }), "unknown");
  assert.equal(matchSalary("20K及以上", { period: "month", max: 15_000 }), "outside");
  assert.equal(matchSalary("30K以下", { period: "month", min: 20_000, max: 25_000 }), "unknown");
  assert.equal(matchSalary("30K以下", { period: "month", max: 30_000 }), "match");
});

test("筛选金额必须为有限正数，可单独设置一端或选择相同上下限", () => {
  for (const bounds of [{ min: 200 }, { max: 200.5 }, { min: 200, max: 200 }]) {
    assert.equal(salaryFilter.safeParse({ period: "day", ...bounds }).success, true);
  }
  for (const bounds of [{}, { min: 0 }, { max: -1 }, { min: 300, max: 200 }, { min: Infinity }]) {
    assert.equal(salaryFilter.safeParse({ period: "day", ...bounds }).success, false);
  }
});

test("优先起薪达标的区间，其次为仅部分重合，未启用时保留原排序", () => {
  const filter = { period: "day", min: 200 } as const;
  assert.deepEqual(["200-240元/天", "120-260元/天", "100-130元/天", "面议", "18K"].map(
    (text) => salaryPriority(text, filter),
  ), [0, 1, 2, 2, 2]);
  assert.equal(salaryPriority("140–220元/天", { period: "day", max: 200 }), 0);
  assert.equal(salaryPriority("面议"), 0);
});
