import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  BellRing,
  CalendarClock,
  ChevronRight,
  Eye,
  History as HistoryIcon,
  PiggyBank,
  Ruler,
  Sparkles,
  Wallet,
} from "lucide-react";
import "./Dashboard.css";
import { Data } from "../lib/api";
import type { FieldView, HistoryView } from "../lib/api";
import { useApp } from "../store";
import { categoryIcon } from "../lib/icons";
import { bmiBand, bmiOf, daysUntil, formatCNY, formatNumber, timeAgo } from "../lib/format";

/* ---------------- helpers ---------------- */

function isNumType(t: string): boolean {
  return t === "number" || t === "integer";
}

function isSensitive(f: FieldView): boolean {
  return f.sensitivity === "sensitive" || f.sensitivity === "highly_sensitive";
}

/** Read a numeric value, honouring sensitivity (null when not revealed). */
function numValue(f: FieldView | undefined, revealed: Record<string, unknown>): number | null {
  if (!f || !f.filled) return null;
  const raw = isSensitive(f) ? revealed[f.id] : f.value;
  if (raw === null || raw === undefined) return null;
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(n) ? n : null;
}

function textValue(f: FieldView | undefined): string {
  if (!f || !f.filled) return "";
  if (typeof f.value === "string") return f.value.trim();
  return "";
}

function dueTone(days: number): string {
  if (days < 0) return "past";
  if (days <= 7) return "hot";
  if (days <= 30) return "warm";
  return "calm";
}

function dueText(days: number): string {
  if (days < 0) return `已过期 ${Math.abs(days)} 天`;
  if (days === 0) return "就是今天";
  return `${days} 天后`;
}

function SourceChip({ source }: { source: string }) {
  if (source === "ai") return <span className="chip chip-violet">AI</span>;
  if (source === "revert") return <span className="chip chip-amber">回滚</span>;
  return <span className="chip">手动</span>;
}

/* ---------------- page ---------------- */

export function Dashboard() {
  const { fields, byId, schema, navigate, revealed, revealMany, openAI, ready } = useApp();

  const hour = new Date().getHours();
  const greet = hour < 12 ? "早上好" : hour < 18 ? "下午好" : "晚上好";

  const realName = textValue(byId["basic.name"]);
  const nickname = textValue(byId["basic.nickname"]);
  const shownName = realName || nickname;
  const avatarChar = Array.from(shownName)[0] ?? "海";

  const now = new Date();
  const weekdays = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
  const dayName = weekdays[now.getDay()] ?? "";
  const dateLine = `${now.getFullYear()} 年 ${now.getMonth() + 1} 月 ${now.getDate()} 日 · ${dayName}`;

  const filledCount = useMemo(() => fields.filter((f) => f.filled).length, [fields]);
  const totalCount = fields.length;
  const anyFilled = filledCount > 0;
  const completeness = totalCount > 0 ? filledCount / totalCount : 0;

  /* ---- health ---- */
  const heightCm = numValue(byId["health.height_cm"], revealed);
  const weightKg = numValue(byId["health.weight_kg"], revealed);
  const storedBmi = numValue(byId["health.bmi"], revealed);
  const bmi = storedBmi ?? (heightCm && weightKg ? bmiOf(heightCm, weightKg) : null);
  const band = bmi !== null ? bmiBand(bmi) : null;

  /* ---- net worth ---- */
  const assetNums = useMemo(
    () => fields.filter((f) => f.category === "assets" && isNumType(f.type) && f.filled),
    [fields],
  );
  const liabilityNums = useMemo(
    () => fields.filter((f) => f.category === "liabilities_expenses" && isNumType(f.type) && f.filled),
    [fields],
  );

  const netSources = [...assetNums, ...liabilityNums];
  const netLocked = netSources.some((f) => isSensitive(f) && !(f.id in revealed));
  const netHasData = netSources.length > 0;
  let netValue = 0;
  if (netHasData && !netLocked) {
    for (const f of assetNums) netValue += numValue(f, revealed) ?? 0;
    for (const f of liabilityNums) netValue -= numValue(f, revealed) ?? 0;
  }

  /* ---- monthly balance ---- */
  const monthlyIncomeField = byId["income_cashflow.monthly_income"];
  const salaryField = byId["income_cashflow.salary_income"];
  const incomeFallback = useMemo(
    () =>
      fields.filter(
        (f) =>
          f.category === "income_cashflow" &&
          isNumType(f.type) &&
          f.filled &&
          ![
            "income_cashflow.annual_income",
            "income_cashflow.savings_rate",
            "income_cashflow.budget",
            "income_cashflow.cash_flow",
          ].includes(f.id),
      ),
    [fields],
  );
  const primaryIncome = monthlyIncomeField?.filled ? monthlyIncomeField : salaryField?.filled ? salaryField : undefined;
  const expenseFields = useMemo(
    () =>
      fields.filter(
        (f) =>
          f.category === "liabilities_expenses" &&
          isNumType(f.type) &&
          f.filled &&
          (f.id.endsWith("_expense") || f.id.endsWith(".tax") || f.id.endsWith(".monthly_repayment")),
      ),
    [fields],
  );

  const balanceSources = [...(primaryIncome ? [primaryIncome] : incomeFallback), ...expenseFields];
  const balanceHasData = balanceSources.length > 0;
  const balanceLocked = balanceSources.some((f) => isSensitive(f) && !(f.id in revealed));
  let balanceValue = 0;
  if (balanceHasData && !balanceLocked) {
    if (primaryIncome) {
      balanceValue += numValue(primaryIncome, revealed) ?? 0;
    } else {
      for (const f of incomeFallback) balanceValue += numValue(f, revealed) ?? 0;
    }
    for (const f of expenseFields) balanceValue -= numValue(f, revealed) ?? 0;
  }

  /* ---- due reminders ---- */
  const dueSensitiveIds = ["housing.lease_end", "assets.electronics", "digital_assets.device_list"].filter(
    (id) => byId[id]?.filled && !(id in revealed),
  );

  const dues = useMemo(() => {
    type Due = { name: string; date: string; days: number; category: string };
    const out: Due[] = [];

    const reminderArr = byId["reminders.items"]?.value;
    if (Array.isArray(reminderArr)) {
      for (const it of reminderArr) {
        if (!it || typeof it !== "object") continue;
        const o = it as Record<string, unknown>;
        const d = typeof o.date === "string" ? o.date : "";
        const days = daysUntil(d);
        if (days === null) continue;
        out.push({ name: String(o.name || "到期事项"), date: d, days, category: "reminders" });
      }
    }

    const lease = revealed["housing.lease_end"];
    if (typeof lease === "string") {
      const days = daysUntil(lease);
      if (days !== null) out.push({ name: "租约到期", date: lease, days, category: "housing" });
    }

    const deviceSources: [string, string][] = [
      ["assets.electronics", "assets"],
      ["digital_assets.device_list", "digital_assets"],
    ];
    for (const [fid, cat] of deviceSources) {
      const arr = revealed[fid];
      if (!Array.isArray(arr)) continue;
      for (const it of arr) {
        if (!it || typeof it !== "object") continue;
        const o = it as Record<string, unknown>;
        const until = typeof o.warranty_until === "string" ? o.warranty_until : "";
        const days = daysUntil(until);
        if (days === null) continue;
        const label = String(o.brand_model || o.name || o.device_type || "设备");
        out.push({ name: `${label} 保修到期`, date: until, days, category: cat });
      }
    }

    // Long-expired entries are noise: keep the past year plus everything ahead.
    return out
      .filter((d) => d.days >= -365)
      .sort((a, b) => a.days - b.days || a.name.localeCompare(b.name, "zh"));
  }, [byId, revealed]);

  const visibleDues = dues.slice(0, 4);

  /* ---- recent history ---- */
  const [hist, setHist] = useState<HistoryView[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    Data.history()
      .then((list) => {
        if (!cancelled) setHist(Array.isArray(list) ? list.slice(0, 5) : []);
      })
      .catch(() => {
        if (!cancelled) setHist([]);
      });
    return () => {
      cancelled = true;
    };
  }, [ready, fields]);

  /* ---- reveal helpers ---- */
  const revealNet = () => {
    const ids = netSources.filter((f) => isSensitive(f) && !(f.id in revealed)).map((f) => f.id);
    if (ids.length) void revealMany(ids);
  };
  const revealBalance = () => {
    const ids = balanceSources.filter((f) => isSensitive(f) && !(f.id in revealed)).map((f) => f.id);
    if (ids.length) void revealMany(ids);
  };

  return (
    <div className="dash-page">
      {/* ---------- greeting ---------- */}
      <section className="dash-greet panel anim-fade-up">
        <div className="dash-greet-main">
          <div className="dash-avatar emboss">{avatarChar}</div>
          <div className="dash-greet-text">
            <h1 className="dash-hi">
              {shownName ? `${greet}，${shownName}` : "你好"}
              {nickname && realName && nickname !== realName ? <span className="dash-nick">（{nickname}）</span> : null}
            </h1>
            <div className="dash-date">
              <CalendarClock size={14} />
              <span>{dateLine}</span>
            </div>
          </div>
        </div>
        <div className="dash-ring-wrap">
          <Ring pct={completeness} />
          <div className="dash-ring-text">
            <div className="dash-ring-label">档案完整度</div>
            <div className="dash-ring-sub faint">
              已填 {filledCount} / {totalCount} 项
            </div>
          </div>
        </div>
      </section>

      {/* ---------- empty archive welcome ---------- */}
      {!anyFilled && (
        <section className="dash-welcome anim-fade-up" style={{ animationDelay: "60ms" }}>
          <div className="dash-welcome-icon">
            <Sparkles size={20} />
          </div>
          <div className="grow">
            <div className="dash-welcome-title">从一句话开始</div>
            <div className="dash-welcome-text">
              档案还是空的。对着 AI 说一句「我住在杭州，月租 3200，养了一只叫豆豆的猫」，它会把对应的字段填好，写入前还会让你确认。
            </div>
          </div>
          <button className="btn btn-primary" onClick={openAI}>
            <Sparkles size={16} />
            打开 AI 录入
          </button>
        </section>
      )}

      {/* ---------- stats ---------- */}
      <div className="dash-stats">
        <StatCard
          icon={<Ruler size={16} />}
          title="身高体重"
          delay={100}
          onClick={() => navigate({ page: "category", id: "health" })}
        >
          {heightCm || weightKg || bmi !== null ? (
            <>
              <div className="stat-line">
                {heightCm ? (
                  <span className="stat-num">
                    {formatNumber(heightCm, 1)}
                    <span className="stat-unit">cm</span>
                  </span>
                ) : null}
                {weightKg ? (
                  <span className="stat-num">
                    {formatNumber(weightKg, 1)}
                    <span className="stat-unit">kg</span>
                  </span>
                ) : null}
              </div>
              {bmi !== null && band && (
                <div className="stat-sub">
                  <span className="stat-bmi" style={{ color: band.color }}>
                    BMI {bmi.toFixed(1)}
                  </span>
                  <span className="chip" style={{ color: band.color, borderColor: band.color }}>
                    {band.label}
                  </span>
                </div>
              )}
            </>
          ) : (
            <div className="stat-empty faint">还没填写</div>
          )}
        </StatCard>

        <StatCard
          icon={<Wallet size={16} />}
          title="净资产"
          delay={150}
          onClick={() => navigate({ page: "category", id: "assets" })}
          action={
            netHasData && netLocked ? (
              <button className="stat-eye" title="解密后查看" onClick={revealNet}>
                <Eye size={14} />
              </button>
            ) : null
          }
        >
          {!netHasData ? (
            <div className="stat-empty faint">还没填写</div>
          ) : netLocked ? (
            <div className="stat-mask mono">¥ ••••</div>
          ) : (
            <>
              <div className={"stat-big " + (netValue < 0 ? "neg" : "")}>{formatCNY(netValue, true)}</div>
              <div className="stat-sub faint">
                资产 {assetNums.length} 项 · 负债 {liabilityNums.length} 项
              </div>
            </>
          )}
        </StatCard>

        <StatCard
          icon={<PiggyBank size={16} />}
          title="月结余"
          delay={200}
          onClick={() => navigate({ page: "category", id: "income_cashflow" })}
          action={
            balanceHasData && balanceLocked ? (
              <button className="stat-eye" title="解密后查看" onClick={revealBalance}>
                <Eye size={14} />
              </button>
            ) : null
          }
        >
          {!balanceHasData ? (
            <div className="stat-empty faint">还没填写</div>
          ) : balanceLocked ? (
            <div className="stat-mask mono">¥ ••••</div>
          ) : (
            <>
              <div className={"stat-big " + (balanceValue < 0 ? "neg" : "")}>{formatCNY(balanceValue)}</div>
              <div className="stat-sub faint">
                收入 {primaryIncome ? 1 : incomeFallback.length} 项 · 支出 {expenseFields.length} 项
              </div>
            </>
          )}
        </StatCard>
      </div>

      {/* ---------- reminders + recent changes ---------- */}
      <div className="dash-two">
        <section className="dash-card panel anim-fade-up" style={{ animationDelay: "240ms" }}>
          <header className="dash-card-head">
            <div className="dash-card-title">
              <BellRing size={16} />
              到期提醒
            </div>
            {dueSensitiveIds.length > 0 && (
              <button
                className="dash-mini-btn"
                title="一并读取租约与设备保修日期（需临时解密）"
                onClick={() => void revealMany(dueSensitiveIds)}
              >
                <Eye size={13} />
                更多
              </button>
            )}
          </header>

          {visibleDues.length === 0 ? (
            <div className="dash-empty">
              <div className="faint">还没有登记到期事项</div>
              <button className="btn btn-sm" onClick={() => navigate({ page: "category", id: "reminders" })}>
                去添加
                <ArrowUpRight size={14} />
              </button>
            </div>
          ) : (
            <ul className="due-list">
              {visibleDues.map((d, i) => (
                <li key={`${d.name}-${d.date}-${i}`}>
                  <button
                    className="due-row"
                    onClick={() => navigate({ page: "category", id: d.category })}
                    title={`${d.name} · ${d.date}`}
                  >
                    <span className={"due-dot " + dueTone(d.days)} />
                    <span className="grow truncate">{d.name}</span>
                    <span className="due-date mono faint">{d.date}</span>
                    <span className={"due-days " + dueTone(d.days)}>{dueText(d.days)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="dash-card panel anim-fade-up" style={{ animationDelay: "280ms" }}>
          <header className="dash-card-head">
            <div className="dash-card-title">
              <HistoryIcon size={16} />
              最近修改
            </div>
            <button className="dash-mini-btn" onClick={() => navigate({ page: "history" })}>
              全部
              <ChevronRight size={13} />
            </button>
          </header>

          {hist === null ? (
            <div className="dash-empty faint">正在读取…</div>
          ) : hist.length === 0 ? (
            <div className="dash-empty faint">还没有修改记录</div>
          ) : (
            <ul className="recent-list">
              {hist.map((h) => (
                <li key={h.id}>
                  <button
                    className="recent-row"
                    onClick={() => navigate({ page: "category", id: h.field.split(".")[0] ?? "" })}
                    title={`${h.label} · ${h.at}`}
                  >
                    <span className="recent-label truncate">{h.label}</span>
                    <span className="grow" />
                    <SourceChip source={h.source} />
                    <span className="recent-time faint">{timeAgo(h.at)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* ---------- quick entries ---------- */}
      <section className="dash-quick">
        <div className="dash-quick-title">快捷入口</div>
        <div className="quick-grid">
          {schema.map((c, i) => {
            const Icon = categoryIcon(c.icon);
            const catFields = fields.filter((f) => f.category === c.id);
            const done = catFields.filter((f) => f.filled).length;
            const total = catFields.length || c.fields.length;
            const pct = total > 0 ? done / total : 0;
            return (
              <button
                key={c.id}
                className="quick-card anim-fade-up"
                style={{ animationDelay: `${300 + Math.min(i, 14) * 32}ms` }}
                onClick={() => navigate({ page: "category", id: c.id })}
              >
                <span className="quick-icon">
                  <Icon size={17} />
                </span>
                <span className="quick-name truncate">{c.name}</span>
                <span className="quick-bar">
                  <span className="quick-bar-fill" style={{ width: `${Math.round(pct * 100)}%` }} />
                </span>
                <span className="quick-count faint">
                  {done}/{total}
                </span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}

/* ---------------- pieces ---------------- */

function StatCard({
  icon,
  title,
  children,
  onClick,
  action,
  delay = 0,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
  onClick: () => void;
  action?: ReactNode;
  delay?: number;
}) {
  return (
    <div className="stat-card-wrap anim-fade-up" style={{ animationDelay: `${delay}ms` }}>
      <button className="stat-card panel" onClick={onClick}>
        <div className="stat-head">
          <span className="stat-title">
            {icon}
            {title}
          </span>
          <ArrowUpRight size={15} className="stat-go" />
        </div>
        <div className="stat-body">{children}</div>
      </button>
      {action && <div className="stat-action">{action}</div>}
    </div>
  );
}

function Ring({ pct, size = 84 }: { pct: number; size?: number }) {
  const stroke = 8;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const [drawn, setDrawn] = useState(0);

  useEffect(() => {
    const t = window.setTimeout(() => setDrawn(pct), 160);
    return () => window.clearTimeout(t);
  }, [pct]);

  const clamped = Math.max(0, Math.min(1, drawn));

  return (
    <svg className="ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
      <circle className="ring-track" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} fill="none" />
      <circle
        className="ring-fill"
        cx={size / 2}
        cy={size / 2}
        r={r}
        strokeWidth={stroke}
        fill="none"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - clamped)}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text className="ring-num" x="50%" y="53%" textAnchor="middle">
        {Math.round(pct * 100)}%
      </text>
    </svg>
  );
}
