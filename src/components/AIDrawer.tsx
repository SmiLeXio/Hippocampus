import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  MessageSquare,
  RotateCcw,
  Send,
  Settings,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import "./ai.css";
import { useApp } from "../store";
import { AI, ERR, friendlyError, hasCode, type ApplyResult, type Proposal } from "../lib/api";
import { formatDateTime, isFilled, valueToText } from "../lib/format";
import { Chip, ConfirmModal, Spinner } from "./ui";

/** Example prompts shown in the empty state. */
const EXAMPLES = [
  "我今年 28 岁，身高 178cm，体重 72kg",
  "记住我的手机号是 13800138000",
  "我 2023 年本科毕业于某某大学计算机专业",
  "我每月房租 3500，明年 1 月 1 日到期",
];

/** Textarea grows up to ~5 lines before it starts scrolling. */
const MAX_INPUT_H = 132;

type ProposalStatus = "pending" | "applied" | "ignored" | "failed";

interface LocalProposal extends Proposal {
  key: string;
  selected: boolean;
  status: ProposalStatus;
}

interface LocalMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  at: string;
  proposals?: LocalProposal[];
  /** user message failed to send */
  failed?: boolean;
  retryText?: string;
}

function nowIso(): string {
  return new Date().toISOString();
}

function timeLabel(at: string): ReactNode {
  const s = formatDateTime(at);
  if (!s) return null;
  return <div className="ai-time">{s.length >= 5 ? s.slice(-5) : s}</div>;
}

function isComplex(v: unknown): boolean {
  return v !== null && typeof v === "object";
}

/** Renders a plain JSON value — objects/arrays as a pretty JSON preview. */
function renderValue(v: unknown): ReactNode {
  if (isComplex(v)) {
    return <pre className="ai-json">{JSON.stringify(v, null, 2)}</pre>;
  }
  const text = valueToText(v);
  if (!text) return <span className="ai-val-empty">（空）</span>;
  return <span>{text}</span>;
}

function SensTag({ sensitivity }: { sensitivity: string }) {
  if (sensitivity === "highly_sensitive") return <span className="ai-sens ai-sens-high">高敏感</span>;
  if (sensitivity === "sensitive") return <span className="ai-sens ai-sens-mid">敏感</span>;
  return null;
}

/** One proposal rendered as an old → new diff card with a checkbox. */
function ProposalCard({
  p,
  categoryName,
  disabled,
  onToggle,
}: {
  p: LocalProposal;
  categoryName: string;
  disabled: boolean;
  onToggle: () => void;
}) {
  const applied = p.status === "applied";
  const failed = p.status === "failed";

  let oldNode: ReactNode;
  if (!p.hasOld || (!p.hidden && !isFilled(p.old))) {
    oldNode = <span className="ai-val-empty">（未填写）</span>;
  } else if (p.hidden) {
    oldNode = <span className="ai-val-hidden">••••••</span>;
  } else {
    oldNode = renderValue(p.old);
  }

  let newNode: ReactNode;
  if (p.new === null || p.new === undefined) {
    newNode = <span className="ai-val-clear">（清空）</span>;
  } else {
    newNode = renderValue(p.new);
  }

  const cardClass =
    "ai-card" + (applied ? " is-applied" : failed ? " is-failed" : p.selected ? "" : " is-off");

  return (
    <div className={cardClass}>
      <div className="ai-card-head">
        <button
          type="button"
          role="checkbox"
          aria-checked={p.selected}
          aria-label={"选择写入 " + (p.label || p.field)}
          className={"ai-check" + (p.selected ? " on" : "")}
          disabled={disabled || applied}
          onClick={onToggle}
        >
          {p.selected ? <Check size={13} strokeWidth={3} /> : null}
        </button>
        <div className="ai-card-title">
          <span className="ai-card-label">{p.label || p.field}</span>
          <Chip className="ai-cat">{categoryName}</Chip>
          <SensTag sensitivity={p.sensitivity} />
        </div>
        {applied && (
          <span className="ai-applied">
            <Check size={13} strokeWidth={3} /> 已写入
          </span>
        )}
        {failed && <span className="ai-failed-tag">写入失败</span>}
      </div>

      <div className="ai-diff">
        <div className="ai-val ai-val-old">{oldNode}</div>
        <ArrowRight size={15} className="ai-diff-arrow" />
        <div className="ai-val ai-val-new">{newNode}</div>
      </div>

      {p.note ? <div className="ai-note">{p.note}</div> : null}
    </div>
  );
}

export function AIDrawer({ open }: { open: boolean }) {
  const { categoryById, navigate, closeAI, toast, refresh, requestReauth, reauthOpen } = useApp();

  const [messages, setMessages] = useState<LocalMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [needConfig, setNeedConfig] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);

  const loadedRef = useRef(false);
  const seqRef = useRef(0);
  const bodyRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  const nextId = useCallback(() => `m${++seqRef.current}`, []);

  // ---- load stored history the first time the drawer opens ---------------
  useEffect(() => {
    if (!open || loadedRef.current) return;
    loadedRef.current = true;
    AI.history()
      .then((h) => {
        const list = h ?? [];
        if (list.length === 0) return;
        setMessages((prev) =>
          prev.length > 0
            ? prev
            : list.map((m) => ({
                id: nextId(),
                role: m.role === "user" ? ("user" as const) : ("assistant" as const),
                content: m.content ?? "",
                at: m.at ?? "",
              })),
        );
      })
      .catch(() => {
        /* history is a convenience; stay quiet if it fails */
      });
  }, [open, nextId]);

  // ---- Esc closes (but not while another modal owns the key) -------------
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (confirmClear || reauthOpen) return;
      closeAI();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, confirmClear, reauthOpen, closeAI]);

  // ---- autoscroll to the newest message ---------------------------------
  useEffect(() => {
    if (!open) return;
    const el = bodyRef.current;
    if (!el) return;
    const raf = window.requestAnimationFrame(() => {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, messages, sending, needConfig]);

  // ---- textarea auto-grow -------------------------------------------------
  useEffect(() => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, MAX_INPUT_H) + "px";
    el.style.overflowY = el.scrollHeight > MAX_INPUT_H ? "auto" : "hidden";
  }, [input, open]);

  // ---- focus the composer when the drawer slides in ----------------------
  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => taRef.current?.focus(), 260);
    return () => window.clearTimeout(t);
  }, [open]);

  // ---- helpers ------------------------------------------------------------
  const patchMessage = useCallback((id: string, patch: Partial<LocalMessage>) => {
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  }, []);

  const dropMessage = useCallback((id: string) => {
    setMessages((prev) => prev.filter((m) => m.id !== id));
  }, []);

  const toggleProposal = useCallback((msgId: string, key: string) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id !== msgId
          ? m
          : {
              ...m,
              proposals: (m.proposals ?? []).map((p) =>
                p.key === key && p.status !== "applied" ? { ...p, selected: !p.selected } : p,
              ),
            },
      ),
    );
  }, []);

  const ignoreAll = useCallback((msgId: string) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id !== msgId
          ? m
          : {
              ...m,
              proposals: (m.proposals ?? []).map((p) =>
                p.status === "applied" ? p : { ...p, selected: false, status: "ignored" as ProposalStatus },
              ),
            },
      ),
    );
  }, []);

  // ---- send ---------------------------------------------------------------
  const send = useCallback(
    async (raw?: string) => {
      const text = (raw ?? input).trim();
      if (!text || sending) return;
      const uid = nextId();
      setInput("");
      setNeedConfig(false);
      setSending(true);
      setMessages((prev) => [...prev, { id: uid, role: "user", content: text, at: nowIso() }]);
      try {
        const res = await AI.chat(text);
        const proposals: LocalProposal[] = (res?.proposals ?? []).map((p, i) => ({
          ...p,
          key: `${uid}-p${i}`,
          selected: true,
          status: "pending",
        }));
        setMessages((prev) => [
          ...prev,
          {
            id: nextId(),
            role: "assistant",
            content: res?.reply ?? "",
            at: nowIso(),
            proposals,
          },
        ]);
      } catch (e) {
        const msg = friendlyError(e);
        if (hasCode(e, ERR.aiNotConfigured) || msg.includes("还没有配置 AI")) {
          setNeedConfig(true);
        } else {
          toast(msg, "error");
          patchMessage(uid, { failed: true, retryText: text });
        }
      } finally {
        setSending(false);
      }
    },
    [input, sending, nextId, toast, patchMessage],
  );

  const retrySend = useCallback(
    (m: LocalMessage) => {
      if (sending) return;
      const text = m.retryText ?? m.content;
      dropMessage(m.id);
      void send(text);
    },
    [sending, dropMessage, send],
  );

  // ---- apply selected proposals ------------------------------------------
  const applySelected = useCallback(
    async (msg: LocalMessage) => {
      if (applyingId) return;
      const chosen = (msg.proposals ?? []).filter(
        (p) => p.selected && (p.status === "pending" || p.status === "failed"),
      );
      if (chosen.length === 0) return;

      const payload: Proposal[] = chosen.map((p) => ({
        field: p.field,
        label: p.label,
        category: p.category,
        sensitivity: p.sensitivity,
        hasOld: p.hasOld,
        old: p.old,
        new: p.new,
        hidden: p.hidden,
        note: p.note,
      }));

      setApplyingId(msg.id);
      try {
        let res: ApplyResult;
        try {
          res = await AI.apply(payload);
        } catch (e) {
          if (hasCode(e, ERR.reauth)) {
            const ok = await requestReauth();
            if (!ok) return;
            res = await AI.apply(payload);
          } else {
            throw e;
          }
        }

        const appliedSet = new Set(res?.applied ?? []);
        const failedSet = new Set(res?.failed ?? []);
        const keys = new Set(chosen.map((p) => p.key));

        setMessages((prev) =>
          prev.map((m) =>
            m.id !== msg.id
              ? m
              : {
                  ...m,
                  proposals: (m.proposals ?? []).map((p) => {
                    if (!keys.has(p.key)) return p;
                    if (appliedSet.has(p.field)) return { ...p, selected: false, status: "applied" as ProposalStatus };
                    if (failedSet.has(p.field)) return { ...p, status: "failed" as ProposalStatus };
                    return p;
                  }),
                },
          ),
        );

        if (appliedSet.size > 0) {
          toast(`已写入 ${appliedSet.size} 项`, "success");
          await refresh();
        }
        if (failedSet.size > 0) toast(`有 ${failedSet.size} 项没能写入，请稍后再试`, "error");
        if (res?.error) toast(res.error, "error");
      } catch (e) {
        toast(friendlyError(e), "error");
      } finally {
        setApplyingId(null);
      }
    },
    [applyingId, requestReauth, refresh, toast],
  );

  // ---- clear the conversation --------------------------------------------
  const doClear = useCallback(async () => {
    setClearing(true);
    try {
      await AI.clearHistory();
      setMessages([]);
      setNeedConfig(false);
      setConfirmClear(false);
      toast("对话已清空", "success");
    } catch (e) {
      toast(friendlyError(e), "error");
    } finally {
      setClearing(false);
    }
  }, [toast]);

  if (!open) return null;

  const empty = messages.length === 0 && !sending && !needConfig;
  const nothingToClear = messages.length === 0 && !sending && !needConfig;

  return (
    <div className="ai-root">
      <div className="ai-scrim" onClick={closeAI} />

      <aside className="ai-drawer" role="dialog" aria-modal aria-label="AI 录入">
        <header className="ai-head">
          <div className="ai-head-icon">
            <Sparkles size={19} />
          </div>
          <div className="ai-head-text">
            <div className="ai-head-title">AI 录入</div>
            <div className="ai-head-sub">说一句话，我帮你记进档案</div>
          </div>
          <div className="ai-head-actions">
            <button
              type="button"
              className="ai-clear"
              onClick={() => setConfirmClear(true)}
              disabled={nothingToClear}
              title="清空对话记录"
            >
              <Trash2 size={14} />
              <span>清空对话</span>
            </button>
            <button type="button" className="icon-btn" onClick={closeAI} aria-label="关闭" title="关闭 (Esc)">
              <X size={18} />
            </button>
          </div>
        </header>

        <div className="ai-body scroll-y" ref={bodyRef}>
          {empty && (
            <div className="ai-empty">
              <div className="ai-empty-badge">
                <Sparkles size={22} />
              </div>
              <div className="ai-empty-title">把你想记下的事说给我听</div>
              <p className="ai-empty-text">
                不用管字段和格式，像聊天一样说一句就行。我会先整理成待确认的条目，你点了「写入所选」才会真正写进档案。
              </p>
              <div className="ai-examples">
                {EXAMPLES.map((ex) => (
                  <button
                    type="button"
                    key={ex}
                    className="ai-example"
                    onClick={() => {
                      setInput(ex);
                      taRef.current?.focus();
                    }}
                  >
                    <MessageSquare size={13} />
                    <span>{ex}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m) => {
            if (m.role === "user") {
              return (
                <div className="ai-msg user" key={m.id}>
                  <div className="ai-bubble">{m.content}</div>
                  {m.failed ? (
                    <div className="ai-fail">
                      <AlertTriangle size={13} />
                      <span>发送失败</span>
                      <button
                        type="button"
                        className="ai-fail-btn"
                        onClick={() => retrySend(m)}
                        disabled={sending}
                        title="重新发送"
                      >
                        <RotateCcw size={12} /> 重试
                      </button>
                      <button
                        type="button"
                        className="ai-fail-btn ai-fail-ignore"
                        onClick={() => dropMessage(m.id)}
                        title="忽略这条消息"
                      >
                        忽略
                      </button>
                    </div>
                  ) : (
                    timeLabel(m.at)
                  )}
                </div>
              );
            }

            const cards = (m.proposals ?? []).filter((p) => p.status !== "ignored");
            const selectable = cards.filter((p) => p.status === "pending" || p.status === "failed");
            const chosen = selectable.filter((p) => p.selected);
            const busy = applyingId === m.id;

            return (
              <div className="ai-msg assistant" key={m.id}>
                {m.content.trim() ? <div className="ai-bubble">{m.content}</div> : null}
                {cards.length > 0 && (
                  <div className="ai-proposals">
                    {cards.map((p) => (
                      <ProposalCard
                        key={p.key}
                        p={p}
                        categoryName={categoryById[p.category]?.name ?? p.category}
                        disabled={busy}
                        onToggle={() => toggleProposal(m.id, p.key)}
                      />
                    ))}
                    {selectable.length > 0 && (
                      <div className="ai-proposal-bar">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={busy || chosen.length === 0}
                          onClick={() => void applySelected(m)}
                        >
                          {busy ? <Spinner size={14} /> : <Check size={14} />}
                          写入所选 ({chosen.length})
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          disabled={busy}
                          onClick={() => ignoreAll(m.id)}
                        >
                          全部忽略
                        </button>
                      </div>
                    )}
                  </div>
                )}
                {timeLabel(m.at)}
              </div>
            );
          })}

          {sending && (
            <div className="ai-thinking">
              <span className="ai-dots" aria-hidden>
                <i />
                <i />
                <i />
              </span>
              <span className="ai-thinking-text">思考中…</span>
            </div>
          )}

          {needConfig && (
            <div className="ai-guide">
              <div className="ai-guide-head">
                <Settings size={15} />
                <span>还没有配置 AI</span>
              </div>
              <p className="ai-guide-text">
                去「设置 → AI 助手」填入服务商和 API Key，就可以开始用一句话录入档案了。你的敏感信息发送前会被替换成占位符，模型看不到真实内容。
              </p>
              <button
                type="button"
                className="btn btn-primary btn-sm ai-guide-btn"
                onClick={() => {
                  navigate({ page: "settings" });
                  closeAI();
                }}
              >
                <Settings size={14} />
                去设置配置 AI
              </button>
            </div>
          )}
        </div>

        <footer className="ai-foot">
          <div className="ai-composer">
            <textarea
              ref={taRef}
              className="ai-input"
              rows={1}
              value={input}
              placeholder="说一句话，例如：我这个月开始健身，体重 72 公斤"
              spellCheck={false}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            <button
              type="button"
              className="ai-send"
              onClick={() => void send()}
              disabled={sending || input.trim() === ""}
              aria-label="发送"
              title="发送（Enter），换行用 Shift+Enter"
            >
              {sending ? <Spinner size={16} /> : <Send size={16} />}
            </button>
          </div>
          <div className="ai-privacy">🔒 敏感字段发送前会替换成占位符，AI 看不到真实内容；写入前需要你确认</div>
        </footer>
      </aside>

      <ConfirmModal
        open={confirmClear}
        title="清空对话"
        message="会删除本地保存的全部对话记录（也包括 AI 已经理解过的上下文），档案里的内容不受影响。"
        confirmText="清空"
        danger
        busy={clearing}
        onConfirm={() => void doClear()}
        onCancel={() => setConfirmClear(false)}
      />
    </div>
  );
}
