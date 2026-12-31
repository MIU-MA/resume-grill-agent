import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { compositionInput, type CompositionInput } from "../../../domain/resume/composition.js";
import { RESUME_TEMPLATES, type ResumeTemplateId } from "../../../domain/resume/template.js";
import { CloseComposer, ComposerDialog } from "./ComposerDialog.js";
import type { ComposerControls } from "../bridge/controls.js";
import { MAX_PDF_ZOOM, MIN_PDF_ZOOM, usePdfNavigation } from "../resume/use-pdf-navigation.js";
import { useWorkbenchPreference } from "../workbench/state.js";

declare const __RESUME_SAMPLES__: Record<string, string>;
const samples = typeof __RESUME_SAMPLES__ === "undefined" ? {} : __RESUME_SAMPLES__;

type PickerProps = {
  draft: CompositionInput; composer: ComposerControls; disabled: boolean;
  onChange: (id: ResumeTemplateId, pdfHash?: string) => void;
};

export function ResumeTemplatePicker(props: PickerProps) {
  const [open, setOpen] = useState(false);
  const current = RESUME_TEMPLATES.find(t => t.id === props.draft.template)!;
  return <div className="resume-template-picker">
    <span className="resume-template-label">排版</span>
    <button type="button" className="resume-template-trigger" disabled={props.disabled} aria-label="更换简历模板"
      aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
      <img src={samples[current.id + ".webp"]} alt="" width={24} height={34} />
      <span>{current.name}</span>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="m6 9 6 6 6-6" /></svg>
    </button>
    <span className="resume-template-hint">重新排版</span>
    {open && <TemplateDialog {...props} close={() => setOpen(false)} />}
  </div>;
}

type Artifact = Awaited<ReturnType<ComposerControls["preview"]>>;

function TemplateDialog({draft, composer, onChange, close}: PickerProps & {close: () => void}) {
  // Hold the form snapshot while DSH rerenders the panel in response to command events.
  const [request] = useState(() => ({draft, composer}));
  const [inspected, setInspected] = useState(draft.template);
  const selected = useRef<HTMLButtonElement>(null);
  const [pdf, setPdf] = useState<Artifact>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const active = RESUME_TEMPLATES.find(t => t.id === inspected)!;
  const {summary, skills, extra, experiences} = request.draft.value;
  const filled = !!(summary.trim() || skills.trim() || extra.trim() ||
    experiences.some(item => item.organization.trim() || item.title.trim() || item.description.trim()));

  useLayoutEffect(() => {
    selected.current?.focus({preventScroll: true});
    selected.current?.scrollIntoView({block: "nearest", inline: "nearest"});
  }, []);

  useEffect(() => {
    if (!filled) return;
    const checked = compositionInput.safeParse({...request.draft, template: inspected});
    if (!checked.success) {
      const issue = checked.error.issues[0];
      setError(issue.code === "custom" ? issue.message : "请检查资料和经历是否超出长度限制。");
      return;
    }
    const controller = new AbortController();
    let url: string | undefined;
    const timer = setTimeout(() => {
      void request.composer.preview(checked.data, controller.signal).then(result => {
        if (controller.signal.aborted) URL.revokeObjectURL(result.url);
        else {
          url = result.url;
          setPdf(result);
        }
      }).catch(cause => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "预览失败，请重试。");
      });
    }, 120);
    return () => {
      clearTimeout(timer);
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [filled, request, inspected, retry]);

  return <ComposerDialog label="选择简历模板" className="rg-template-layer" onClose={close}>
    <div className="resume-template-dialog">
      <header className="resume-template-dialog-header">
        <div><h2>选择模板</h2><p>点选查看效果，自动适配一页。</p></div>
        <CloseComposer label="关闭模板选择" onClose={close} />
      </header>
      <div className="resume-template-dialog-body">
        <div className="resume-template-options" role="group" aria-label="简历模板">
          {RESUME_TEMPLATES.map(template => <button type="button" key={template.id} data-template={template.id}
            ref={inspected === template.id ? selected : undefined} className="resume-template-option"
            aria-label={"预览" + template.name + "模板"} aria-pressed={inspected === template.id} onClick={() => {
              if (template.id === inspected) return;
              setPdf(undefined);
              setError("");
              setInspected(template.id);
            }}>
            <img src={samples[template.id + ".webp"]} alt="" width={180} height={255} />
            <span><strong>{template.name}</strong><small>{template.description}</small></span>
            {inspected === template.id && <svg aria-hidden="true" className="resume-template-check"
              viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 6 9 17l-5-5" /></svg>}
          </button>)}
        </div>
        <section className="resume-template-preview" aria-label="模板排版预览">
          <div className="resume-template-preview-heading">
            <strong>{active.name}</strong>
            <span>{filled ? "使用当前简历内容" : "示例内容"}{pdf && " · 1 页"}</span>
          </div>
          <div className="resume-template-preview-pages" key={inspected}>
            {!filled ? <img src={samples[inspected + ".preview.webp"]} alt={active.name + "模板完整样张"}
              width={900} height={1273} /> : pdf ? <PdfPreview artifact={pdf} /> :
              <div role={error ? "alert" : "status"} className="resume-template-preview-status">
                {error ? <><p>{error}</p><button type="button" className="rg-compose-secondary"
                  onClick={() => {setError(""); setRetry(retry + 1);}}>重试预览</button></> :
                  <><span className="rg-compose-spinner" /><p>正在排版…</p></>}
              </div>}
          </div>
        </section>
      </div>
      <footer className="resume-template-dialog-footer">
        <span>原文件保留，修改另存为新稿。</span>
        <button type="button" className="rg-compose-ghost" onClick={close}>取消</button>
        <button type="button" className="rg-compose-primary" disabled={filled && !pdf}
          onClick={() => {onChange(inspected, pdf?.pdfHash); close();}}>使用{active.name}模板</button>
      </footer>
    </div>
  </ComposerDialog>;
}

function PdfPreview({artifact}: {artifact: Artifact}) {
  const container = useRef<HTMLDivElement>(null);
  const [savedZoom, setZoom] = useWorkbenchPreference<number>("resume-pdf-zoom", 100);
  const zoom = savedZoom >= MIN_PDF_ZOOM && savedZoom <= MAX_PDF_ZOOM ? savedZoom : 100;
  const nav = usePdfNavigation(container, true, zoom, setZoom);
  return <div className="pdf-preview">
    <div role="toolbar" aria-label="简历预览缩放" className="rg-pdf-zoom">
      <button type="button" aria-label="缩小简历预览" disabled={zoom <= MIN_PDF_ZOOM}
        onClick={() => nav.changeZoom(zoom - 10)}><ZoomIcon /></button>
      <span aria-live="polite">{zoom}%</span>
      <button type="button" aria-label="放大简历预览" disabled={zoom >= MAX_PDF_ZOOM}
        onClick={() => nav.changeZoom(zoom + 10)}><ZoomIcon plus /></button>
      <button type="button" disabled={zoom === 100} onClick={() => nav.changeZoom(100)}>适应宽度</button>
      <button type="button" aria-pressed={nav.hand} onClick={() => nav.setHand(!nav.hand)}>拖动查看</button>
      <span>滚轮滚动 · Ctrl / ⌘ 缩放</span>
    </div>
    <div ref={container} tabIndex={0} aria-label="简历预览画布" className="rg-pdf-page"
      style={{cursor: nav.cursor, userSelect: nav.dragging ? "none" : undefined}}>
      <img src={artifact.url} data-pdf-page="1" alt="简历 PDF 第 1 页" draggable={false}
        style={{width: "calc(min(100%, 794px) * " + zoom / 100 + ")"}} />
      <p>1 / 1</p>
    </div>
  </div>;
}

function ZoomIcon({plus = false}: {plus?: boolean}) {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 12h14" />{plus && <path d="M12 5v14" />}
  </svg>;
}
