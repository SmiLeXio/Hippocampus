import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import {
  ArrowRight,
  Camera,
  Car,
  CircleDollarSign,
  Coins,
  Eye,
  EyeOff,
  Gem,
  HardDrive,
  Headphones,
  KeyRound,
  Laptop,
  Package,
  Pencil,
  Smartphone,
  Sparkles,
  Tablet,
  TrendingUp,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import "./wallet.css";
import { useApp } from "../store";
import { FieldEditor } from "../components/FieldEditor";
import { useCountUp } from "../modules/useCountUp";
import { formatCNY, timeAgo } from "../lib/format";
import type { FieldView } from "../lib/api";

type CardArt = "cash" | "metal" | "market" | "coin" | "key" | "carkey" | "receipt" | "item";

interface AssetCardConf {
  id: string;
  art: CardArt;
  name: string;
  desc: string;
  icon?: LucideIcon;
  spark?: boolean;
}

const ASSET_CARDS: AssetCardConf[] = [
  { id: "assets.cash", art: "cash", name: "现金", desc: "手头现金、零钱与备用金。点编辑可更新金额。" },
  { id: "assets.bank_deposit", art: "metal", name: "储蓄卡", desc: "工资卡 / 储蓄卡里的存款余额。" },
  { id: "assets.wealth_management", art: "market", name: "理财", desc: "银行理财、定期与稳健型产品。" },
  { id: "assets.stocks", art: "market", name: "股票", desc: "证券账户里的持仓市值（走势图仅为装饰）。", spark: true },
  { id: "assets.funds", art: "market", name: "基金", desc: "公募 / 私募基金持仓市值。" },
  { id: "assets.crypto", art: "coin", name: "加密货币", desc: "交易所与冷钱包里的数字资产估值。" },
  { id: "assets.property", art: "key", name: "房产", desc: "房产名称、地址与估值。" },
  { id: "assets.vehicle", art: "carkey", name: "车辆", desc: "车辆名称、车牌与估值。" },
  { id: "assets.receivables", art: "receipt", name: "应收款", desc: "别人欠你的钱、待回款的项目尾款。" },
  { id: "assets.deposits", art: "receipt", name: "押金", desc: "房租押金、设备押金等待退款项。" },
  { id: "assets.electronics", art: "item", name: "电子设备", desc: "手机 / 电脑 / 相机等多件设备的清单。", icon: Package },
  { id: "assets.phone", art: "item", name: "手机", desc: "主力手机的品牌型号、购买价与当前估值。", icon: Smartphone },
  { id: "assets.laptop", art: "item", name: "电脑", desc: "笔记本电脑的品牌型号与估值。", icon: Laptop },
  { id: "assets.tablet", art: "item", name: "平板", desc: "平板电脑的品牌型号与估值。", icon: Tablet },
  { id: "assets.camera", art: "item", name: "相机", desc: "相机与镜头的品牌型号与估值。", icon: Camera },
  { id: "assets.headphones", art: "item", name: "耳机", desc: "耳机设备的品牌型号与估值。", icon: Headphones },
  { id: "assets.hard_drive", art: "item", name: "硬盘", desc: "移动硬盘 / NAS 等存储设备的估值。", icon: HardDrive },
  { id: "assets.valuables", art: "item", name: "贵重物品", desc: "首饰、名表等贵重物品的估值。", icon: Gem },
  { id: "assets.collections", art: "item", name: "收藏", desc: "藏品与收藏品，可逐件记录估值。", icon: Gem },
  { id: "assets.current_value", art: "item", name: "当前估值", desc: "整体资产的当前估值（补充口径）。", icon: CircleDollarSign },
];

const DEBT_IDS = [
  "liabilities_expenses.mortgage",
  "liabilities_expenses.car_loan",
  "liabilities_expenses.credit_card_debt",
  "liabilities_expenses.consumer_loan",
  "liabilities_expenses.borrowings",
];

const EXPENSE_IDS = [
  "liabilities_expenses.monthly_repayment",
  "liabilities_expenses.rent_expense",
  "liabilities_expenses.food_expense",
  "liabilities_expenses.transport_expense",
  "liabilities_expenses.communication_expense",
  "liabilities_expenses.utilities_expense",
  "liabilities_expenses.medical_expense",
  "liabilities_expenses.education_expense",
  "liabilities_expenses.entertainment_expense",
  "liabilities_expenses.insurance_expense",
  "liabilities_expenses.gift_expense",
  "liabilities_expenses.tax",
];

const INCOME_MAIN = "income_cashflow.monthly_income";
const INCOME_PARTS = [
  "income_cashflow.salary_income",
  "income_cashflow.bonus",
  "income_cashflow.part_time_income",
  "income_cashflow.investment_income",
  "income_cashflow.rental_income",
  "income_cashflow.other_income",
];

const AMOUNT_KEYS = ["value", "current_value", "amount", "total", "估值"];

function isSensitiveTier(tier: string): boolean {
  return tier === "sensitive" || tier === "highly_sensitive";
}

function has(obj: Record<string, unknown>, id: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, id);
}

function numOf(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

/** Best-effort amount out of a raw field value (scalar / object / array of items). */
function extractAmount(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const direct = numOf(raw);
  if (direct !== null) return direct;
  if (Array.isArray(raw)) {
    let sum = 0;
    let hit = false;
    for (const item of raw) {
      const n = extractAmount(item);
      if (n !== null) {
        sum += n;
        hit = true;
      }
    }
    return hit ? sum : null;
  }
  if (typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    for (const k of AMOUNT_KEYS) {
      const n = numOf(o[k]);
      if (n !== null) return n;
    }
  }
  return null;
}

/** Deterministic decorative sparkline for market cards. */
function sparkPoints(seed: string, w = 100, h = 32): string {
  let s = 7;
  for (let i = 0; i < seed.length; i++) s = (s * 31 + seed.charCodeAt(i)) % 9973;
  const pts: string[] = [];
  let v = 0.5;
  for (let i = 0; i < 12; i++) {
    s = (s * 1103515245 + 12345) % 2147483647;
    const r = (s % 1000) / 1000;
    v = Math.min(0.92, Math.max(0.08, v + (r - 0.45) * 0.42));
    pts.push(`${((i / 11) * w).toFixed(1)},${(h - v * h).toFixed(1)}`);
  }
  return pts.join(" ");
}

interface Amount {
  /** false = 还没揭示，需要显示遮罩 */
  known: boolean;
  value: number | null;
  text: string;
}

export function WalletPage() {
  const { byId, revealed, revealMany, hideAll, navigate, openAI } = useApp();
  const [editId, setEditId] = useState<string | null>(null);
  const [flipped, setFlipped] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const assetIds = useMemo(
    () => ASSET_CARDS.map((c) => c.id).filter((id) => byId[id]?.filled === true),
    [byId],
  );
  const filledCards = assetIds.length;

  /** Sensitive ids we need decrypted to show amounts (assets + debts + cashflow). */
  const revealIds = useMemo(() => {
    const ids: string[] = [];
    const push = (id: string) => {
      const fv = byId[id];
      if (fv?.filled && isSensitiveTier(fv.sensitivity)) ids.push(id);
    };
    ASSET_CARDS.forEach((c) => push(c.id));
    DEBT_IDS.forEach(push);
    EXPENSE_IDS.forEach(push);
    push(INCOME_MAIN);
    INCOME_PARTS.forEach(push);
    return ids;
  }, [byId]);

  const anyRevealed = revealIds.some((id) => has(revealed, id));
  const allRevealed = revealIds.length > 0 && revealIds.every((id) => has(revealed, id));

  const doReveal = async () => {
    if (revealIds.length === 0 || busy) return;
    setBusy(true);
    try {
      await revealMany(revealIds);
    } finally {
      setBusy(false);
    }
  };

  /** Amount of one card: sensitive fields stay masked until the user reveals them. */
  const amountOf = (id: string): Amount => {
    const fv = byId[id];
    if (!fv || !fv.filled) return { known: true, value: null, text: "待补充" };
    const sensitive = isSensitiveTier(fv.sensitivity);
    if (sensitive && !has(revealed, id)) return { known: false, value: null, text: "¥ ••••" };
    const raw = sensitive ? revealed[id] : fv.value;
    const n = extractAmount(raw);
    if (n !== null) return { known: true, value: n, text: formatCNY(n, true) };
    return { known: true, value: null, text: "已记录" };
  };

  const amounts = useMemo(() => {
    const map = new Map<string, Amount>();
    for (const id of assetIds) {
      const fv = byId[id];
      if (!fv) continue;
      const sensitive = isSensitiveTier(fv.sensitivity);
      if (sensitive && !has(revealed, id)) {
        map.set(id, { known: false, value: null, text: "¥ ••••" });
        continue;
      }
      const n = extractAmount(sensitive ? revealed[id] : fv.value);
      map.set(id, n !== null ? { known: true, value: n, text: formatCNY(n, true) } : { known: true, value: null, text: "已记录" });
    }
    return map;
  }, [assetIds, byId, revealed]);

  const totalKnown = assetIds.every((id) => amounts.get(id)?.known !== false);
  const totalValue = assetIds.reduce((sum, id) => sum + (amounts.get(id)?.value ?? 0), 0);
  const animTotal = useCountUp(totalKnown ? totalValue : 0, 900, totalKnown);

  const sumIds = (ids: string[]): { sum: number; filled: number; missing: number } => {
    let sum = 0;
    let filledCount = 0;
    let missing = 0;
    for (const id of ids) {
      const fv = byId[id];
      if (!fv?.filled) continue;
      filledCount++;
      const sensitive = isSensitiveTier(fv.sensitivity);
      if (sensitive && !has(revealed, id)) {
        missing++;
        continue;
      }
      const n = numOf(sensitive ? revealed[id] : fv.value);
      if (n !== null) sum += n;
    }
    return { sum, filled: filledCount, missing };
  };

  const debt = sumIds(DEBT_IDS);
  const expense = sumIds(EXPENSE_IDS);
  const incomeMain = sumIds([INCOME_MAIN]);
  const income = incomeMain.filled > 0 ? incomeMain : sumIds(INCOME_PARTS);
  const incomeReady = income.filled > 0 && income.missing === 0;
  const expenseReady = expense.filled > 0 && expense.missing === 0;
  const balance = incomeReady && expenseReady ? income.sum - expense.sum : null;

  const money = (r: { sum: number; filled: number; missing: number }): string => {
    if (r.filled === 0) return "未填写";
    if (r.missing > 0) return "¥ ••••";
    return formatCNY(r.sum, true);
  };

  const fanCards = ASSET_CARDS.filter((c) => byId[c.id]?.filled).slice(0, 7);

  return (
    <div className="wallet-page">
      <header className="wl-head">
        <div className="wl-head-text">
          <h1 className="wl-title">我的钱包</h1>
          <p className="wl-sub">把资产放进一只皮革钱包里，卡片一张张抽出来看</p>
        </div>
        <div className="wl-head-actions">
          <button
            className="btn btn-md wl-eye"
            onClick={() => (anyRevealed ? hideAll() : void doReveal())}
            disabled={revealIds.length === 0 || busy}
            title={anyRevealed ? "立即隐藏所有金额" : "解密并显示金额（25 秒后自动隐藏）"}
          >
            {anyRevealed ? <EyeOff size={15} /> : <Eye size={15} />}
            {anyRevealed ? "隐藏金额" : "显示金额"}
          </button>
          {anyRevealed && (
            <button className="btn btn-ghost btn-md" onClick={() => hideAll()} title="隐藏所有已显示的金额">
              隐藏
            </button>
          )}
        </div>
      </header>

      {/* ---------- total + wallet ---------- */}
      <section className="wl-hero">
        <div className="wl-total leather stitch">
          <div className="wl-total-tag">总资产</div>
          <div className="wl-total-value tabular">
            {filledCards === 0 ? "¥0" : totalKnown ? formatCNY(animTotal, true) : "¥ ••••"}
          </div>
          <div className="wl-total-meta">
            <span>{filledCards} 项已录入</span>
            <span className="wl-total-dot" role="presentation" />
            <span>{ASSET_CARDS.length - filledCards} 项待补充</span>
          </div>
          <div className="wl-total-note">
            {totalKnown
              ? "含房产 / 车产估值与设备清单里的估值项"
              : allRevealed
                ? "还有部分金额未揭示，点击「显示金额」"
                : "金额已加密，点击「显示金额」查看"}
          </div>
          <div className="wl-brass" role="presentation">
            <span className="wl-brass-screw" />
          </div>
        </div>

        <div className={"wl-wallet" + (filledCards === 0 ? " is-empty" : "")}>
          <div className="wl-wallet-back leather stitch" role="presentation" />

          <div className="wl-fan">
            {fanCards.length === 0 ? (
              <div className="wl-fan-ghost" role="presentation" />
            ) : (
              fanCards.map((c, i) => {
                const mid = (fanCards.length - 1) / 2;
                const off = i - mid;
                const conf = {
                  "--dx": off * 34,
                  "--dy": Math.abs(off) * 7,
                  "--rot": off * 4.2,
                  "--i": i,
                } as CSSProperties;
                return (
                  <div
                    key={c.id}
                    className="wl-fan-card"
                    data-art={c.art}
                    style={conf}
                    onClick={() => setFlipped(c.id)}
                    title={c.name}
                  >
                    <span className="wl-fan-card-chip" role="presentation" />
                    <span className="wl-fan-card-name">{c.name}</span>
                  </div>
                );
              })
            )}
          </div>

          <div className="wl-wallet-front leather stitch">
            <div className="wl-wallet-emboss emboss">Hippocampus</div>
            <div className="wl-wallet-sub brass">PRIVATE ASSET WALLET</div>
            <div className="wl-wallet-slot" role="presentation" />
            <div className="wl-snap" role="presentation">
              <span className="wl-snap-inner" />
            </div>
          </div>

          {filledCards === 0 && (
            <div className="wl-empty">
              <Wallet size={22} />
              <div className="wl-empty-title">钱包还是空的</div>
              <div className="wl-empty-text">先填上现金、银行卡，或者让 AI 帮你把资产录进来。</div>
              <div className="wl-empty-actions">
                <button className="btn btn-primary btn-md" onClick={() => setEditId("assets.cash")}>
                  <Pencil size={14} />
                  填写现金
                </button>
                <button className="btn btn-md" onClick={openAI}>
                  <Sparkles size={14} />
                  让 AI 帮我录入
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* ---------- asset cards ---------- */}
      <section className="wl-cards-section">
        <header className="wl-cards-head">
          <h2 className="wl-cards-title">资产卡片</h2>
          <span className="wl-cards-hint">点击卡片翻到背面看说明 · 卡片右上角可编辑</span>
        </header>

        <div className="wl-grid">
          {ASSET_CARDS.map((c, i) => (
            <AssetCard
              key={c.id}
              conf={c}
              fv={byId[c.id]}
              amount={amounts.get(c.id) ?? amountOf(c.id)}
              index={i}
              flipped={flipped === c.id}
              onFlip={() => setFlipped(flipped === c.id ? null : c.id)}
              onEdit={() => setEditId(c.id)}
            />
          ))}
        </div>
      </section>

      {/* ---------- debts & cashflow ---------- */}
      <section className="wl-finance">
        <header className="wl-cards-head">
          <h2 className="wl-cards-title">负债与收支速览</h2>
          <span className="wl-cards-hint">同样是敏感字段，显示前需揭示金额</span>
        </header>

        <div className="wl-fin-grid">
          <FinanceCard
            label="负债合计"
            value={money(debt)}
            sub={`${debt.filled} 项负债科目`}
            tone="coral"
            onGo={() => navigate({ page: "category", id: "liabilities_expenses" })}
            goText="去负债模块"
          />
          <FinanceCard
            label="月收入"
            value={money(income)}
            sub={incomeMain.filled > 0 ? "取「月收入」字段" : "按各收入项合计"}
            tone="mint"
            onGo={() => navigate({ page: "category", id: "income_cashflow" })}
            goText="去收入模块"
          />
          <FinanceCard
            label="月支出"
            value={money(expense)}
            sub={`${expense.filled} 项支出科目`}
            tone="amber"
            onGo={() => navigate({ page: "category", id: "liabilities_expenses" })}
            goText="去负债模块"
          />
          <FinanceCard
            label="月结余"
            value={
              balance === null
                ? income.filled === 0 || expense.filled === 0
                  ? "未填写"
                  : "¥ ••••"
                : formatCNY(balance, true)
            }
            sub={balance === null ? "收入与支出都揭示后才计算" : balance >= 0 ? "本月预计可存下" : "本月预计赤字"}
            tone={balance !== null && balance < 0 ? "coral" : "blue"}
            onGo={() => navigate({ page: "category", id: "income_cashflow" })}
            goText="去收入模块"
          />
        </div>
      </section>

      <FieldEditor fieldId={editId} open={editId !== null} onClose={() => setEditId(null)} />
    </div>
  );
}

/* ---------- one asset card with a 3D flip ---------- */
function AssetCard({
  conf,
  fv,
  amount,
  index,
  flipped,
  onFlip,
  onEdit,
}: {
  conf: AssetCardConf;
  fv: FieldView | undefined;
  amount: Amount;
  index: number;
  flipped: boolean;
  onFlip: () => void;
  onEdit: () => void;
}) {
  const filled = fv?.filled === true;
  const label = fv?.label ?? conf.name;
  const updated = fv?.updatedAt ? `最近更新 ${timeAgo(fv.updatedAt)}` : "尚未填写";

  if (!filled) {
    return (
      <article
        className="wl-card is-empty anim-fade-up"
        style={{ animationDelay: `${Math.min(index, 14) * 26}ms` }}
        onClick={onEdit}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter") onEdit();
        }}
      >
        <div className="wl-card-slot">
          <div className="wl-card-slot-icon">{conf.icon ? <conf.icon size={18} /> : <Pencil size={16} />}</div>
          <div className="wl-card-slot-title">{label}</div>
          <div className="wl-card-slot-text">待补充</div>
        </div>
      </article>
    );
  }

  return (
    <article
      className={"wl-card anim-fade-up" + (flipped ? " is-flipped" : "")}
      style={{ animationDelay: `${Math.min(index, 14) * 26}ms` }}
      onClick={onFlip}
    >
      <div className="wl-card-inner">
        <div className="wl-card-face wl-card-front" data-art={conf.art}>
          <div className="wl-art">{renderArt(conf)}</div>
          <div className="wl-front-foot">
            <span className="wl-front-name">{label}</span>
            <span className={"wl-amount" + (amount.known ? "" : " is-masked")}>
              {amount.known ? amount.text : "¥ ••••"}
            </span>
          </div>
          <button
            className="wl-card-edit"
            title={`编辑${label}`}
            onClick={(e) => {
              e.stopPropagation();
              onEdit();
            }}
          >
            <Pencil size={12} />
          </button>
        </div>

        <div className="wl-card-face wl-card-back" data-art={conf.art}>
          <div className="wl-back-head">
            <span className="wl-back-name">{label}</span>
            <span className="wl-back-badge">
              {amount.known && amount.value !== null ? formatCNY(amount.value, true) : amount.text}
            </span>
          </div>
          <p className="wl-back-desc">{conf.desc}</p>
          <div className="wl-back-meta">{updated}</div>
          <button
            className="btn btn-sm wl-back-btn"
            onClick={(e) => {
              e.stopPropagation();
              onEdit();
            }}
          >
            <Pencil size={12} />
            编辑
          </button>
        </div>
      </div>
    </article>
  );
}

/* ---------- decorative card art ---------- */
function renderArt(conf: AssetCardConf): ReactNode {
  const Icon = conf.icon;
  switch (conf.art) {
    case "cash":
      return (
        <div className="art-cash">
          <span className="art-note n1" />
          <span className="art-note n2" />
          <span className="art-note n3">
            <span className="art-band" />
            <span className="art-yen">¥</span>
          </span>
        </div>
      );
    case "metal":
      return (
        <div className="art-metal">
          <span className="art-chip" />
          <span className="art-cardno">•••• •••• •••• 4821</span>
          <span className="art-bank">储蓄卡</span>
          <span className="art-brand" />
        </div>
      );
    case "market":
      return (
        <div className="art-market">
          <span className="art-market-tag">
            <TrendingUp size={13} />
          </span>
          <svg className="art-spark" viewBox="0 0 100 32" preserveAspectRatio="none">
            <polyline points={sparkPoints(conf.id)} />
          </svg>
          {conf.spark && <span className="art-market-bars" role="presentation" />}
        </div>
      );
    case "coin":
      return (
        <div className="art-coin">
          <span className="art-coin-outer">
            <span className="art-coin-inner">₿</span>
          </span>
        </div>
      );
    case "key":
      return (
        <div className="art-key">
          <span className="art-key-head" />
          <span className="art-key-shaft">
            <span className="art-key-tooth" />
            <span className="art-key-tooth t2" />
          </span>
          <span className="art-key-tag">房产</span>
        </div>
      );
    case "carkey":
      return (
        <div className="art-carkey">
          <span className="art-carkey-head">
            <Car size={15} />
          </span>
          <span className="art-carkey-shaft" />
          <span className="art-carkey-tag">
            <KeyRound size={12} />
            车钥匙
          </span>
        </div>
      );
    case "receipt":
      return (
        <div className="art-receipt">
          <span className="art-receipt-line" />
          <span className="art-receipt-line w70" />
          <span className="art-receipt-line w45" />
          <span className="art-receipt-total" />
        </div>
      );
    default:
      return (
        <div className="art-item">
          <span className="art-item-icon">{Icon ? <Icon size={26} /> : <Coins size={26} />}</span>
          <span className="art-item-tag" role="presentation" />
        </div>
      );
  }
}

/* ---------- debt / cashflow card ---------- */
function FinanceCard({
  label,
  value,
  sub,
  tone,
  onGo,
  goText,
}: {
  label: string;
  value: string;
  sub: string;
  tone: "coral" | "mint" | "amber" | "blue";
  onGo: () => void;
  goText: string;
}) {
  const masked = value.startsWith("¥ ••••");
  return (
    <div className={"wl-fin wl-fin-" + tone}>
      <div className="wl-fin-label">{label}</div>
      <div className={"wl-fin-value tabular" + (masked ? " is-masked" : "")}>{value}</div>
      <div className="wl-fin-foot">
        <span className="wl-fin-sub">{sub}</span>
        <button className="wl-fin-go" onClick={onGo} title={goText}>
          {goText}
          <ArrowRight size={13} />
        </button>
      </div>
    </div>
  );
}
