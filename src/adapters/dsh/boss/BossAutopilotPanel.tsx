import { useContext, useId, useState } from "react";
import type { NativeView } from "../bridge/views.js";
import { bossDirectionList, bossDirectionOptions, sameBossDirection } from "../../../domain/job-search.js";
import { formatSalaryRange } from "../../../shared/ui/SalaryRangeFields.js";
import { llmSettingsName } from "../ui/Branding.js";
import { WorkbenchModelSettings } from "../workbench/state.js";
import { HrScreenPanel, ScreenEvidence } from "../resume/HrScreenPanel.js";
import { bossMatchStrategy, bossRunLabels, bossStrategies, liveBossRun, type BossMatchStrategy } from "../../../domain/boss/strategy.js";

type BossView = Extract<NativeView, { kind: "boss" }>;
type SavedGoal = BossView["goals"][number];

function limits(goal: SavedGoal | undefined, city: string) {
  const cities = city || goal?.cities.join("、");
  const pay = formatSalaryRange(goal?.salary);
  return [
    cities && `限定城市：${cities}`,
    pay && `薪资：${pay}`,
    goal?.exclude.length && `排除：${goal.exclude.join("、")}`,
    (goal?.skipAppliedCompanies ?? true) && "跳过已投公司",
  ].filter(Boolean).join(" · ");
}

function elapsed(ms: number) {
  const seconds = Math.floor(ms / 1000);
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60];
  if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600));
  return parts.map(value => String(value).padStart(2, "0")).join(":");
}

type Progress = NonNullable<BossView["automatic"]>;
function OutcomeList({ items, count }: { items: Progress["skipGroups"][number]["examples"]; count: number }) {
  return <>
    <ul>{items.map(item => <li key={item.id}>
      <strong>{[item.company, item.role].filter(Boolean).join(" · ")}</strong>
      <div>{item.reason}</div>
      {item.jdQuote && <div>岗位原文：「{item.jdQuote}」</div>}
      {item.resumeQuote && <div>简历原文：「{item.resumeQuote}」</div>}
    </li>)}</ul>
    {count > items.length && <p className="rg-note">列出最近 {items.length} 个，可在对话中让助手分页列出其余记录。</p>}
  </>;
}

export function BossAutopilotPanel({ view, workbench, busy, browserReady, run }: {
  view: BossView;
  workbench: boolean;
  busy: boolean;
  browserReady: boolean;
  run: (input: unknown) => Promise<unknown>;
}) {
  const [choice, setChoice] = useState<string>();
  const [strategyChoice, setStrategy] = useState<BossMatchStrategy>();
  const [resumeId, setResume] = useState("");
  const [direction, setDirection] = useState("");
  const [city, setCity] = useState("");
  const [preferenceDrafts, setPreferenceDrafts] = useState<Record<string, string>>({});
  const renderModelSettings = useContext(WorkbenchModelSettings);
  const [showModelSettings, setShowModelSettings] = useState(false);
  const settingsId = useId();
  const automatic = view.automatic;
  const active = liveBossRun(automatic?.status);
  if (!workbench && !automatic) return null;
  const goals = view.goals ?? [];
  const eligible = view.resumes.filter(r => r.canAutoApply);
  const preferred = goals.find(g => g.id === view.defaultGoalId);
  const selected = choice ?? preferred?.id ?? (goals.length ? "" : "new");
  const custom = selected === "new";
  const goal = goals.find(g => g.id === selected);
  const draftResumeId = resumeId || preferred?.resumeId || (eligible.length === 1 ? eligible[0].id : "");
  const resume = custom
    ? eligible.find(r => r.id === draftResumeId)
    : view.resumes.find(r => r.id === (resumeId || goal?.resumeId));
  const changedResume = !!(goal && resume && goal.resumeId !== resume.id);
  const inherited = custom && resume?.id === preferred?.resumeId ? preferred : goal;
  const preferenceKey = custom ? "new:" + (inherited?.id ?? "") + ":" + draftResumeId : selected;
  const savedPreference = inherited?.preferences ?? "";
  const preference = preferenceDrafts[preferenceKey] ?? savedPreference;
  const changedPreference = preference.trim() !== savedPreference;
  const chooseResume = (id: string) => {
    // A typed preference belongs to this draft even when the user picks a different suggested PDF.
    if (custom && preferenceDrafts[preferenceKey] !== undefined) {
      const nextKey = "new:" + (preferred?.resumeId === id ? preferred.id : "") + ":" + id;
      setPreferenceDrafts(previous => ({ ...previous, [nextKey]: preference }));
    }
    setResume(id);
  };
  const cities = city.split(/[、，,]/).map(value => value.trim()).filter(Boolean);
  const base = bossDirectionList(...(goal?.directions ?? []));
  const directions = bossDirectionList(...base,...direction.split(/[、，,；;]/));
  const extraDirections = directions.slice(base.length);
  const options = bossDirectionOptions(directions[0] ?? "");
  const validDirections = directions.length <= 8 && directions.every(name=>name.length<=80);
  const target = custom && directions.length && resume && cities.length <= 8 && cities.every(value => value.length <= 40)
    ? { directions, resumeId: resume.id,
      ...(cities.length && { cities }), ...(changedPreference && { preferences: preference.trim() }) }
    : goal && (changedPreference || changedResume || extraDirections.length) ? { goalId: goal.id, preferences: preference.trim(),
      ...(extraDirections.length && {extraDirections}),
      ...(changedResume && {resumeId:resume!.id}) } : goal?.id;
  const configured = Boolean(target && validDirections && resume?.canAutoApply);
  const ready = configured && view.llmEnabled && browserReady;
  const applySettings = limits(inherited, custom ? cities.join("、") : "");
  const defaultStrategy = inherited?.id === preferred?.id ? view.defaultStrategy ?? "balanced" : "balanced";
  const strategy = strategyChoice ?? defaultStrategy;
  const selection = { target, strategy, ...(custom && { expectedDefaultGoalId: preferred?.id ?? null }) };

  return <section className="rg-auto" aria-label="自动投递">
    {workbench && !active && <header className="rg-plan-heading">
      <h4>自动投递</h4>
      <div className="rg-ready">
        <span className="rg-status" data-tone={browserReady ? "success" : "warning"}>
          {browserReady ? "浏览器已连接" : "浏览器未连接"}
        </span>
        <span className="rg-status" data-tone={view.llmEnabled ? "success" : "warning"}>
          {view.llmEnabled ? "模型已启用" : "模型未启用"}
        </span>
        {renderModelSettings && <button type="button" aria-expanded={showModelSettings} aria-controls={settingsId}
          onClick={() => setShowModelSettings(open => !open)}>
          {showModelSettings ? "收起模型设置" : "模型设置"}
        </button>}
      </div>
    </header>}
    {workbench && !active && <>
      {renderModelSettings && <div id={settingsId} hidden={!showModelSettings}>
        {showModelSettings && renderModelSettings(() => { void run({ action: "boss" }); })}
      </div>}
      <div className="rg-plan-fields">
        {goals.length > 0 && <label>求职目标
          <select value={selected} disabled={busy} onChange={event => {
            setChoice(event.target.value);
            setDirection("");
            setResume("");
            setStrategy(undefined);
          }}>
            {!preferred && <option value="" disabled>请选择目标</option>}
            {goals.map(g => <option key={g.id} value={g.id}>
              {[g.directions.join("、"), g.cities.join("、"), view.resumes.find(r => r.id === g.resumeId)?.name,
                g.id === preferred?.id && "默认"].filter(Boolean).join(" · ")}
            </option>)}
            <option value="new">使用新方向</option>
          </select>
        </label>}
        {(custom || goal) && <label>可放宽的偏好（选填）
          <input value={preference} maxLength={1000} placeholder="例如：上海优先，也考虑异地远程"
            disabled={busy} onChange={event => {
              const value = event.target.value;
              setPreferenceDrafts(previous => ({ ...previous, [preferenceKey]: value }));
            }} />
        </label>}
      </div>
      {(custom || goal) && <div className="rg-search-directions">
        <label>{custom ? "求职方向" : "追加搜索方向（选填）"}
          <span className="rg-direction-count">{directions.length} / 8</span>
          <input maxLength={647} placeholder="多个方向用顿号隔开，如前端实习、全栈实习" disabled={busy} value={direction}
            onChange={event => setDirection(event.target.value)} />
        </label>
        {([["同方向",options.same],["相近方向",options.related]] as const).map(([label,terms])=>{
          const suggestions = terms.filter(term=>!base.some(name=>sameBossDirection(name,term)));
          if (!suggestions.length) return null;
          return <div key={label} role="group" aria-label={label}><span>{label}</span>
            {suggestions.map(term=>{
              const chosen = directions.some(name=>sameBossDirection(name,term));
              const remove = extraDirections.filter(t=>!sameBossDirection(t,term));
              return <button type="button" key={term} disabled={busy || (!chosen && directions.length>=8)} aria-pressed={chosen}
                onClick={()=>setDirection((chosen ? remove : [...extraDirections,term]).join("、"))}>
                {chosen ? "✓ " : "+ "}{term}</button>;
            })}
          </div>;
        })}
        {!validDirections ? <p role="alert">每轮最多 8 个方向，每个方向不超过 80 字。</p>
          : !!directions.length && <p className="rg-note">本轮逐个搜索 · {directions.join("、")}。同一岗位只核对一次，符合任一方向即可。</p>}
      </div>}
      {custom && <>
        {(eligible.length > 1 || (eligible.length === 1 && !resume)) && <label>投递用主简历
          <select value={resume?.id ?? ""} disabled={busy} onChange={event => {
            chooseResume(event.target.value);
            setStrategy(undefined);
          }}>
            <option value="" disabled>请选择 PDF 主简历</option>
            {eligible.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </label>}
        <label>限定城市（选填）
          <input value={city} maxLength={200} placeholder={inherited?.cities.join("、") || "多个城市用顿号分隔"}
            disabled={busy} onChange={event => setCity(event.target.value)} />
        </label>
      </>}
      {(goal || custom) && applySettings && <p className="rg-note">{applySettings}</p>}
      <div className="rg-match-options" role="group" aria-label="匹配策略">
        <div className="rg-plan-heading">
          <strong>匹配策略</strong>
          <span className="rg-note">偏好只影响排序。初筛建议不会阻止投递。</span>
        </div>
        <div className="rg-strategies">{bossMatchStrategy.options.map(value => <button key={value} type="button"
          title={bossStrategies[value].description} aria-pressed={strategy === value} disabled={busy} onClick={() => setStrategy(value)}>
          {bossStrategies[value].label}{value === "balanced" && <small>推荐</small>}
          <span>{bossStrategies[value].description}</span>
        </button>)}</div>
      </div>
      {eligible.length > 0 && <HrScreenPanel view={view} run={run} busy={busy}
        query={directions[0] ?? ""} selected={resume?.id} connected={browserReady}
        choose={id => { if (!goal && !custom) setChoice("new"); chooseResume(id); }}/>}
      {changedResume && <button type="button" disabled={busy} onClick={() => setResume("")}>恢复目标原简历</button>}
      <section className="rg-auto-review" aria-label="本轮确认">
        {resume && <strong>本轮发送 · {resume.name}</strong>}
        {(!eligible.length || (goal && !resume?.canAutoApply)) && <p className="rg-note">
          {goal ? "该目标需要绑定可读的 PDF 主简历。可改选目标或使用新方向。" : "请先在简历库导入有可读正文的 PDF 主简历。"}
        </p>}
        {custom && (cities.length > 8 || cities.some(value => value.length > 40)) && <p role="alert">最多可填 8 个城市，每个城市不超过 40 字。</p>}
        {!view.llmEnabled && <p className="rg-note">{renderModelSettings
          ? "自动投递前，请在模型设置中启用岗位判断模型。"
          : `请在 DSH 设置的「${llmSettingsName}」启用岗位判断模型。`}</p>}
        {!browserReady && <p className="rg-note">请连接本轮使用的 BOSS 浏览器，并在浏览器完成登录。</p>}
        <p>启动后逐页核对完整 JD，向入选岗位直接发送招呼和简历图片，直到结果读完或你叫停。追加方向会增加搜索和模型调用。</p>
        <button type="button" className="rg-primary" disabled={busy || !ready}
          onClick={() => void run({ action: "boss-autopilot-start", ...selection })}>让 Agent 自动投递</button>
        {(custom || (goal && (goal.id !== preferred?.id || changedPreference || changedResume || extraDirections.length > 0 || strategy !== defaultStrategy))) && <button type="button" disabled={busy || !configured}
          onClick={async () => {
            if (await run({ action: "boss-autopilot-default", ...selection })) {
              setPreferenceDrafts({});
              setChoice(undefined);
              setDirection("");
              setResume("");
              setStrategy(undefined);
            }
          }}>保存为默认目标</button>}
      </section>
    </>}
    {automatic && <section className="rg-auto-progress" aria-label="投递进度" data-state={automatic.status}>
      <div className="rg-auto-head">
        <strong className="rg-status" data-tone={automatic.status === "running" || automatic.status === "finished" ? "success" : "warning"}>
          自动投递{bossRunLabels[automatic.status]}
        </strong>
        {automatic.elapsedMs !== undefined && <span>已运行 {elapsed(automatic.elapsedMs)}</span>}
      </div>
      <p role="status">{automatic.status === "holding" && !automatic.awaitingReceipt ? "暂停位置 · " : ""}{automatic.note}</p>
      <dl className="rg-auto-counts">
        <div><dt>已浏览</dt><dd>{automatic.browsed}</dd></div>
        <div><dt>已投递</dt><dd>{automatic.sent}</dd></div>
        <div><dt>待确认</dt><dd>{automatic.pending}</dd></div>
        <div><dt>已跳过</dt><dd>{automatic.skipped}</dd></div>
      </dl>
      <p className="rg-note">{[automatic.goal, automatic.strategy && bossStrategies[automatic.strategy].label, automatic.resumeName].filter(Boolean).join(" · ")}</p>
      {automatic.preferences && <p className="rg-note">本轮偏好：{automatic.preferences}</p>}
      {automatic.status === "holding" && automatic.awaitingReceipt && <p>当前岗位已提交，正在核对回执。后续投递已暂停。</p>}
      {automatic.status === "running" && <button type="button" disabled={busy}
        onClick={() => void run({ action: "boss-autopilot-pause", runId: automatic.id })}>暂停投递</button>}
      {automatic.status === "holding" && (workbench
        ? <button type="button" className="rg-primary" disabled={busy || !browserReady}
          onClick={() => void run({ action: "boss-autopilot-resume", runId: automatic.id })}>继续投递</button>
        : <p className="rg-note">可在 BOSS 工作台继续本轮投递。</p>)}
      {active && <button type="button" className="rg-end-round" disabled={busy || automatic.status === "stopping"}
        onClick={() => void run({ action: "boss-autopilot-stop", runId: automatic.id })}>结束本轮</button>}
      {automatic.lastScreen && <details className="rg-hr">
        <summary>最近一次 HR 初筛 · {automatic.lastScreen.company} · {automatic.lastScreen.role}</summary>
        {automatic.lastScreen.alternative && <p>其他版本中「{automatic.lastScreen.alternative}」有更充分的证据。本轮仍使用已选简历。</p>}
        <ScreenEvidence rows={automatic.lastScreen.rows}/>
      </details>}
      {!!automatic.pendingItems?.length && <details>
        <summary>待确认 · {automatic.pending} 个</summary>
        <OutcomeList items={automatic.pendingItems} count={automatic.pending} />
      </details>}
      {!!automatic.skipGroups?.length && <section aria-label="跳过原因">
        <h5>跳过原因</h5>
        {automatic.skipGroups.map(group => <details key={group.kind}>
          <summary>{group.label} · {group.count} 个</summary>
          <OutcomeList items={group.examples} count={group.count} />
        </details>)}
      </section>}
    </section>}
  </section>;
}
