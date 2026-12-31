import { useLayoutEffect, useRef, type ReactNode } from "react";

/** Native modal layering works in both the narrow chat panel and the full DSH workspace. */
export function ComposerDialog({label, className, onClose, children}: {
  label: string; className: string; onClose: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className={"rg-composer " + className} aria-label={label} aria-modal="true"
    onCancel={event => {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }}
    onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}>
    {children}
  </dialog>;
}

export function CloseComposer({label, disabled, onClose}: {label: string; disabled?: boolean; onClose: () => void}) {
  return <button type="button" aria-label={label} className="rg-compose-close" disabled={disabled} onClick={onClose}>
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
  </button>;
}
