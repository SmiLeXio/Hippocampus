import { useMemo, useState, type ReactNode } from "react";
import {
  Activity,
  Cake,
  Hand,
  Info,
  Mars,
  Pencil,
  Ruler,
  Scale,
  Shirt,
  Venus,
  Weight,
} from "lucide-react";
import "./health.css";
import { useApp } from "../store";
import { Character2D, OUTFITS } from "../modules/Character2D";
import { FieldEditor } from "../components/FieldEditor";
import { MaskedValue } from "../components/MaskedValue";
import { useCountUp } from "../modules/useCountUp";
import { getItemSchema } from "../lib/itemSchemas";
import type { FieldView } from "../lib/api";
import {
  ageFromBirthDate,
  bmiBand,
  bmiOf,
  clamp01,
  formatDate,
  formatNumber,
  valueToText,
} from "../lib/format";

const HEIGHT_ID = "health.height_cm";
const WEIGHT_ID = "health.weight_kg";
const FAT_ID = "health.body_fat_rate";
const GENDER_ID = "basic.gender";
const BIRTH_ID = "basic.birth_date";

const HERO_FIELD_IDS = [HEIGHT_ID, WEIGHT_ID, FAT_ID, "health.bmi"];

/** 换装选择记在 localStorage，Character2D 用它作为初始 outfit。 */
const OUTFIT_KEY = "hippo.outfit";

function readOutfit(): string {
  try {
    const saved = localStorage.getItem(OUTFIT_KEY);
    if (saved && OUTFITS.some((o) => o.id === saved)) return saved;
  } catch {
    // localStorage 不可用（隐私模式等）时直接退回默认套装
  }
  return OUTFITS[0]?.id ?? "cardigan";
}

/** BMI ruler domain + the four bands drawn on it. */
const BMI_MIN = 15;
const BMI_MAX = 32;
const BMI_BANDS = [
  { label: "偏瘦", from: 15, to: 18.5, color: "var(--blue)" },
  { label: "正常", from: 18.5, to: 24, color: "var(--mint)" },
  { label: "偏胖", from: 24, to: 28, color: "var(--amber)" },
  { label: "肥胖", from: 28, to: 32, color: "var(--coral)" },
];

const UNIT: Record<string, string> = {
  "health.height_cm": "cm",
  "health.weight_kg": "kg",
  "health.body_fat_rate": "%",
  "health.vision_left_degree": "度",
  "health.vision_right_degree": "度",
  "health.astigmatism_left": "度",
  "health.astigmatism_right": "度",
  "health.pupil_distance": "mm",
  "health.sleep_hours": "小时",
};

function isSensitiveTier(tier: string): boolean {
  return tier === "sensitive" || tier === "highly_sensitive";
}

function numOf(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

export function HealthPage() {
  const { fields, byId } = useApp();
  const [editId, setEditId] = useState<string | null>(null);
  const [outfit, setOutfitState] = useState<string>(() => readOutfit());

  const pickOutfit = (id: string) => {
    setOutfitState(id);
    try {
      localStorage.setItem(OUTFIT_KEY, id);
    } catch {
      // 写不进 localStorage 也不影响这次换装
    }
  };

  const healthFields = useMemo(() => fields.filter((f) => f.category === "health"), [fields]);

  const heightRaw = numOf(byId[HEIGHT_ID]?.value);
  const weightRaw = numOf(byId[WEIGHT_ID]?.value);
  const fatRaw = numOf(byId[FAT_ID]?.value);
  const genderValue = typeof byId[GENDER_ID]?.value === "string" ? String(byId[GENDER_ID]?.value) : "";
  const age = ageFromBirthDate(byId[BIRTH_ID]?.value);

  const height = heightRaw ?? 170;
  const weight = weightRaw ?? 65;
  const fat = fatRaw ?? 20;

  const bmi = bmiOf(height, weight) ?? numOf(byId["health.bmi"]?.value);
  const band = bmi !== null ? bmiBand(bmi) : null;
  const pct = bmi !== null ? clamp01((bmi - BMI_MIN) / (BMI_MAX - BMI_MIN)) : 0;

  const animHeight = useCountUp(heightRaw ?? 0, 620);
  const animWeight = useCountUp(weightRaw ?? 0, 620);
  const animBmi = useCountUp(bmi ?? 0, 720);

  const hMeters = height / 100;
  const idealMin = 18.5 * hMeters * hMeters;
  const idealMax = 24 * hMeters * hMeters;
  const hasBodyData = heightRaw !== null || weightRaw !== null;
  const fatPct = clamp01((fat - 5) / 40) * 100;

  const restFields = healthFields.filter((f) => !HERO_FIELD_IDS.includes(f.id));

  const heroEdits: { id: string; label: string; icon: ReactNode }[] = [
    { id: HEIGHT_ID, label: "身高", icon: <Ruler size={13} /> },
    { id: WEIGHT_ID, label: "体重", icon: <Weight size={13} /> },
    { id: FAT_ID, label: "体脂率", icon: <Activity size={13} /> },
    { id: GENDER_ID, label: "性别", icon: genderValue === "女" ? <Venus size={13} /> : <Mars size={13} /> },
    { id: BIRTH_ID, label: "出生日期", icon: <Cake size={13} /> },
  ];

  return (
    <div className="health-page">
      <header className="health-head">
        <h1 className="health-title">我的身体</h1>
        <p className="health-sub">
          身高体重用一个模型来记住你
          {age !== null ? ` · ${age} 岁` : ""}
          {genderValue ? ` · ${genderValue}` : ""}
        </p>
      </header>

      <div className="hz-hero">
        {/* ---------- 3D stage ---------- */}
        <section className="hz-stage">
          <div className="hz-stage-grid" role="presentation" />
          <div className="hz-stage-glow" role="presentation" />
          <div className="hz-stage-canvas">
            <Character2D
              heightCm={height}
              weightKg={weight}
              bodyFatRate={fat}
              gender={genderValue}
              age={age}
              outfit={outfit}
            />
          </div>

          <span className="hz-drag-hint">
            <Hand size={12} />
            移动鼠标 · 2.5D 立体视差
          </span>

          <div className="hz-outfit" role="group" aria-label="换装">
            <span className="hz-outfit-label">
              <Shirt size={12} />
              换装
            </span>
            {OUTFITS.map((o) => (
              <button
                key={o.id}
                className={"hz-outfit-chip" + (outfit === o.id ? " is-on" : "")}
                onClick={() => pickOutfit(o.id)}
                title={`换成${o.label}`}
              >
                {o.label}
              </button>
            ))}
          </div>

          <div className="hz-stage-tools">
            {heroEdits.map((e) => (
              <button key={e.id} className="hz-tool" onClick={() => setEditId(e.id)} title={`编辑${e.label}`}>
                {e.icon}
                <span>{e.label}</span>
              </button>
            ))}
          </div>

          <button className="hz-stage-edit-main" onClick={() => setEditId(HEIGHT_ID)}>
            <Pencil size={13} />
            编辑身体数据
          </button>

          {!hasBodyData && (
            <div className="hz-stage-empty">
              <span>补全身高体重，让我更像你</span>
              <button className="btn btn-primary btn-sm" onClick={() => setEditId(HEIGHT_ID)}>
                去填写
              </button>
            </div>
          )}
        </section>

        {/* ---------- data panel ---------- */}
        <section className="hz-data">
          <div className="hz-stats">
            <StatCard
              icon={<Ruler size={15} />}
              label="身高"
              value={heightRaw !== null ? formatNumber(Math.round(animHeight)) : "—"}
              unit="cm"
              tone="mint"
            />
            <StatCard
              icon={<Weight size={15} />}
              label="体重"
              value={weightRaw !== null ? formatNumber(animWeight, 1) : "—"}
              unit="kg"
              tone="blue"
            />
            <StatCard
              icon={<Scale size={15} />}
              label="BMI"
              value={bmi !== null ? animBmi.toFixed(1) : "—"}
              unit={band ? band.label : undefined}
              tone="amber"
              bandColor={band?.color}
            />
          </div>

          <div className="hz-block">
            <div className="hz-block-head">
              <span className="hz-block-title">BMI 刻度</span>
              <span className="hz-block-meta" style={{ color: band?.color }}>
                {bmi !== null && band ? `${bmi.toFixed(1)} · ${band.label}` : "缺少身高或体重"}
              </span>
            </div>
            <div className="hz-ruler">
              <div className="hz-ruler-track">
                {BMI_BANDS.map((b) => (
                  <span
                    key={b.label}
                    className="hz-ruler-seg"
                    style={{ flexGrow: b.to - b.from, background: b.color }}
                  />
                ))}
                {bmi !== null && (
                  <span className="hz-ruler-needle" style={{ left: `${(pct * 100).toFixed(2)}%` }}>
                    <span className="hz-ruler-pin" style={{ background: band?.color }}>
                      {bmi.toFixed(1)}
                    </span>
                  </span>
                )}
              </div>
              <div className="hz-ruler-labels">
                {BMI_BANDS.map((b) => (
                  <span key={b.label} style={{ flexGrow: b.to - b.from }}>
                    {b.label}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="hz-block">
            <div className="hz-block-head">
              <span className="hz-block-title">体脂率</span>
              <span className="hz-block-meta">{fatRaw !== null ? `${formatNumber(fatRaw, 1)}%` : "未填写"}</span>
            </div>
            <div className="hz-fat">
              <div className="hz-fat-track">
                <span className="hz-fat-fill" style={{ width: `${fatPct.toFixed(2)}%` }} />
                <span className="hz-fat-marker" style={{ left: `${fatPct.toFixed(2)}%` }} />
              </div>
              <div className="hz-fat-scale">
                <span>5%</span>
                <span>20%</span>
                <span>35%</span>
                <span>45%</span>
              </div>
            </div>
          </div>

          <div className="hz-ideal">
            <Info size={13} />
            <span>
              理想体重区间约{" "}
              <strong>
                {formatNumber(idealMin, 1)} – {formatNumber(idealMax, 1)} kg
              </strong>
              <span className="hz-ideal-note">按身高 {formatNumber(height)} cm 与 BMI 18.5–24 估算，仅供参考</span>
            </span>
          </div>
        </section>
      </div>

      {/* ---------- remaining health fields ---------- */}
      <section className="hz-fields">
        <header className="hz-fields-head">
          <h2 className="hz-fields-title">其他身体数据</h2>
          <span className="hz-fields-count">
            {restFields.filter((f) => f.filled).length} / {restFields.length} 已填写
          </span>
        </header>
        <div className="hz-grid">
          {restFields.map((fv, i) => (
            <FieldCard key={fv.id} fv={fv} index={i} onEdit={() => setEditId(fv.id)} />
          ))}
        </div>
      </section>

      <FieldEditor fieldId={editId} open={editId !== null} onClose={() => setEditId(null)} />
    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
  unit,
  tone,
  bandColor,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  unit?: string;
  tone: "mint" | "blue" | "amber";
  bandColor?: string;
}) {
  return (
    <div className={"hz-stat hz-stat-" + tone}>
      <div className="hz-stat-icon">{icon}</div>
      <div className="hz-stat-body">
        <div className="hz-stat-label">{label}</div>
        <div className="hz-stat-value tabular">
          {value}
          {unit ? (
            <span className="hz-stat-unit" style={bandColor ? { color: bandColor } : undefined}>
              {unit}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function FieldCard({ fv, index, onEdit }: { fv: FieldView; index: number; onEdit: () => void }) {
  const sensitive = isSensitiveTier(fv.sensitivity);
  return (
    <article
      className={"hz-card" + (fv.filled ? " is-filled" : "")}
      style={{ animationDelay: `${Math.min(index, 12) * 32}ms` }}
      onClick={onEdit}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onEdit();
        }
      }}
    >
      <div className="hz-card-head">
        <span className="hz-card-label">{fv.label}</span>
        <button
          className="hz-card-edit"
          title={`编辑${fv.label}`}
          onClick={(e) => {
            e.stopPropagation();
            onEdit();
          }}
        >
          <Pencil size={12} />
        </button>
      </div>
      <div className="hz-card-value">{renderValue(fv, sensitive)}</div>
    </article>
  );
}

function renderValue(fv: FieldView, sensitive: boolean): ReactNode {
  if (sensitive) return <MaskedValue field={fv} />;
  if (!fv.filled) return <span className="faint">未填写</span>;
  const v = fv.value;
  if (Array.isArray(v)) {
    const schema = getItemSchema(fv.id);
    const names = v
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object") {
          const o = item as Record<string, unknown>;
          const key = schema?.primary ?? "name";
          const picked = o[key] ?? o.name ?? o.title ?? o.place;
          return typeof picked === "string" ? picked : "";
        }
        return "";
      })
      .filter((s) => s !== "");
    return (
      <span className="hz-card-arr">
        {v.length} 项
        {names.length > 0 && (
          <span className="hz-card-arr-names">
            {names.slice(0, 2).join("、")}
            {names.length > 2 ? "…" : ""}
          </span>
        )}
      </span>
    );
  }
  if (typeof v === "boolean") return <span>{v ? "是" : "否"}</span>;
  if (fv.type === "date") return <span className="tabular">{formatDate(v)}</span>;
  if (typeof v === "number") {
    const unit = UNIT[fv.id];
    return (
      <span className="tabular">
        {formatNumber(v, 2)}
        {unit ? <span className="hz-card-unit">{unit}</span> : null}
      </span>
    );
  }
  return <span className="hz-card-text">{valueToText(v)}</span>;
}
