import { useCallback, useEffect, useMemo, useState } from "react";
import { History as HistoryIcon, RotateCcw } from "lucide-react";
import "./HistoryPage.css";
import { Data, friendlyError } from "../lib/api";
import type { HistoryView } from "../lib/api";
import { useApp } from "../store";
import { categoryIcon } from "../lib/icons";
import { ConfirmModal, EmptyState, Spinner } from "../components/ui";
import { formatDateTime, timeAgo } from "../lib/format";

/* ---------------- helpers ---------------- */

function dayKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "unknown";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function dayLabel(key: string): string {
  const today = dayKey(new Date().toISOString());
  const yesterday = dayKey(new Date(Date.now() - 86400000).toISOString());
  if (key === today) return "今天";
  if (key === yesterday) return "昨天";
  if (key === "unknown") return "更早";
  return key;
}

function opLabel(h: HistoryView): string {
  if (h.op === "clear") return "清空";
  if (h.op === "revert") return "回滚";
  if (h.source === "ai") return "AI 写入";
  return "设置";
}

function opTone(h: HistoryView): "mint" | "coral" | "amber" | "violet" {
  if (h.op === "clear") return "coral";
  if (h.op === "revert") return "amber";
  if (h.source === "ai") return "violet";
  return "mint";
}

function sourceLabel(source: string): string {
  if (source === "ai") return "AI";
  if (source === "revert") return "回滚";
  return "手动";
}

function sourceClass(source: string): string {
  if (source === "ai") return "chip chip-violet";
  if (source === "revert") return "chip chip-amber";
  return "chip";
}

/* ---------------- page ---------------- */

export function HistoryPage() {
  const { refresh, toast, categoryById, navigate } = useApp();
  const [list, setList] = useState<HistoryView[] | null>(null);
  const [pending, setPending] = useState<HistoryView | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const rows = await Data.history();
      setList(Array.isArray(rows) ? rows : []);
    } catch (e) {
      setList([]);
      toast(friendlyError(e), "error");
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const groups = useMemo(() => {
    if (!list) return [];
    const out: { key: string; label: string; rows: HistoryView[] }[] = [];
    for (const h of list) {
      const key = dayKey(h.at);
      const last = out[out.length - 1];
      if (last && last.key === key) last.rows.push(h);
      else out.push({ key, label: dayLabel(key), rows: [h] });
    }
    return out;
  }, [list]);

  const doRevert = async () => {
    if (!pending || busy) return;
    const target = pending;
    setBusy(true);
    try {
      await Data.revertHistory(target.id);
      await load();
      await refresh();
      toast(`已回滚「${target.label}」`, "success");
      setPending(null);
    } catch (e) {
      toast(friendlyError(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="hist-page">
      <header className="hist-head anim-fade-up">
        <div className="hist-head-text">
          <h1 className="hist-title emboss">修改历史</h1>
          <p className="hist-sub faint">
            每一次写入都会留一条记录：谁改的、改成了什么。点「回滚」可以把它变回去。
          </p>
        </div>
        <div className="hist-count">
          <span className="chip">{list ? `${list.length} 条记录` : "读取中"}</span>
        </div>
      </header>

      {list === null ? (
        <div className="hist-loading">
          <Spinner size={18} /> 正在读取历史…
        </div>
      ) : list.length === 0 ? (
        <div className="panel hist-empty anim-fade-up">
          <EmptyState
            icon={<HistoryIcon size={22} />}
            title="还没有任何修改记录"
            text="等你填了第一个字段，或者让 AI 帮你录一条信息，这里就会出现时间线。"
          />
        </div>
      ) : (
        <div className="hist-groups">
          {groups.map((g, gi) => (
            <section
              key={g.key + gi}
              className="hist-group anim-fade-up"
              style={{ animationDelay: `${Math.min(gi, 6) * 60}ms` }}
            >
              <div className="hist-day">
                <span className="hist-day-label">{g.label}</span>
                <span className="hist-day-count faint">{g.rows.length} 条</span>
              </div>

              <ul className="hist-list">
                {g.rows.map((h, i) => {
                  const catId = h.field.split(".")[0] ?? "";
                  const cat = categoryById[catId];
                  const Icon = categoryIcon(cat?.icon);
                  return (
                    <li
                      key={h.id}
                      className="hist-row panel"
                      style={{ animationDelay: `${Math.min(i, 8) * 34}ms` }}
                    >
                      <button
                        className="hist-row-main"
                        onClick={() => cat && navigate({ page: "category", id: cat.id })}
                        title={cat ? `打开「${cat.name}」` : h.field}
                      >
                        <span className="hist-icon">
                          <Icon size={15} />
                        </span>
                        <span className="hist-label truncate">{h.label}</span>
                        <span className={"chip chip-" + opTone(h)}>{opLabel(h)}</span>
                        <span className={sourceClass(h.source)}>{sourceLabel(h.source)}</span>
                        <span className="hist-time faint" title={formatDateTime(h.at)}>
                          {timeAgo(h.at)}
                        </span>
                      </button>

                      <div className="hist-diff mono">
                        <span className="hist-old" title={h.old || "（空）"}>
                          {h.old || "（空）"}
                        </span>
                        <span className="hist-arrow faint">→</span>
                        <span className="hist-new" title={h.new || "（空）"}>
                          {h.new || "（空）"}
                        </span>
                      </div>

                      {h.op !== "revert" && (
                        <button className="hist-revert btn btn-sm" onClick={() => setPending(h)}>
                          <RotateCcw size={14} />
                          回滚
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}

      <ConfirmModal
        open={!!pending}
        title="回滚这次修改"
        busy={busy}
        confirmText="确认回滚"
        message={
          <div className="hist-confirm">
            <div>
              把「<strong>{pending?.label}</strong>」恢复成这次修改之前的样子？
            </div>
            <div className="hist-confirm-diff mono">
              <span>{pending?.new || "（空）"}</span>
              <span className="faint"> → </span>
              <span>{pending?.old || "（空）"}</span>
            </div>
            <div className="faint hist-confirm-sub">回滚本身也会记进历史，所以之后还能再改回来。</div>
          </div>
        }
        onConfirm={() => void doRevert()}
        onCancel={() => setPending(null)}
      />
    </div>
  );
}
