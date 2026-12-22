/** Formatting helpers shared by every module. */

export function isFilled(v: unknown): boolean {
  if (v === null || v === undefined) return false;
  if (typeof v === "string") return v.trim() !== "";
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === "object") return Object.keys(v as object).length > 0;
  return true;
}

export function isoDate(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function formatDate(v: unknown): string {
  if (typeof v !== "string" || !v) return "";
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(v);
  if (!Number.isNaN(d.getTime())) return isoDate(d);
  return v;
}

export function formatDateTime(iso: unknown): string {
  if (typeof iso !== "string" || !iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function timeAgo(iso: unknown): string {
  if (typeof iso !== "string" || !iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const diff = Date.now() - d.getTime();
  const min = Math.floor(diff / 60000);
  if (min < 1) return "刚刚";
  if (min < 60) return `${min} 分钟前`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} 小时前`;
  const day = Math.floor(h / 24);
  if (day < 30) return `${day} 天前`;
  return formatDate(iso);
}

export function formatNumber(n: number, digits = 0): string {
  if (!Number.isFinite(n)) return "—";
  return n.toLocaleString("zh-CN", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

/** Compact CNY: 12345 -> ¥12,345, 1234567 -> ¥123.5万 */
export function formatCNY(n: number, compact = false): string {
  if (!Number.isFinite(n)) return "—";
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (compact && abs >= 100000000) return `${sign}¥${(abs / 100000000).toFixed(2)}亿`;
  if (compact && abs >= 10000) return `${sign}¥${(abs / 10000).toFixed(abs >= 1000000 ? 1 : 2)}万`;
  return `${sign}¥${formatNumber(abs, 2)}`;
}

export function humanSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function bmiOf(heightCm: number, weightKg: number): number | null {
  if (!(heightCm > 0) || !(weightKg > 0)) return null;
  const h = heightCm / 100;
  return weightKg / (h * h);
}

export type BmiBand = { label: string; tone: "blue" | "mint" | "amber" | "coral"; color: string };

export function bmiBand(bmi: number): BmiBand {
  if (bmi < 18.5) return { label: "偏瘦", tone: "blue", color: "var(--blue)" };
  if (bmi < 24) return { label: "正常", tone: "mint", color: "var(--mint)" };
  if (bmi < 28) return { label: "偏胖", tone: "amber", color: "var(--amber)" };
  return { label: "肥胖", tone: "coral", color: "var(--coral)" };
}

export function ageFromBirthDate(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (!y || !mo || !d) return null;
  const now = new Date();
  let age = now.getFullYear() - y;
  if (now.getMonth() + 1 < mo || (now.getMonth() + 1 === mo && now.getDate() < d)) age--;
  return age >= 0 ? age : null;
}

/** Days until a date string (negative = past). */
export function daysUntil(v: unknown): number | null {
  if (typeof v !== "string" || !v) return null;
  const m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!m) return null;
  const target = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

/** Render any JSON value as a short line of text. */
export function valueToText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number") return formatNumber(v, 4);
  if (typeof v === "boolean") return v ? "是" : "否";
  if (Array.isArray(v)) return `${v.length} 项`;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    const first = ["name", "title", "place", "service", "model"].map((k) => o[k]).find((x) => typeof x === "string" && x);
    if (first) return String(first);
    return `${Object.keys(o).length} 个字段`;
  }
  return String(v);
}

/** Position of a numeric value inside [min,max] as 0..1. */
export function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
