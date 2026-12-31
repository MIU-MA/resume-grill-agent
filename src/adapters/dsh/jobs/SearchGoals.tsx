import type { NativeView } from "../bridge/views.js";
import { JobList, JobListRow } from "../ui/JobList.js";
import { useWorkbenchPreference } from "../workbench/state.js";
import { formatSalaryRange, readSalaryRange, SalaryRangeFields } from "../../../shared/ui/SalaryRangeFields.js";

type Snapshot = Extract<NativeView, { kind: "workspace" }>;

export function SearchGoals({ data, resumeId, busy, open }: {
  data: Snapshot;
  resumeId: string;
  busy: boolean;
  open: (action: unknown) => Promise<boolean>;
}) {
  const [direction, setDirection] = useWorkbenchPreference<string>("goal-direction", "");
  const [city, setCity] = useWorkbenchPreference<string>("goal-city", "");
  const [excluded, setExcluded] = useWorkbenchPreference<string>("goal-excluded", "");
  const [preferences, setPreferences] = useWorkbenchPreference<string>("goal-preferences", "");
  const [period, setPeriod] = useWorkbenchPreference<"month" | "day">("goal-salary-period", "month");
  const [min, setMin] = useWorkbenchPreference<string>("goal-salary-min", "");
  const [max, setMax] = useWorkbenchPreference<string>("goal-salary-max", "");
  const { salary, error } = readSalaryRange(period, min, max);
  return (
    <section className="rg-boss-results" aria-label="求职目标">
      <h4>求职目标 <small>{data.goals.length} 个</small></h4>
      <form className="rg-career-filters" onSubmit={(event) => {
        event.preventDefault();
        if (busy || !resumeId || !direction.trim() || error) return;
        void open({
          action: "discover",
          goal: {
            resumeId,
            directions: [direction.trim()],
            cities: city.trim() ? [city.trim()] : [],
            ...(preferences.trim() && { preferences: preferences.trim() }),
            ...(salary && { salary }),
            exclude: excluded.split(/[,，]/).map((item) => item.trim()).filter(Boolean),
          },
        });
      }}>
        <label>求职方向
          <input required maxLength={80} disabled={busy} value={direction}
            onChange={(event) => setDirection(event.target.value)} />
        </label>
        <label>限定城市（选填）
          <input maxLength={40} disabled={busy} value={city}
            onChange={(event) => setCity(event.target.value)} />
        </label>
        <label>可放宽的求职偏好（选填）
          <input maxLength={1000} disabled={busy} value={preferences} placeholder="例如上海优先，也考虑异地远程"
            onChange={(event) => setPreferences(event.target.value)} />
        </label>
        <label>排除关键词（选填）
          <input disabled={busy} value={excluded} placeholder="多个关键词用逗号隔开"
            onChange={(event) => setExcluded(event.target.value)} />
        </label>
        <SalaryRangeFields period={period} min={min} max={max}
          onPeriodChange={(value) => { setPeriod(value); setMin(""); setMax(""); }}
          onMinChange={setMin} onMaxChange={setMax} disabled={busy} />
        <button disabled={busy || !resumeId || !direction.trim() || !!error}>查找匹配岗位</button>
      </form>
      {data.goals.length > 0 && (
        <JobList>{data.goals.map((goal) => (
          <JobListRow key={goal.id} title={goal.directions.join(" / ")}
            meta={[goal.cities.join(" / "), formatSalaryRange(goal.salary), goal.preferences, data.resumes.find((resume) => resume.id === goal.resumeId)?.name].filter(Boolean).join(" · ")}
            action={<button disabled={busy} onClick={() => void open({ action: "goal", goalId: goal.id })}>打开目标</button>}
          />
        ))}</JobList>
      )}
    </section>
  );
}
