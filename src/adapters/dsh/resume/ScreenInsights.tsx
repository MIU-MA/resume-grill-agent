import {useState} from "react";
import {screenLabels} from "../../../domain/hr-screen.js";
import {internshipFields, internshipLine, internshipInput, type InternshipInfo} from "../../../domain/internship.js";
import type {NativeView} from "../bridge/views.js";

type BossView = Extract<NativeView,{kind:"boss"}>;
type Report = NonNullable<BossView["screening"]>;

export function ScreenInsights({report,jobs,busy,run}: {
  report:Report; jobs:BossView["screenJobs"]; busy:boolean; run:(input:unknown)=>Promise<unknown>;
}) {
  const {comparison,actions,sample} = report;
  const [selected,setSelected] = useState(comparison.ids);
  const available = jobs.filter(j=>!("jobId" in sample) || sample.jobId !== j.id);
  const [keyword,setKeyword] = useState("");
  const visible = available.filter(job=>(job.company + " " + job.role).toLowerCase().includes(keyword.trim().toLowerCase()));
  return <>
    {actions.length > 0 && <section className="rg-screen-actions" aria-label="投递前优先检查">
      <h5>投递前优先检查</h5>
      <ol>{actions.map(action=><li key={action.label}><strong>{action.label}</strong>　{action.detail}</li>)}</ol>
    </section>}
    {available.length > 0 && <details className="rg-screen-comparison" open={comparison.total>1 || undefined}>
      <summary>对照更多岗位{comparison.total>1 && " · 已对照 " + comparison.total + " 份 JD"}</summary>
      <p className="rg-note">再选最多 9 份已核实的 JD。样本数只影响对照分析，自动投递会逐页搜索，简历推荐仍以当前 JD 为准。</p>
      {available.length>5 && <input aria-label="筛选样本岗位" placeholder="筛选岗位或公司" value={keyword} onChange={e=>setKeyword(e.target.value)}/>}
      <div className="rg-sample-list">{visible.map(j=><label key={j.id}>
        <input type="checkbox" checked={selected.includes(j.id)} disabled={busy || selected.length>=9 && !selected.includes(j.id)}
          onChange={e=>setSelected(e.target.checked ? [...selected,j.id] : selected.filter(id=>id!==j.id))}/>
        {j.company} · {j.role}
      </label>)}</div>
      <button type="button" disabled={busy || !selected.length} onClick={()=>void run({
        action:"boss-screen",sample,resumeId:report.resumeId,compareJobIds:selected,
      })}>分析高频要求 · 当前岗位 + {selected.length}</button>
      {selected.length>0 && <button type="button" disabled={busy} onClick={()=>{
        setSelected([]);
        if(comparison.total>1) void run({action:"boss-screen",sample,resumeId:report.resumeId});
      }}>清除对照</button>}
      {comparison.total>1 && <>
        <p className="rg-note">去重后共 {comparison.total} 份。点开查看原句。证据待补包含需强化或核实的项，加分项单列。</p>
        {!comparison.recurring.length && <p>没有重复出现的可识别要求。</p>}
        {comparison.recurring.map(row=><details key={row.key} className="rg-recurring-item">
          <summary><strong>{row.label}</strong> · 提及 {row.evidence.length} 份
            {row.gaps>0 && " · 证据待补 " + row.gaps + " 份"}
            {row.optional>0 && " · 加分 " + row.optional + " 份"}
          </summary>
          {row.evidence.map((e,i)=><p key={i}>{e.title} · {screenLabels[e.state]}<br/>「{e.quote}」</p>)}
        </details>)}
      </>}
      {comparison.total===1 && comparison.ids.length===0 && selected.length>0 &&
        <p className="rg-note">同一链接或相同正文只计一次。</p>}
    </details>}
  </>;
}

const inputTypes = {graduation:"month",arrival:"date",days:"number",months:"number"};
export function AvailabilityEditor({fields,info,update,busy}: {
  fields:Report["timeFields"]; info:InternshipInfo; update:(v:InternshipInfo)=>void; busy:boolean;
}) {
  if (!fields.length) return null;
  const parsed=internshipInput.safeParse(info);
  const preview=parsed.success ? internshipLine(parsed.data) : "";
  return <fieldset className="rg-time-editor">
    <legend>补充实习信息</legend>
    <p className="rg-note">只填你确认的缺项，留空就不写入。保存后在新简历顶部加入以下内容。</p>
    <div>{fields.map(key=><label key={key}>{internshipFields[key].label}
      {key==="days" ? "（天）" : key==="months" ? "（月）" : ""}
      <input type={inputTypes[key]} disabled={busy} value={info[key] ?? ""}
        min={inputTypes[key]==="number"?1:undefined} max={key==="days"?7:key==="months"?36:undefined}
        onChange={e=>{
          const value=e.target.value;
          const next={...info};
          if(!value) delete next[key];
          else if(key==="days" || key==="months") next[key]=Number(value);
          else next[key]=value;
          update(next);
        }}/>
    </label>)}</div>
    {preview && <p className="rg-time-preview">{preview}</p>}
    {!parsed.success && <p role="alert">请检查日期、每周天数（1–7）和实习月数（1–36），天数和月数填整数。</p>}
  </fieldset>;
}
