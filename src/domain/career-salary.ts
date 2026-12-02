import { parseSalary } from "./salary.js";

const salaryLabel = /^(?:职位|岗位|基本|参考|税前|实习)?(薪资(?:待遇|范围|区间|水平)?|薪酬(?:范围|区间)?|工资(?:范围)?|日薪|月薪|年薪|base salary|salary(?: range)?)\s*(?::\s*|\s+|(?=[\d¥￥])|$)(.*)$/i;
const otherPositions = /^(?:推荐|相关|相似|其他)(?:职位|岗位)|^(?:related|similar) jobs/i;

/** Only use an explicitly labelled salary from this posting's own text. */
export function careerSalary(jd: string): string | undefined {
  let quote: string | undefined;
  let previous: ReturnType<typeof parseSalary>;
  const lines = jd.normalize("NFKC").split(/[\n;；。|]+/).map((line) => line.trim()).filter(Boolean);
  for (const [index, line] of lines.entries()) {
    if (otherPositions.test(line)) break;
    const field = salaryLabel.exec(line);
    if (!field) continue;
    const value = (field[2] || lines[index + 1] || "").trim();
    const raw = /^(日薪|月薪|年薪)$/.test(field[1]) ? field[1] + value : value;
    const parsed = parseSalary(raw);
    if (!parsed || (previous && (parsed.period !== previous.period ||
        parsed.min !== previous.min || parsed.max !== previous.max))) return undefined;
    quote = raw;
    previous = parsed;
  }
  return quote;
}
