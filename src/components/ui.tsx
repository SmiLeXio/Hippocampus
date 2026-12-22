import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X, AlertTriangle, CheckCircle2, Info, LoaderCircle } from "lucide-react";
import { useApp } from "../store";

export function Spinner({ size = 18 }: { size?: number }) {
  return <LoaderCircle size={size} className="spin" />;
}

export function Modal({
  open,
  onClose,
  title,
  children,
  width = 560,
  footer,
  className = "",
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  width?: number;
  footer?: ReactNode;
  className?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div className="modal-root" role="dialog" aria-modal="true">
      <div className="modal-backdrop" onClick={onClose} />
      <div className={"modal-sheet anim-pop " + className} style={{ width }}>
        {title !== undefined && (
          <div className="modal-head">
            <h3 className="modal-title">{title}</h3>
            <button className="icon-btn" onClick={onClose} aria-label="关闭">
              <X size={18} />
            </button>
          </div>
        )}
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmModal({
  open,
  title,
  message,
  confirmText = "确认",
  cancelText = "取消",
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      width={440}
      footer={
        <>
          <button className="btn" onClick={onCancel} disabled={busy}>
            {cancelText}
          </button>
          <button className={"btn " + (danger ? "btn-danger" : "btn-primary")} onClick={onConfirm} disabled={busy}>
            {busy ? <Spinner size={16} /> : null}
            {confirmText}
          </button>
        </>
      }
    >
      <div className="confirm-message">{message}</div>
    </Modal>
  );
}

export function EmptyState({ icon, title, text }: { icon?: ReactNode; title: string; text?: string }) {
  return (
    <div className="empty-state">
      {icon && <div className="empty-icon">{icon}</div>}
      <div className="empty-title">{title}</div>
      {text && <div className="empty-text">{text}</div>}
    </div>
  );
}

export function Toasts() {
  const { toasts, dismissToast } = useApp();
  if (toasts.length === 0) return null;
  return createPortal(
    <div className="toast-layer">
      {toasts.map((t) => (
        <div key={t.id} className={"toast toast-" + t.kind} onClick={() => dismissToast(t.id)}>
          {t.kind === "success" ? (
            <CheckCircle2 size={16} />
          ) : t.kind === "error" ? (
            <AlertTriangle size={16} />
          ) : (
            <Info size={16} />
          )}
          <span>{t.text}</span>
        </div>
      ))}
    </div>,
    document.body,
  );
}

export function Chip({
  tone,
  children,
  className = "",
}: {
  tone?: "mint" | "coral" | "amber" | "violet" | "blue";
  children: ReactNode;
  className?: string;
}) {
  return <span className={"chip " + (tone ? "chip-" + tone : "") + " " + className}>{children}</span>;
}

/** Inline switch */
export function Switch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={"switch" + (checked ? " on" : "")}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-thumb" />
    </button>
  );
}
