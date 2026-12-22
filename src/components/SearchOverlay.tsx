import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CornerDownLeft, Search } from "lucide-react";
import "./SearchOverlay.css";
import { useApp } from "../store";
import { categoryIcon } from "../lib/icons";
import { getItemSchema } from "../lib/itemSchemas";
import { valueToText } from "../lib/format";
import type { FieldView } from "../lib/api";

interface Hit {
  field: FieldView;
  catName: string;
  preview: string;
  score: number;
}

const MAX_HITS = 30;

function isSensitive(f: FieldView): boolean {
  return f.sensitivity === "sensitive" || f.sensitivity === "highly_sensitive";
}

function previewOf(f: FieldView, sensitive: boolean): string {
  if (!f.filled) return "未填写";
  if (sensitive) return "••••••";
  const text = valueToText(f.value);
  return text.length > 64 ? `${text.slice(0, 64)}…` : text;
}

/** Searchable text for a field. Sensitive values are never included. */
function haystack(f: FieldView, catName: string): string {
  const parts: string[] = [f.label, catName, f.id];
  if (!isSensitive(f) && f.filled) {
    const v = f.value;
    if (typeof v === "string") {
      parts.push(v);
    } else if (typeof v === "number" || typeof v === "boolean") {
      parts.push(String(v));
    } else if (Array.isArray(v)) {
      const primary = getItemSchema(f.id)?.primary ?? "name";
      for (const it of v) {
        if (it && typeof it === "object" && !Array.isArray(it)) {
          const o = it as Record<string, unknown>;
          for (const key of [primary, "name", "title", "service", "brand_model", "place"]) {
            const s = o[key];
            if (typeof s === "string" && s) parts.push(s);
          }
        } else if (typeof it === "string") {
          parts.push(it);
        }
      }
    } else if (v && typeof v === "object") {
      for (const s of Object.values(v as Record<string, unknown>)) {
        if (typeof s === "string" && s) parts.push(s);
      }
    }
  }
  return parts.join(" \u0001 ").toLowerCase();
}

/** Highlight the first occurrence of the query inside a piece of text. */
function Hi({ text, q }: { text: string; q: string }) {
  const needle = q.trim().split(/\s+/)[0] ?? "";
  if (!needle) return <>{text}</>;
  const idx = text.toLowerCase().indexOf(needle.toLowerCase());
  if (idx < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="so-mark">{text.slice(idx, idx + needle.length)}</mark>
      {text.slice(idx + needle.length)}
    </>
  );
}

export function SearchOverlay({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { fields, categoryById, navigate } = useApp();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setQ("");
    setSel(0);
    const t = window.setTimeout(() => inputRef.current?.focus(), 24);
    return () => window.clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const tokens = useMemo(() => q.trim().toLowerCase().split(/\s+/).filter(Boolean), [q]);

  const hits = useMemo<Hit[]>(() => {
    const out: Hit[] = [];
    for (const f of fields) {
      const catName = categoryById[f.category]?.name ?? "";
      const sensitive = isSensitive(f);

      // Nothing typed yet: offer the fields that are already filled.
      if (tokens.length === 0) {
        if (!f.filled) continue;
        out.push({ field: f, catName, preview: previewOf(f, sensitive), score: 0 });
        continue;
      }

      const hay = haystack(f, catName);
      if (!tokens.every((t) => hay.includes(t))) continue;

      const label = f.label.toLowerCase();
      const first = tokens[0] ?? "";
      const catLower = catName.toLowerCase();
      const score = label.startsWith(first) ? 0 : label.includes(first) ? 1 : catLower.includes(first) ? 2 : 3;
      out.push({ field: f, catName, preview: previewOf(f, sensitive), score });
    }
    out.sort(
      (a, b) =>
        a.score - b.score ||
        Number(b.field.filled) - Number(a.field.filled) ||
        a.field.label.localeCompare(b.field.label, "zh"),
    );
    return out.slice(0, MAX_HITS);
  }, [fields, categoryById, tokens]);

  useEffect(() => {
    setSel(0);
  }, [q]);

  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>(".so-row.sel");
    el?.scrollIntoView({ block: "nearest" });
  }, [sel, open, hits]);

  if (!open) return null;

  const pick = (hit: Hit | undefined) => {
    if (!hit) return;
    navigate({ page: "category", id: hit.field.category });
    onClose();
  };

  return createPortal(
    <div className="so-root" role="dialog" aria-modal="true" aria-label="搜索档案">
      <div className="so-backdrop" onClick={onClose} />
      <div className="so-sheet anim-pop">
        <div className="so-input-row">
          <Search size={17} className="so-input-icon" />
          <input
            ref={inputRef}
            className="so-input"
            value={q}
            spellCheck={false}
            autoComplete="off"
            placeholder="搜索字段、类别，或已填写的内容…"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSel((s) => Math.min(s + 1, Math.max(hits.length - 1, 0)));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSel((s) => Math.max(s - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                pick(hits[sel]);
              }
            }}
          />
          <kbd className="so-kbd">Esc</kbd>
        </div>

        <div className="so-results scroll-y" ref={listRef}>
          {hits.length === 0 ? (
            <div className="so-empty">
              {q.trim()
                ? `没有找到和「${q.trim()}」有关的字段`
                : "还没有已填写的内容 —— 输入关键词试试，或者按 Ctrl+J 让 AI 帮你录一条"}
            </div>
          ) : (
            <>
              {tokens.length === 0 && <div className="so-section-label">已填写</div>}
              {hits.map((h, i) => {
                const Icon = categoryIcon(categoryById[h.field.category]?.icon);
                return (
                  <button
                    key={h.field.id}
                    className={"so-row" + (i === sel ? " sel" : "") + (h.field.filled ? "" : " unfilled")}
                    onMouseEnter={() => setSel(i)}
                    onClick={() => pick(h)}
                  >
                    <span className="so-icon">
                      <Icon size={15} />
                    </span>
                    <span className="so-text">
                      <span className="so-label truncate">
                        <Hi text={h.field.label} q={q} />
                      </span>
                      <span className="so-preview truncate">
                        <Hi text={h.preview} q={q} />
                      </span>
                    </span>
                    <span className="so-cat chip">
                      <Hi text={h.catName} q={q} />
                    </span>
                    {isSensitive(h.field) && (
                      <span className="so-lock" title="敏感字段">
                        敏感
                      </span>
                    )}
                    {i === sel && (
                      <span className="so-enter">
                        <CornerDownLeft size={13} />
                      </span>
                    )}
                  </button>
                );
              })}
            </>
          )}
        </div>

        <div className="so-foot">
          <span className="so-hint">
            <kbd>↑</kbd>
            <kbd>↓</kbd> 选择
          </span>
          <span className="so-hint">
            <kbd>Enter</kbd> 打开
          </span>
          <span className="so-hint">
            <kbd>Esc</kbd> 关闭
          </span>
          <span className="grow" />
          <span className="so-count faint">{hits.length} 个结果</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
