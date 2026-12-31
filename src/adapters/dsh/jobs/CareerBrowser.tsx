import { useState } from "react";
import { useWorkbenchPreference } from "../workbench/state.js";
import type { NativeView } from "../bridge/views.js";
import type { CareerPosition } from "../../../core/careers.js";
import { JobList, JobListRow } from "../ui/JobList.js";
import { isBossSource } from "../../../domain/boss/contracts.js";
import { WorkbenchHeading } from "../ui/WorkbenchHeading.js";
type Snapshot = Extract<NativeView, { kind: "workspace" }>;
type PositionControls = {
  busy: boolean;
  resumeId?: string;
  onRead: (selection: { url: string; role?: string; jobId?: string }) => void;
};

function PositionList({ items, busy, resumeId, onRead }: PositionControls & { items: CareerPosition[] }) {
  return (
    <JobList>
      {items.map((item, index) => (
        <JobListRow key={item.jobId ?? `${item.url}/${item.role}/${index}`} title={item.role}
          meta={<>{item.company} <a href={item.url} target="_blank" rel="noreferrer">官网 ↗</a></>}
          details={item.summary}
          action={<button disabled={busy} onClick={() => onRead({
            url: item.url,
            ...(item.linkOnly ? {} : { role: item.role, jobId: item.jobId }),
          })}>{resumeId ? "核对简历" : "查看岗位"}</button>}
        />
      ))}
    </JobList>
  );
}

export function CareerReadResult({ result, ...controls }: PositionControls & {
  result: NonNullable<Snapshot["careerRead"]>;
}) {
  if ("status" in result) return (
    <section aria-label="选择具体岗位">
      <p>{result.message}</p>
      <PositionList items={result.positions} {...controls} />
    </section>
  );
  return (
    <section aria-label="已读取的岗位 JD">
      <h4>{result.role}</h4>
      <p>{result.company} · <a href={result.sourceUrl} target="_blank" rel="noreferrer">官网 ↗</a></p>
      <div style={{ whiteSpace: "pre-wrap" }}>{result.jd}</div>
    </section>
  );
}

export function CareerBrowser({
  data,
  careerRead,
  onClearRead,
  busy,
  resumeId,
  onScan,
  onRead,
}: {
  data: Snapshot;
  careerRead?: Snapshot["careerRead"];
  onClearRead: () => void;
  busy: boolean;
  resumeId: string;
  onScan: (url: string, keywords: string[]) => void;
  onRead: (selection: { url: string; role?: string; jobId?: string }) => void;
}) {
  const [source, setUrl] = useWorkbenchPreference<string>("career-source", "");
  const [keywords, setKeywords] = useWorkbenchPreference<string>("career-keywords", "");
  const [jobUrl, setJobUrl] = useState("");
  const url = data.sites.find((site) => site.url === source)?.url ??
    data.sites.find((site) => site.company === "腾讯")?.url ??
    data.sites[0]?.url ?? "";
  const scan = data.scans.find((item) => item.url === url);
  const positions = scan?.positions ?? [];
  const jobs = [
    ...positions,
    ...(scan?.result?.links ?? []).filter(link =>
      link.kind === "job" && !positions.some(item => item.url === link.url),
    ).map(link => ({ url: link.url, role: link.label, company: "", linkOnly: true })),
  ].filter(job => !isBossSource(job.url));
  return (
    <section className="rg-career-panel" aria-label="招聘官网实时岗位">
      <WorkbenchHeading icon="jobs" title="招聘官网" />
      <div className="rg-career-filters">
        <label>
          招聘来源
          <select
            aria-label="招聘来源"
            value={url}
            disabled={busy}
            onChange={(e) => { onClearRead(); setUrl(e.target.value); }}
          >
            {data.sites.map((site) => (
              <option key={site.url} value={site.url}>
                {site.company}
              </option>
            ))}
          </select>
        </label>
        <label>
          岗位关键词
          <input
            aria-label="官网岗位关键词"
            value={keywords}
            disabled={busy}
            placeholder="可留空查看官网当前列表"
            onChange={(e) => setKeywords(e.target.value)}
          />
        </label>
        <button
          className="rg-primary"
          disabled={busy || !url}
          onClick={() => onScan(url, keywords.trim() ? [keywords.trim()] : [])}
        >
          {busy ? "正在拉取官网…" : "实时拉取岗位"}
        </button>
      </div>
      <form className="rg-job-url" onSubmit={(e) => {
        e.preventDefault();
        if (!busy && jobUrl.trim()) onRead({ url: jobUrl.trim() });
      }}>
        <label>
          或粘贴具体岗位链接
          <input aria-label="具体岗位链接" type="url" value={jobUrl}
            disabled={busy} placeholder="https://…"
            onChange={(e) => { onClearRead(); setJobUrl(e.target.value); }} />
        </label>
        <button disabled={busy || !jobUrl.trim()} type="submit">读取岗位 JD</button>
      </form>
      {careerRead && <CareerReadResult result={careerRead} busy={busy} resumeId={resumeId} onRead={onRead} />}
      {scan && (
        <>
          <p className="rg-note">
            读取时间：{new Date(scan.fetchedAt).toLocaleString()} ·{" "}
            {scan.result?.pagesRead ?? 0} 个页面
          </p>
          {scan.error && <p role="alert">{scan.error}</p>}
          {scan.result?.notes.map((note, index) => (
            <p key={index} className="rg-note">
              {note}
            </p>
          ))}
          <PositionList items={jobs} busy={busy} resumeId={resumeId} onRead={onRead} />
          {!scan.error &&
            !jobs.length && (
              <p>这次没有读取到具体岗位，原因见上方；可以换来源或粘贴 JD。</p>
            )}
        </>
      )}
    </section>
  );
}
