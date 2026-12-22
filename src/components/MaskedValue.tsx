import { useState } from "react";
import { Eye, EyeOff, Copy, Lock, LoaderCircle } from "lucide-react";
import { useApp } from "../store";
import type { FieldView } from "../lib/api";
import { valueToText } from "../lib/format";

/**
 * Displays a field value. Sensitive fields render as a mosaic placeholder that
 * never contains the real value until the user clicks the eye (which calls
 * Go's Reveal and, for highly_sensitive fields, triggers re-auth). Revealed
 * values auto-hide after a short while.
 */
export function MaskedValue({
  field,
  allowCopy = true,
  mono = false,
  className = "",
  emptyText = "未填写",
  large = false,
}: {
  field: FieldView;
  allowCopy?: boolean;
  mono?: boolean;
  className?: string;
  emptyText?: string;
  large?: boolean;
}) {
  const { revealed, reveal, hide, copy } = useApp();
  const [busy, setBusy] = useState(false);
  const has = field.filled;
  const isRevealed = has && Object.prototype.hasOwnProperty.call(revealed, field.id);
  const val = isRevealed ? revealed[field.id] : undefined;

  if (!has) {
    return <span className={"mv-empty faint " + className}>{emptyText}</span>;
  }

  const doReveal = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (busy) return;
    setBusy(true);
    try {
      await reveal(field.id);
    } finally {
      setBusy(false);
    }
  };

  if (isRevealed) {
    const text = valueToText(val);
    return (
      <span className={"mv mv-show " + (large ? "mv-large " : "") + className}>
        <span className={"mv-text selectable " + (mono ? "mono" : "")} title={text}>
          {text}
        </span>
        {allowCopy && (typeof val === "string" || typeof val === "number") && (
          <button
            type="button"
            className="mv-btn"
            title="复制"
            onClick={(e) => {
              e.stopPropagation();
              void copy(String(val), field.label);
            }}
          >
            <Copy size={large ? 16 : 14} />
          </button>
        )}
        <button
          type="button"
          className="mv-btn"
          title="隐藏"
          onClick={(e) => {
            e.stopPropagation();
            hide(field.id);
          }}
        >
          <EyeOff size={large ? 16 : 14} />
        </button>
      </span>
    );
  }

  const isHigh = field.sensitivity === "highly_sensitive";
  return (
    <span className={"mv mv-mask " + (large ? "mv-large " : "") + className}>
      <span className="masked">
        {field.masked || "••••••••"}
      </span>
      <button
        type="button"
        className="mv-btn"
        title={isHigh ? "查看（需再次验证身份）" : "查看"}
        onClick={doReveal}
      >
        {busy ? <LoaderCircle size={large ? 16 : 14} className="spin" /> : isHigh ? <Lock size={large ? 16 : 14} /> : <Eye size={large ? 16 : 14} />}
      </button>
    </span>
  );
}

/** Renders any revealed/plain value as inline text (no masking). */
export function PlainValue({ value, mono = false, empty = "—" }: { value: unknown; mono?: boolean; empty?: string }) {
  if (value === null || value === undefined || value === "") return <span className="faint">{empty}</span>;
  return <span className={mono ? "mono" : ""}>{valueToText(value)}</span>;
}
