import { useId } from "react";
import { salaryFilter, type SalaryFilter } from "../../domain/salary.js";

type Period = SalaryFilter["period"];

export function formatSalaryRange(filter?: SalaryFilter): string {
  if (!filter) return "";
  const { period, min, max } = filter;
  const amount = min != null && max != null ? `${min}–${max}`
    : min != null ? `≥${min}` : `≤${max}`;
  return `${amount} 元/${period === "day" ? "天" : "月"}`;
}

export function readSalaryRange(period: Period, min: string, max: string): { salary?: SalaryFilter; error?: string } {
  const minimum = min.trim();
  const maximum = max.trim();
  if (!minimum && !maximum) return {};
  const result = salaryFilter.safeParse({
    period,
    ...(minimum && { min: Number(minimum) }),
    ...(maximum && { max: Number(maximum) }),
  });
  if (result.success) return { salary: result.data };
  return { error: result.error.issues[0].message };
}

export function SalaryRangeFields({ period, min, max, onPeriodChange, onMinChange, onMaxChange, disabled = false }: {
  period: Period;
  min: string;
  max: string;
  onPeriodChange: (value: Period) => void;
  onMinChange: (value: string) => void;
  onMaxChange: (value: string) => void;
  disabled?: boolean;
}) {
  const hintId = useId();
  const { error } = readSalaryRange(period, min, max);
  return (
    <fieldset className="salary-range" disabled={disabled}>
      <legend>期望薪资 <small>选填</small></legend>
      <div className="salary-range-controls">
        <select aria-label="计薪单位" value={period} onChange={(event) => onPeriodChange(event.target.value as Period)}>
          <option value="month">月薪（元/月）</option>
          <option value="day">日薪（元/天）</option>
        </select>
        <input type="number" aria-label="最低薪资" placeholder="最低" value={min} min="0" step="any"
          aria-invalid={!!error} aria-describedby={error ? hintId : undefined} onChange={(event) => onMinChange(event.target.value)} />
        <span aria-hidden="true">至</span>
        <input type="number" aria-label="最高薪资" placeholder="最高" value={max} min="0" step="any"
          aria-invalid={!!error} aria-describedby={error ? hintId : undefined} onChange={(event) => onMaxChange(event.target.value)} />
      </div>
      {error ? <p role="alert" id={hintId} className="rg-error">{error}</p>
        : (min || max) && <small>薪资区间有交集即匹配，面议岗位不自动入选。</small>}
    </fieldset>
  );
}
