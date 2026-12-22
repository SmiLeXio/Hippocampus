// Turns the flat field store into a small relationship graph: "我" → 类别 →
// 实体（人物 / 设备 / 保单 / 账号 / 订阅 / 宠物 / 地点 / 合同），再加一层跨类别
// 的虚线关联（某个人名出现在别的模块的值里）。

import type { CategoryDef, FieldView } from "../lib/api";

export type NodeKind =
  | "self"
  | "category"
  | "person"
  | "device"
  | "policy"
  | "account"
  | "sub"
  | "pet"
  | "place"
  | "contract";

export interface GNode {
  id: string;
  label: string;
  kind: NodeKind;
  /** 所属类别 id（self 为空） */
  category?: string;
  /** 来源字段 id */
  field?: string;
  detail?: string;
}

export type LinkKind = "self" | "own" | "cross";

export interface GLink {
  id: string;
  source: string;
  target: string;
  kind: LinkKind;
}

export interface GraphData {
  nodes: GNode[];
  links: GLink[];
  /** 还没有任何数据的类别 id */
  emptyCategories: string[];
}

/* ---------- field tables ---------- */

const PERSON_ARRAYS = [
  "contact_social.family_members",
  "contact_social.parents",
  "contact_social.children",
  "contact_social.friends",
  "contact_social.colleagues",
  "contact_social.trusted_contacts",
  "security_privacy.trusted_contacts",
  "housing.roommates",
];

const PERSON_OBJECTS = ["contact_social.spouse", "contact_social.mentor"];
const PERSON_SCALARS = ["contact_social.emergency_contact", "housing.landlord"];

const DEVICE_ARRAYS = ["assets.electronics", "digital_assets.device_list"];
const DEVICE_OBJECTS = [
  "assets.phone",
  "assets.laptop",
  "assets.tablet",
  "assets.camera",
  "assets.headphones",
  "assets.hard_drive",
];

const POLICY_ARRAYS = ["legal_insurance.commercial_insurance"];
const CONTRACT_ARRAYS = ["legal_insurance.contracts"];
const ACCOUNT_ARRAYS = [
  "digital_assets.accounts",
  "contact_social.social_accounts",
  "digital_assets.cloud_storage",
  "digital_assets.game_accounts",
];
const SUB_ARRAYS = ["digital_assets.subscriptions"];
const PET_ARRAYS = ["habits_interests.pets"];
const PLACE_ARRAYS = ["habits_interests.travel_history"];

/** 建图需要用到的字段（多为 sensitive，需先 reveal 才能读到值）。 */
export const GRAPH_REVEAL_IDS: string[] = Array.from(
  new Set([
    ...PERSON_ARRAYS,
    ...PERSON_OBJECTS,
    ...PERSON_SCALARS,
    ...DEVICE_ARRAYS,
    ...DEVICE_OBJECTS,
    ...POLICY_ARRAYS,
    ...CONTRACT_ARRAYS,
    ...ACCOUNT_ARRAYS,
    ...SUB_ARRAYS,
    ...PET_ARRAYS,
    ...PLACE_ARRAYS,
  ]),
);

/* ---------- helpers ---------- */

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function firstStr(o: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const s = str(o[k]);
    if (s) return s;
  }
  return "";
}

function asRecord(v: unknown): Record<string, unknown> | null {
  if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  return null;
}

function asItems(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (v && typeof v === "object") return [v];
  return [];
}

function clampLabel(s: string): string {
  const t = s.trim();
  if (!t) return "未命名";
  return t.length > 14 ? t.slice(0, 13) + "…" : t;
}

/* ---------- builder ---------- */

export function buildGraphData(
  schema: CategoryDef[],
  fields: FieldView[],
  values: Record<string, unknown>,
): GraphData {
  const nodes: GNode[] = [];
  const links: GLink[] = [];
  const seen = new Set<string>();
  const emptyCategories: string[] = [];

  const addNode = (n: GNode) => {
    if (seen.has(n.id)) return;
    seen.add(n.id);
    nodes.push(n);
  };
  const addLink = (source: string, target: string, kind: LinkKind) => {
    const id = `${source}->${target}:${kind}`;
    if (links.some((l) => l.id === id)) return;
    links.push({ id, source, target, kind });
  };

  // which categories hold at least one filled field
  const filledByCat = new Map<string, number>();
  for (const f of fields) {
    if (!f.filled) continue;
    filledByCat.set(f.category, (filledByCat.get(f.category) ?? 0) + 1);
  }

  addNode({ id: "self", label: "我", kind: "self" });

  for (const c of schema) {
    const count = filledByCat.get(c.id) ?? 0;
    const catId = `cat:${c.id}`;
    if (count > 0) {
      addNode({ id: catId, label: c.name, kind: "category", category: c.id, detail: `${count} 项已填` });
      addLink("self", catId, "self");
    } else {
      emptyCategories.push(c.id);
    }
  }

  const addEntity = (
    fieldId: string,
    kind: NodeKind,
    index: number | null,
    label: string,
    detail?: string,
  ) => {
    const category = fieldId.split(".")[0] ?? "";
    const id = index === null ? fieldId : `${fieldId}#${index}`;
    addNode({ id, label: clampLabel(label), kind, category, field: fieldId, detail });
    addLink(`cat:${category}`, id, "own");
  };

  /* ---- persons ---- */
  for (const fid of PERSON_ARRAYS) {
    asItems(values[fid]).forEach((item, i) => {
      const o = asRecord(item);
      if (!o) {
        const s = str(item);
        if (s) addEntity(fid, "person", i, s);
        return;
      }
      const name = firstStr(o, ["name"]);
      if (!name) return;
      const relation = firstStr(o, ["relation"]);
      addEntity(fid, "person", i, name, relation || undefined);
    });
  }
  for (const fid of PERSON_OBJECTS) {
    const o = asRecord(values[fid]);
    if (!o) continue;
    const name = firstStr(o, ["name"]);
    if (!name) continue;
    addEntity(fid, "person", null, name, fid.endsWith("spouse") ? "配偶" : "导师");
  }
  for (const fid of PERSON_SCALARS) {
    const s = str(values[fid]);
    if (!s) continue;
    addEntity(fid, "person", null, s, fid.endsWith("landlord") ? "房东" : "紧急联系人");
  }

  /* ---- devices ---- */
  for (const fid of DEVICE_ARRAYS) {
    asItems(values[fid]).forEach((item, i) => {
      const o = asRecord(item);
      if (!o) return;
      const name = firstStr(o, ["brand_model", "name", "device_type"]);
      if (!name) return;
      addEntity(fid, "device", i, name, firstStr(o, ["device_type"]) || undefined);
    });
  }
  for (const fid of DEVICE_OBJECTS) {
    const o = asRecord(values[fid]);
    if (!o) continue;
    const name = firstStr(o, ["brand_model", "name"]);
    if (!name) continue;
    addEntity(fid, "device", null, name, firstStr(o, ["device_type"]) || undefined);
  }

  /* ---- policies ---- */
  for (const fid of POLICY_ARRAYS) {
    asItems(values[fid]).forEach((item, i) => {
      const o = asRecord(item);
      if (!o) return;
      const insurer = firstStr(o, ["insurer", "name"]);
      const type = firstStr(o, ["type"]);
      if (!insurer && !type) return;
      addEntity(fid, "policy", i, insurer || type, type || undefined);
    });
  }

  /* ---- contracts ---- */
  for (const fid of CONTRACT_ARRAYS) {
    asItems(values[fid]).forEach((item, i) => {
      const o = asRecord(item);
      if (!o) return;
      const name = firstStr(o, ["name", "party"]);
      if (!name) return;
      addEntity(fid, "contract", i, name, firstStr(o, ["party"]) || undefined);
    });
  }

  /* ---- accounts ---- */
  for (const fid of ACCOUNT_ARRAYS) {
    asItems(values[fid]).forEach((item, i) => {
      const o = asRecord(item);
      if (!o) return;
      const name = firstStr(o, ["name", "service", "username", "platform"]);
      if (!name) return;
      addEntity(fid, "account", i, name, firstStr(o, ["username", "account"]) || undefined);
    });
  }

  /* ---- subscriptions ---- */
  for (const fid of SUB_ARRAYS) {
    asItems(values[fid]).forEach((item, i) => {
      const o = asRecord(item);
      if (!o) return;
      const name = firstStr(o, ["name", "service"]);
      if (!name) return;
      addEntity(fid, "sub", i, name, firstStr(o, ["cycle"]) || undefined);
    });
  }

  /* ---- pets ---- */
  for (const fid of PET_ARRAYS) {
    asItems(values[fid]).forEach((item, i) => {
      const o = asRecord(item);
      if (!o) return;
      const name = firstStr(o, ["name"]);
      if (!name) return;
      addEntity(fid, "pet", i, name, firstStr(o, ["species"]) || undefined);
    });
  }

  /* ---- places ---- */
  for (const fid of PLACE_ARRAYS) {
    asItems(values[fid]).forEach((item, i) => {
      const o = asRecord(item);
      if (!o) return;
      const name = firstStr(o, ["place", "name"]);
      if (!name) return;
      addEntity(fid, "place", i, name, firstStr(o, ["date"]) || undefined);
    });
  }

  /* ---- cross links: a person's name reused in another module ---- */
  const textByCat = new Map<string, string>();
  for (const [fieldId, val] of Object.entries(values)) {
    if (val === null || val === undefined) continue;
    const cat = fieldId.split(".")[0] ?? "";
    if (!cat) continue;
    let text = "";
    if (typeof val === "string") text = val;
    else {
      try {
        text = JSON.stringify(val);
      } catch {
        text = "";
      }
    }
    if (!text) continue;
    textByCat.set(cat, (textByCat.get(cat) ?? "") + "\u0000" + text);
  }

  const personNodes = nodes.filter((n) => n.kind === "person" && n.label.length >= 2 && !n.label.endsWith("…"));
  for (const p of personNodes) {
    const ownName = p.label;
    for (const [cat, text] of textByCat) {
      if (cat === p.category) continue;
      if (!text.includes(ownName)) continue;
      addLink(p.id, `cat:${cat}`, "cross");
    }
  }

  return { nodes, links, emptyCategories };
}

/** Node colour palette per category (CSS colours, theme-aware). */
export const CATEGORY_COLOR: Record<string, string> = {
  basic: "var(--mint)",
  health: "var(--coral)",
  contact_social: "var(--blue)",
  education_career: "var(--violet)",
  housing: "var(--amber)",
  assets: "color-mix(in srgb, var(--mint) 62%, var(--blue))",
  liabilities_expenses: "color-mix(in srgb, var(--coral) 62%, var(--amber))",
  income_cashflow: "color-mix(in srgb, var(--mint) 55%, var(--amber))",
  legal_insurance: "color-mix(in srgb, var(--violet) 58%, var(--blue))",
  digital_assets: "color-mix(in srgb, var(--blue) 62%, var(--violet))",
  habits_interests: "var(--rose)",
  security_privacy: "color-mix(in srgb, var(--ink-dim) 62%, var(--violet))",
  credentials: "color-mix(in srgb, var(--amber) 66%, var(--rose))",
  reminders: "color-mix(in srgb, var(--mint) 48%, var(--rose))",
  documents: "color-mix(in srgb, var(--blue) 48%, var(--amber))",
};

export function categoryColor(category?: string): string {
  if (!category) return "var(--mint)";
  return CATEGORY_COLOR[category] ?? "var(--mint)";
}

export const KIND_LABEL: Record<NodeKind, string> = {
  self: "我",
  category: "类别",
  person: "人物",
  device: "设备",
  policy: "保单",
  account: "账号",
  sub: "订阅",
  pet: "宠物",
  place: "地点",
  contract: "合同",
};
