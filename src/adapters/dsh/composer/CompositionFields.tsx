import { useRef, useState, type ReactNode } from "react";
import {
  compositionKinds, compositionLabels, contactKeys, type CompositionExperience,
  type CompositionSeed, type ResumeComposition,
} from "../../../domain/resume/composition.js";
import type { ResumePhoto } from "../../../domain/resume/template.js";
import { readResumePhoto } from "./read-resume-photo.js";

const contactLimits = { name: 100, phone: 40, email: 254, city: 100, github: 500, portfolio: 500 };
type Profile = ResumeComposition["profile"];

export function ResumeProfileFields({profile, disabled, onChange}: {
  profile: Profile; disabled: boolean; onChange: (next: Profile) => void;
}) {
  return <div className="rg-compose-grid">
    {contactKeys.map(key => <label key={key}>{compositionLabels[key]}
      <input disabled={disabled} maxLength={contactLimits[key]}
        type={key === "email" ? "email" : key === "phone" ? "tel" : "text"}
        value={profile[key]} onChange={event => onChange({...profile, [key]: event.target.value})} />
    </label>)}
  </div>;
}

export function ResumePhotoPicker({source, photo, disabled, reading, onChange, onReadingChange}: {
  source: CompositionSeed; photo: ResumePhoto | null | undefined; disabled: boolean; reading: boolean;
  onChange: (value: ResumePhoto | null) => void; onReadingChange: (reading: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const {photos, photoError} = source;
  function select(value: ResumePhoto | null) {
    setError("");
    onChange(value);
  }
  async function upload(file: File) {
    onReadingChange(true);
    setError("");
    try {
      select({...await readResumePhoto(file), position: photo?.position ?? "right"});
    } catch (cause) {
      setError(cause instanceof Error && !(cause instanceof DOMException) ? cause.message : "照片读取失败，请换一张图片。");
    } finally {
      onReadingChange(false);
    }
  }
  return <div className="rg-compose-photos">
    {photoError && photo === undefined ? <p role="alert">{photoError}</p>
      : photos.length > 1 ? <div className="rg-compose-row">
        <span>选择要保留的照片</span>
        {photos.map((item, index) => <button type="button" key={index}
          aria-label={"使用原文件图片 " + (index + 1)} aria-pressed={photo?.dataUrl === item.dataUrl}
          className="rg-source-photo" disabled={disabled || reading} onClick={() => select(item)}>
          <img src={item.dataUrl} alt={"原文件图片 " + (index + 1)} width={48} height={64} />
        </button>)}
        <button type="button" disabled={disabled || reading} onClick={() => select(null)}>不放照片</button>
      </div> : photos.length === 1 && photo?.dataUrl === photos[0].dataUrl
        ? <p>已带入原文件图片，请核对下方缩略图。</p> : null}
    <div className="rg-compose-row">
      {photo && <img className="rg-photo" src={photo.dataUrl} alt="简历照片" width={36} height={48} />}
      <button type="button" disabled={disabled || reading} onClick={() => input.current?.click()}>
        {reading ? "正在处理照片…" : photo ? "更换照片" : "上传照片"}
      </button>
      {photo && <>
        <select aria-label="照片位置" disabled={disabled || reading} value={photo.position}
          onChange={event => select({...photo, position: event.target.value as ResumePhoto["position"]})}>
          <option value="right">抬头右侧</option><option value="left">抬头左侧</option>
        </select>
        <button type="button" disabled={disabled || reading} onClick={() => select(null)}>移除照片</button>
      </>}
      <input ref={input} aria-label="上传简历照片" type="file" accept="image/jpeg,image/png,image/webp" hidden
        disabled={disabled || reading} onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void upload(file);
        }} />
      {error && <span role="alert">{error}</span>}
    </div>
    {photo === undefined && (photos.length > 1 || photoError) &&
      <button type="button" className="rg-no-photo" disabled={disabled || reading}
        onClick={() => select(null)}>确认不放照片</button>}
  </div>;
}

const entryLabels = {
  organization: "学校 / 公司 / 项目名称", title: "专业 / 职位 / 项目角色",
  start: "开始时间（YYYY-MM）", end: "结束时间（YYYY-MM 或至今）",
};

function ExperienceDetails({initiallyOpen, children}: {initiallyOpen: boolean; children: ReactNode}) {
  const [open, setOpen] = useState(initiallyOpen);
  return <details className="rg-compose-experience" open={open}
    onToggle={event => setOpen(event.currentTarget.open)}>{children}</details>;
}

export function ResumeExperienceFields({items, disabled, onChange}: {
  items: CompositionExperience[]; disabled: boolean; onChange: (items: CompositionExperience[]) => void;
}) {
  function update(index: number, patch: Partial<CompositionExperience>) {
    onChange(items.map((item, i) => i === index ? {...item, ...patch} : item));
  }
  return <>
    {items.map((item, index) => <ExperienceDetails key={item.id} initiallyOpen={!item.organization}>
      <summary>{compositionKinds[item.kind]} · {item.organization || "第 " + (index + 1) + " 段"}</summary>
      <div className="rg-compose-grid">
        <label>类型<select aria-label="类型" disabled={disabled} value={item.kind}
          onChange={event => update(index, {kind: event.target.value as CompositionExperience["kind"]})}>
          {Object.entries(compositionKinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        {(["organization", "title", "start", "end"] as const).map(key => <label key={key}>{entryLabels[key]}
          <input value={item[key]} maxLength={key === "start" || key === "end" ? 30 : 200}
            disabled={disabled} onChange={event => update(index, {[key]: event.target.value})} />
        </label>)}
        <label className="rg-description">经历内容<textarea aria-label="经历内容" value={item.description} maxLength={5000}
          disabled={disabled} onChange={event => update(index, {description: event.target.value})} /></label>
      </div>
      <button type="button" className="rg-compose-ghost" disabled={disabled}
        onClick={() => onChange(items.filter((_, i) => i !== index))}>移除</button>
    </ExperienceDetails>)}
    <button type="button" className="rg-compose-secondary" disabled={disabled || items.length >= 30}
      onClick={() => onChange([...items, {
        id: crypto.randomUUID(), kind: "work", organization: "", title: "", start: "", end: "", description: "",
      }])}>添加一段经历</button>
  </>;
}
