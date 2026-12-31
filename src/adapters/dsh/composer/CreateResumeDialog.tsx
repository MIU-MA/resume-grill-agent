import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  blankComposition, compositionInput, composeResumeText, type CompositionSeed, type ResumeComposition,
} from "../../../domain/resume/composition.js";
import { DEFAULT_RESUME_TEMPLATE, type ResumePhoto, type ResumeTemplateId } from "../../../domain/resume/template.js";
import { CloseComposer, ComposerDialog } from "./ComposerDialog.js";
import { ResumeExperienceFields, ResumePhotoPicker, ResumeProfileFields } from "./CompositionFields.js";
import type { ComposerControls } from "../bridge/controls.js";
import { ResumeTemplatePicker } from "./ResumeTemplatePicker.js";
import { rememberInterruptedComposition, type InterruptedComposition } from "./interrupted-composition.js";

declare const __COMPOSER_CSS__: string;

type Props = {
  sessionId: string; recovered?: InterruptedComposition;
  sourceId?: string; composer: ComposerControls; onClose: () => void; onCreated: (id: string) => Promise<void>;
};
const textFields = {summary: "个人简介", skills: "专业技能", extra: "其他内容（证书、奖项等）"};
const blank = (): CompositionSeed => ({value: blankComposition(), template: DEFAULT_RESUME_TEMPLATE, raw: "", photos: []});

export function CreateResumeDialog({sessionId, sourceId, composer, recovered, onClose, onCreated}: Props) {
  const [controls] = useState(() => composer);
  const [source, setSource] = useState<CompositionSeed | undefined>(recovered);
  const snapshot = useRef<InterruptedComposition | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [emptySource] = useState(blank);
  const close = () => {
    if (busy) return;
    snapshot.current = undefined;
    onClose();
  };
  useLayoutEffect(() => () => {
    if (snapshot.current) rememberInterruptedComposition(sessionId, snapshot.current);
  }, [sessionId]);
  useEffect(() => {
    if (recovered) return;
    const controller = new AbortController();
    setLoadError("");
    void controls.load(sourceId, controller.signal).then(seed => {
      if (!controller.signal.aborted) setSource(seed);
    }).catch(cause => {
      if (!controller.signal.aborted) setLoadError(cause instanceof Error ? cause.message : "未能读取已有资料。");
    });
    return () => controller.abort();
  }, [controls, sourceId, attempt, recovered]);

  return <ComposerDialog label="新建简历" className="rg-new-resume" onClose={close}>
    <style>{__COMPOSER_CSS__}</style>
    <header className="rg-compose-header">
      <div>
        <h2>新建简历</h2>
        <p>{recovered && !empty ? "已恢复本次会话中断前的填写内容，请核对后生成。"
          : source?.raw && !empty ? "已带入当前简历和官网填写的资料，核对后生成新文件。" : "复用官网填写的资料和经历，补充内容后生成 PDF。"}</p>
      </div>
      {!empty && source?.raw && <button type="button" className="rg-compose-reset" disabled={busy || reading}
        onClick={() => setEmpty(true)}>从空白开始</button>}
      <CloseComposer label="关闭新建简历" disabled={busy} onClose={close} />
    </header>
    {source || empty ? <CompositionForm key={String(empty)} source={empty ? emptySource : source!} composer={controls}
      snapshot={snapshot} recovered={empty ? undefined : recovered}
      busy={busy} setBusy={setBusy} reading={reading} setReading={setReading} onCreated={onCreated} onClose={close} />
      : loadError ? <div className="rg-compose-load rg-compose-row"><span role="alert">{loadError}</span>
        <button type="button" className="rg-compose-secondary" onClick={() => setAttempt(attempt + 1)}>重新读取</button>
        <button type="button" className="rg-compose-ghost" onClick={() => setEmpty(true)}>从空白开始</button>
      </div> : <p className="rg-compose-load" role="status">正在读取已有资料…</p>}
  </ComposerDialog>;
}

function CompositionForm({source, composer, recovered, snapshot, busy, setBusy, reading, setReading, onCreated, onClose}: Omit<Props, "sessionId"> & {
  snapshot: RefObject<InterruptedComposition | undefined>;
  source: CompositionSeed; busy: boolean; setBusy: (busy: boolean) => void;
  reading: boolean; setReading: (reading: boolean) => void;
}) {
  const [value, setValue] = useState(source.value);
  const initialPhoto = recovered ? recovered.selected : source.photos.length === 1 ? source.photos[0] : undefined;
  const [photo, setPhoto] = useState<ResumePhoto | null | undefined>(initialPhoto);
  const [template, setTemplate] = useState(source.template);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<{
    value: ResumeComposition; photo?: ResumePhoto | null; template: ResumeTemplateId; hash?: string;
  }>();
  const submitting = useRef(false);
  const needsChoice = photo === undefined && (source.photos.length > 1 || !!source.photoError);
  const draft = {value, template, photo: photo ?? null};
  useLayoutEffect(() => {
    // A DSH panel can be unmounted while a user is typing. A save in progress
    // has an unknown result, so it must never be restored as a fresh submission.
    const dirty = recovered || value !== source.value || template !== source.template || photo !== initialPhoto;
    snapshot.current = !busy && dirty ? {...source, value, template, selected: photo} : undefined;
  }, [busy, value, source, template, photo, initialPhoto, recovered, snapshot]);

  async function save() {
    if (busy || submitting.current || reading || needsChoice) return;
    setError("");
    const checked = compositionInput.safeParse(draft);
    if (!checked.success) {
      const issue = checked.error.issues[0];
      setError(issue.code === "custom" ? issue.message : "请检查资料和经历是否超出长度限制。");
      return;
    }
    submitting.current = true;
    setBusy(true);
    try {
      composeResumeText(checked.data.value);
      const hash = preview?.value === value && preview.photo === photo && preview.template === template
        ? preview.hash : undefined;
      const id = await composer.create(checked.data, hash);
      await onCreated(id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "简历未能生成，请重试。");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <form onSubmit={event => {event.preventDefault(); void save();}} onChange={() => setError("")}>
    <div className="rg-compose-body">
      <section>
        <h3>个人资料</h3>
        <ResumeProfileFields profile={value.profile} disabled={busy} onChange={profile => setValue({...value, profile})} />
        <ResumePhotoPicker source={source} photo={photo} onChange={setPhoto} disabled={busy}
          reading={reading} onReadingChange={setReading} />
      </section>
      <section className="rg-compose-history">
        <h3>教育、工作与项目经历</h3>
        <ResumeExperienceFields items={value.experiences} disabled={busy}
          onChange={experiences => setValue({...value, experiences})} />
      </section>
      {(["summary", "skills", "extra"] as const).map(key => <label key={key}>{textFields[key]}
        <textarea aria-label={textFields[key]} disabled={busy} maxLength={15000} value={value[key]}
          onChange={event => setValue({...value, [key]: event.target.value})} />
      </label>)}
      {source.raw && <details className="rg-compose-raw">
        <summary>对照当前简历原文</summary><pre>{source.raw}</pre>
      </details>}
      <ResumeTemplatePicker draft={draft} composer={composer} disabled={busy || reading}
        onChange={(template, hash) => {
          setTemplate(template);
          setPreview({value, photo, template, hash});
          setError("");
        }} />
    </div>
    <footer className="rg-compose-footer">
      <div>{error ? <span role="alert">{error}</span> : needsChoice ? "请选择要保留的照片，或确认不放照片。"
        : "仅在本机排版。确认后的资料也可用于官网填写。"}</div>
      <div className="rg-compose-row">
        <button type="button" className="rg-compose-ghost" disabled={busy} onClick={onClose}>取消</button>
        <button type="submit" className="rg-compose-primary" disabled={busy || reading || needsChoice}>
          {busy ? "正在生成…" : "生成简历"}
        </button>
      </div>
    </footer>
  </form>;
}
