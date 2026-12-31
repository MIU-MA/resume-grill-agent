import { useState } from "react";
import type { NativeView } from "../bridge/views.js";
import { screenLabels, type ScreenRow } from "../../../domain/hr-screen.js";
import { internshipInput, type InternshipInfo } from "../../../domain/internship.js";
import { AvailabilityEditor, ScreenInsights } from "./ScreenInsights.js";

type BossView = Extract<NativeView, {kind:"boss"}>;
type Report = NonNullable<BossView["screening"]>;
type Props = {
  view: BossView; query: string; selected?: string; busy: boolean; connected: boolean;
  choose: (id: string) => void; run: (input: unknown) => Promise<unknown>;
};

export function ScreenEvidence({rows}: {rows:ScreenRow[]}) {
  return rows.length ? <div className="rg-hr-matrix">
    <table>
      <thead><tr><th>招聘要求</th><th>简历证据</th><th>判断</th></tr></thead>
      <tbody>{rows.map((row,i) => <tr key={i}>
        <td><details><summary>{row.label}</summary>{row.jdQuote}</details></td>
        <td>{row.resumeQuote ?? "未找到明确原文"}{row.note && <div className="rg-note">{row.note}</div>}</td>
        <td><span className="rg-status" data-tone={row.state === "met" ? "success" : row.state === "optional" ? undefined : "warning"}>
          {screenLabels[row.state]}</span></td>
      </tr>)}</tbody>
    </table>
  </div> : <p>这份 JD 没有识别出可直接核对的条件，请对照原文检查。</p>;
}

function ReviewEdits({report, busy, run, enabled}: {
  report: Report; busy: boolean; run: Props["run"]; enabled: boolean;
}) {
  const [accepted, setAccepted] = useState<string[]>([]);
  const [drafts, setDrafts] = useState<Record<string,string>>({});
  const [availability, setAvailability] = useState<InternshipInfo>({});
  const fieldCount = Object.keys(availability).length;
  const [name, setName] = useState((report.job.role || report.name.replace(/\.pdf$/i,"")).slice(0,145) + "-优化版");
  const edits = report.edits.map(line => ({...line, after:drafts[line.key] ?? line.after}));
  const changes = edits.filter(line => accepted.includes(line.key) && line.after.trim() && line.after.trim() !== line.before)
    .map(({key,after}) => ({key,after}));
  return <>
    <AvailabilityEditor fields={report.timeFields} info={availability} update={setAvailability} busy={busy}/>
    <details className="rg-hr-edits" open={report.edits.some(e => e.ai) || undefined}>
    <summary>按 JD 优化项目描述 · {edits.length} 条原文</summary>
    {!edits.length ? <p>没有找到可安全改写的项目或工作原句。请在简历库核对经历分节。</p> : <>
      <p className="rg-note">可编辑并勾选要保存的原句。如需新增技术、指标或链接，请先在简历库核实并补充。</p>
      {enabled && <><button type="button" disabled={busy || !!Object.keys(drafts).length || !!accepted.length} onClick={() => void run({
        action:"boss-screen", sample:report.sample, resumeId:report.resumeId, rewrite:true,compareJobIds:report.comparison.ids,
      })}>用模型生成改写建议</button>
      <p className="rg-note">仅点击后将 JD 和这份简历的候选原句交给已配置的模型。请核对每项事实。</p></>}
      {edits.map(line => <div key={line.key} className="rg-hr-line">
        <strong>{line.ai ? "模型建议" : line.after !== line.before ? "调整重点" : "可自行改写"}</strong>
        {line.labels.length > 0 && <span> · 突出 {line.labels.join("、")}</span>}
        <p>{line.before}</p>
        {line.question && <p className="rg-hr-question">{line.question}</p>}
        <textarea aria-label="修改后的项目描述" rows={3} disabled={busy} maxLength={1500} value={line.after}
          onChange={e => setDrafts({...drafts,[line.key]:e.target.value})}/>
        <label><input type="checkbox" checked={accepted.includes(line.key)}
          disabled={busy || !line.after.trim() || line.after.trim() === line.before}
          onChange={e => setAccepted(e.target.checked ? [...accepted,line.key] : accepted.filter(key => key !== line.key))}/>
          采用本条修改</label>
      </div>)}
    </>}
    </details>
    {(fieldCount>0 || changes.length>0) && <>
      <label>新主简历名称<input maxLength={150} disabled={busy} value={name} onChange={e => setName(e.target.value)}/></label>
      <p className="rg-note">将写入 {fieldCount} 项实习信息、{changes.length} 条项目修改。另存为单栏 PDF 后会重新初筛。</p>
      <button type="button" className="rg-primary" disabled={busy || !name.trim() || !internshipInput.safeParse(availability).success} onClick={() => void run({
        action:"boss-screen-save",sample:report.sample,resumeId:report.resumeId, fingerprint:report.fingerprint,
        name,accepted:changes,...(fieldCount && {availability}),compareJobIds:report.comparison.ids,
      })}>确认并另存主简历</button>
    </>}
  </>;
}

export function HrScreenPanel({view,query,selected,busy,connected,choose,run}:Props) {
  const report = view.screening;
  const current = view.resumes.find(resume => resume.id === selected);
  const [open,setOpen] = useState(false);
  const [source,setSource] = useState("");
  const [jd,setJd] = useState("");
  const [title,setTitle] = useState("");
  const scan = view.scans[0];
  const jobs = view.screenJobs ?? [];
  const scanned = connected && scan && !scan.blocked ? scan.jobs : [];
  const live = source.startsWith("scan:") ? scanned.find(job => job.url === source.slice(5)) : undefined;
  const saved = jobs.find(job => job.id === source);
  const manual = source === "paste";
  const sample = manual ? {role:title.trim(),jd:jd.trim()} : saved ? {jobId:saved.id} : undefined;
  const canScreen = !!live || (manual ? !!jd.trim() : !!saved);
  const visible = open || !!report;
  const warnings = report?.ats.filter(c => !c.ok).length;
  return <section className="rg-hr">
    <div className="rg-hr-toggle">
      <button className="rg-quiet-action" type="button" aria-expanded={visible} disabled={busy} onClick={() => {
        if (report) void run({action:"boss"});
        setOpen(!visible);
      }}>{visible ? "收起初筛" : "模拟 HR 初筛"}</button>
      <span className="rg-note">比较简历 · 检查 ATS · 优化项目描述</span>
    </div>
    {visible && <>
      <p className="rg-note">选一份样本 JD 比较主简历。初筛不会投递，样本也不会更改本轮搜索范围。</p>
      {connected && query && <button type="button" disabled={busy} onClick={async () => {
        if (await run({action:"boss-search",query})) setSource("");
      }}>查找「{query}」样本岗位</button>}
      {scan?.blocked && <p role="status">{scan.blocked}</p>}
      <label>初筛样本
        <select value={source} disabled={busy} onChange={e => setSource(e.target.value)}>
          <option value="" disabled>选择岗位或粘贴 JD</option>
          <option value="paste">粘贴 JD</option>
          {scanned.length > 0 && <optgroup label="当前 BOSS 列表">{scanned.map(j =>
            <option key={j.url} value={"scan:"+j.url}>{j.company} · {j.title}</option>)}</optgroup>}
          {jobs.length > 0 && <optgroup label="最近已核实的 JD">{jobs.map(j =>
            <option key={j.id} value={j.id}>{j.company} · {j.role}</option>)}</optgroup>}
        </select>
      </label>
      {manual && <>
        <label>岗位名称<input placeholder="例如前端开发实习生" disabled={busy} maxLength={160} value={title} onChange={e => setTitle(e.target.value)}/></label>
        <label>岗位描述<textarea rows={5} maxLength={20000} value={jd} disabled={busy} onChange={e => setJd(e.target.value)}/></label>
      </>}
      <button type="button" className="rg-primary" disabled={busy || !canScreen} onClick={() => void run(live
        ? {action:"boss-screen-detail", scanId:scan.id, url:live.url}
        : {action:"boss-screen", sample})}>开始初筛</button>
      {report && <section className="rg-hr-report" aria-label="模拟 HR 初筛结果">
        <h4>{[report.job.company,report.job.role].filter(Boolean).join(" · ") || "粘贴的 JD"}</h4>
        <details><summary>查看本次 JD</summary><p style={{whiteSpace:"pre-wrap"}}>{report.job.jd}</p></details>
        <h5>主简历对比</h5>
        {!report.recommended && <p className="rg-note">没有唯一且证据充分的推荐，请自行比较。</p>}
        <div className="rg-hr-versions">
          {report.ranking.map(r => <button key={r.id} type="button" className="rg-hr-choice" aria-pressed={r.id === report.resumeId}
            disabled={busy || r.id === report.resumeId} onClick={() => void run({action:"boss-screen",sample:report.sample,resumeId:r.id,compareJobIds:report.comparison.ids})}>
            <strong>{r.id === report.recommended && "推荐 · "}{r.name}</strong>
            <span>满足 {r.met} · 可强化 {r.improve} · 待核实 {r.gaps} · 冲突 {r.conflicts}</span>
            {!!r.strengths.length && <span>{r.strengths.join("、")}</span>}
          </button>)}
        </div>
        <div className="rg-hr-selection">
          <div aria-live="polite">
            <strong>正在核对 · {report.name}</strong>
            <div className="rg-note">本轮发送 · {current?.name ?? "尚未选择简历"}</div>
          </div>
          <button type="button" className="rg-quiet-action" disabled={busy || selected === report.resumeId}
            onClick={() => choose(report.resumeId)}>
            {selected === report.resumeId ? "已选作本轮简历" : "选为本轮简历"}
          </button>
        </div>
        {report.notice && <p role="status">{report.notice}</p>}
        <ScreenInsights key={JSON.stringify([report.fingerprint,report.comparison.ids])} report={report} jobs={jobs} run={run} busy={busy}/>
        <ScreenEvidence rows={report.rows}/>
        <p className="rg-note">展开要求查看原文。本地初筛仅供参考，缺少证据不会被当成资格冲突。</p>
        <details open={!!warnings}><summary>ATS 可读性 · {warnings ? warnings + " 项建议检查" : "已检查"}</summary>
          {report.ats.map(c => <div key={c.label} className="rg-hr-check">
            <span className="rg-status" data-tone={c.ok ? "success" : "warning"}>{c.label}</span><span>{c.detail}</span>
          </div>)}
        </details>
        <ReviewEdits key={report.fingerprint} report={report} busy={busy} run={run} enabled={view.llmEnabled}/>
        <p className="rg-note">确认版本后点击下方「让 Agent 自动投递」。整轮使用同一份简历。</p>
      </section>}
    </>}
  </section>;
}
