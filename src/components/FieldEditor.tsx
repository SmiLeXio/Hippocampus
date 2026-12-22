import { useEffect, useMemo, useState } from "react";
import { Plus, Trash2, Pencil, Check, X, LoaderCircle } from "lucide-react";
import { useApp } from "../store";
import { Modal } from "./ui";
import { getItemSchema, getObjectSchema, type ItemField, type ItemSchema } from "../lib/itemSchemas";
import { valueToText } from "../lib/format";

type Mode = "text" | "textarea" | "number" | "date" | "bool" | "array" | "object" | "json";

const LONG_RE = /(备注|说明|地址|目标|日记|方案|计划|偏好|情况|历史|授权|纠纷|合同|精度|范围)/;

function modeOf(type: string, label: string): Mode {
  if (type === "array") return "array";
  if (type === "object") return "object";
  if (type === "boolean") return "bool";
  if (type === "number" || type === "integer") return "number";
  if (type === "date") return "date";
  return LONG_RE.test(label) ? "textarea" : "text";
}

const SUFFIX: Record<string, string> = {
  height_cm: "cm",
  weight_kg: "kg",
  body_fat_rate: "%",
  vision_left_degree: "度",
  vision_right_degree: "度",
  astigmatism_left: "度",
  astigmatism_right: "度",
  pupil_distance: "mm",
  heart_rate: "次/分",
  sleep_hours: "小时",
  salary: "元",
};

function clone(v: unknown): unknown {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

function emptyItem(schema: ItemSchema): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const f of schema.fields) o[f.key] = "";
  return o;
}

function itemToForm(item: unknown, schema: ItemSchema): Record<string, string> {
  const src = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
  const form: Record<string, string> = {};
  for (const f of schema.fields) {
    const v = src[f.key];
    form[f.key] = v === undefined || v === null ? "" : String(v);
  }
  return form;
}

function formToItem(form: Record<string, string>, schema: ItemSchema): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const f of schema.fields) {
    const raw = (form[f.key] ?? "").trim();
    if (raw === "") continue;
    if (f.type === "number") {
      const n = Number(raw);
      if (Number.isFinite(n)) out[f.key] = n;
    } else {
      out[f.key] = raw;
    }
  }
  return Object.keys(out).length ? out : null;
}

export function FieldEditor({
  fieldId,
  open,
  onClose,
}: {
  fieldId: string | null;
  open: boolean;
  onClose: () => void;
}) {
  const { byId, schema, reveal, saveField, clearField, toast } = useApp();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [mode, setMode] = useState<Mode>("text");
  const [scalar, setScalar] = useState<string>("");
  const [boolVal, setBoolVal] = useState(false);
  const [items, setItems] = useState<unknown[]>([]);
  const [obj, setObj] = useState<Record<string, unknown>>({});
  const [jsonText, setJsonText] = useState("{}");

  const field = fieldId ? byId[fieldId] : undefined;
  const def = useMemo(() => {
    if (!fieldId) return undefined;
    for (const c of schema) for (const f of c.fields) if (f.id === fieldId) return f;
    return undefined;
  }, [schema, fieldId]);

  const itemSchema = fieldId ? getItemSchema(fieldId) : undefined;
  const objectSchema = fieldId ? getObjectSchema(fieldId) : undefined;
  const label = def?.label ?? field?.label ?? "";
  const sensitivity = def?.sensitivity ?? field?.sensitivity ?? "internal";

  useEffect(() => {
    if (!open || !fieldId) return;
    let cancelled = false;
    setLoading(true);
    (async () => {
      const fv = byId[fieldId];
      let current: unknown = fv?.value ?? null;
      if (fv?.filled && fv.masked) {
        const v = await reveal(fieldId);
        if (v === undefined) {
          if (!cancelled) onClose();
          return;
        }
        current = v;
      }
      if (cancelled) return;
      const m = modeOf(fv?.type ?? "string", fv?.label ?? "");
      if (m === "object" && !getObjectSchema(fieldId)) {
        setMode("json");
        setJsonText(JSON.stringify(current ?? {}, null, 2));
      } else {
        setMode(m);
      }
      if (m === "bool") {
        setBoolVal(Boolean(current));
      } else if (m === "number" || m === "text" || m === "textarea" || m === "date") {
        setScalar(current === null || current === undefined ? "" : String(current));
      } else if (m === "object") {
        const src = current && typeof current === "object" ? (current as Record<string, unknown>) : {};
        setObj(clone(src) as Record<string, unknown>);
      } else if (m === "array") {
        setItems(Array.isArray(current) ? (clone(current) as unknown[]) : []);
      }
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, fieldId]);

  const handleSave = async () => {
    if (!fieldId || saving) return;
    let value: unknown;
    if (mode === "text" || mode === "textarea" || mode === "date") {
      value = scalar.trim();
    } else if (mode === "number") {
      const raw = scalar.trim();
      if (raw === "") {
        value = null;
      } else {
        const n = Number(raw);
        if (!Number.isFinite(n)) {
          toast("请输入有效的数字", "error");
          return;
        }
        value = n;
      }
    } else if (mode === "bool") {
      value = boolVal;
    } else if (mode === "array") {
      value = items;
    } else if (mode === "object") {
      value = obj;
    } else if (mode === "json") {
      try {
        value = JSON.parse(jsonText || "{}");
      } catch {
        toast("JSON 格式不正确", "error");
        return;
      }
    }
    setSaving(true);
    const emptyScalar = (value === "" || value === null) && (mode === "text" || mode === "textarea" || mode === "date");
    try {
      const ok = emptyScalar ? await clearField(fieldId) : await saveField(fieldId, value, "user");
      if (ok) {
        toast("已保存", "success");
        onClose();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    if (!fieldId || saving) return;
    setSaving(true);
    try {
      const ok = await clearField(fieldId, "user");
      if (ok) {
        toast("已清空", "success");
        onClose();
      }
    } finally {
      setSaving(false);
    }
  };

  const emptyHint = mode === "text" || mode === "textarea" || mode === "date";

  return (
    <Modal
      open={open}
      onClose={onClose}
      width={mode === "array" || mode === "object" ? 660 : 520}
      title={
        <span className="fe-title">
          编辑 · {label}
          {sensitivity === "highly_sensitive" && <span className="chip chip-coral">高敏感</span>}
          {sensitivity === "sensitive" && <span className="chip chip-amber">敏感</span>}
        </span>
      }
      footer={
        <>
          {field?.filled && (
            <button className="btn btn-ghost fe-clear" onClick={() => void handleClear()} disabled={saving} title="清空这个字段">
              <Trash2 size={15} /> 清空
            </button>
          )}
          <span className="grow" />
          <button className="btn" onClick={onClose} disabled={saving}>
            取消
          </button>
          <button className="btn btn-primary" onClick={() => void handleSave()} disabled={saving || loading}>
            {saving ? <LoaderCircle size={16} className="spin" /> : <Check size={16} />}
            保存
          </button>
        </>
      }
    >
      {loading ? (
        <div className="fe-loading">
          <LoaderCircle size={20} className="spin" /> 正在读取…
        </div>
      ) : (
        <div className="fe-body">
          {sensitivity === "highly_sensitive" && (
            <div className="fe-note">这是高敏感字段，保存时可能会再次要求输入主密码。</div>
          )}
          {(mode === "text" || mode === "date") && (
            <input
              className="input"
              type={mode === "date" ? "date" : "text"}
              value={scalar}
              autoFocus
              onChange={(e) => setScalar(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleSave();
              }}
              placeholder="留空表示未填写"
            />
          )}
          {mode === "textarea" && (
            <textarea
              className="textarea"
              rows={4}
              value={scalar}
              autoFocus
              onChange={(e) => setScalar(e.target.value)}
              placeholder="留空表示未填写"
            />
          )}
          {mode === "number" && (
            <div className="fe-number">
              <input
                className="input"
                type="number"
                step="any"
                value={scalar}
                autoFocus
                onChange={(e) => setScalar(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleSave();
                }}
                placeholder="0"
              />
              {fieldId && SUFFIX[fieldId.split(".")[1] ?? ""] && (
                <span className="fe-suffix">{SUFFIX[fieldId.split(".")[1] ?? ""]}</span>
              )}
            </div>
          )}
          {mode === "bool" && (
            <div className="fe-bool">
              <button type="button" className={"fe-bool-opt" + (!boolVal ? " active" : "")} onClick={() => setBoolVal(false)}>
                否
              </button>
              <button type="button" className={"fe-bool-opt" + (boolVal ? " active" : "")} onClick={() => setBoolVal(true)}>
                是
              </button>
            </div>
          )}
          {mode === "array" && (
            <ArrayEditor
              fieldId={fieldId!}
              items={items}
              setItems={setItems}
              schema={itemSchema}
            />
          )}
          {mode === "object" && objectSchema && (
            <ObjectForm schema={objectSchema} obj={obj} setObj={setObj} />
          )}
          {mode === "json" && (
            <textarea className="textarea mono fe-json" rows={10} value={jsonText} onChange={(e) => setJsonText(e.target.value)} spellCheck={false} />
          )}
          {emptyHint && <div className="fe-hint">留空并保存会清空这个字段。</div>}
        </div>
      )}
    </Modal>
  );
}

/* ---------------- array editor ---------------- */

const GENERIC_ITEM: ItemSchema = {
  verb: "添加一项",
  primary: "name",
  secondary: "note",
  fields: [
    { key: "name", label: "名称", type: "text" },
    { key: "note", label: "备注", type: "textarea", wide: true },
  ],
};

function ArrayEditor({
  fieldId,
  items,
  setItems,
  schema,
}: {
  fieldId: string;
  items: unknown[];
  setItems: (next: unknown[]) => void;
  schema?: ItemSchema;
}) {
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const isSimple = items.length > 0 && items.some((it) => typeof it !== "object" || it === null || Array.isArray(it));
  const [simpleText, setSimpleText] = useState("");

  useEffect(() => {
    if (isSimple) setSimpleText(items.map((it) => String(it ?? "")).join("\n"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSimple]);

  if (isSimple) {
    return (
      <div className="ae">
        <div className="label">每行一项</div>
        <textarea
          className="textarea"
          rows={6}
          value={simpleText}
          onChange={(e) => {
            setSimpleText(e.target.value);
            const lines = e.target.value.split("\n").map((s) => s.trim()).filter(Boolean);
            setItems(lines);
          }}
          placeholder={"第一项\n第二项"}
        />
      </div>
    );
  }

  const sch = schema ?? GENERIC_ITEM;
  const s = sch;

  if (editing !== null) {
    const index = editing === "new" ? -1 : editing;
    const initial = index >= 0 ? (items[index] as Record<string, unknown>) : emptyItem(s);
    return (
      <div className="ae">
        <div className="ae-form-head">
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(null)}>
            <X size={14} /> 返回列表
          </button>
          <span className="muted">{index >= 0 ? "编辑条目" : s.verb}</span>
        </div>
        <ItemForm
          schema={s}
          initial={initial}
          onCancel={() => setEditing(null)}
          onSave={(item) => {
            if (index >= 0) {
              const next = [...items];
              next[index] = item;
              setItems(next);
            } else {
              setItems([...items, item]);
            }
            setEditing(null);
          }}
        />
      </div>
    );
  }

  return (
    <div className="ae">
      {items.length === 0 ? (
        <div className="ae-empty faint">还没有条目，点下面的按钮添加。</div>
      ) : (
        <div className="ae-list">
          {items.map((it, i) => {
            const o = (it && typeof it === "object" ? it : {}) as Record<string, unknown>;
            const primary = valueToText(o[s.primary]) || "（未命名）";
            const secondary = s.secondary ? valueToText(o[s.secondary]) : "";
            return (
              <div className="ae-item anim-fade-up" key={i} style={{ animationDelay: `${Math.min(i, 8) * 30}ms` }}>
                <div className="grow">
                  <div className="ae-item-title truncate">{primary}</div>
                  {secondary && <div className="ae-item-sub faint truncate">{secondary}</div>}
                </div>
                <button type="button" className="icon-btn" title="编辑" onClick={() => setEditing(i)}>
                  <Pencil size={15} />
                </button>
                <button
                  type="button"
                  className="icon-btn ae-del"
                  title="删除"
                  onClick={() => setItems(items.filter((_, j) => j !== i))}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            );
          })}
        </div>
      )}
      <button type="button" className="btn btn-sm btn-dashed" onClick={() => setEditing("new")}>
        <Plus size={15} /> {s.verb}
      </button>
    </div>
  );
}

function ItemForm({
  schema,
  initial,
  onSave,
  onCancel,
}: {
  schema: ItemSchema;
  initial: Record<string, unknown>;
  onSave: (item: Record<string, unknown>) => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<Record<string, string>>(() => itemToForm(initial, schema));

  return (
    <div className="if">
      <div className="if-grid">
        {schema.fields.map((f) => (
          <label key={f.key} className={"if-field" + (f.wide || f.type === "textarea" ? " wide" : "")}>
            <span className="label">
              {f.label}
              {f.sensitive && <span className="if-lock">高敏感</span>}
            </span>
            {f.type === "textarea" ? (
              <textarea
                className="textarea"
                rows={2}
                value={form[f.key] ?? ""}
                placeholder={f.placeholder}
                onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
              />
            ) : f.type === "select" ? (
              <select className="select" value={form[f.key] ?? ""} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}>
                <option value="">未选择</option>
                {(f.options ?? []).map((op) => (
                  <option key={op} value={op}>
                    {op}
                  </option>
                ))}
              </select>
            ) : (
              <input
                className="input"
                type={f.type === "password" ? "password" : f.type === "number" ? "number" : f.type === "date" ? "date" : "text"}
                step={f.type === "number" ? "any" : undefined}
                value={form[f.key] ?? ""}
                placeholder={f.placeholder}
                autoComplete="off"
                onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
              />
            )}
          </label>
        ))}
      </div>
      <div className="if-actions">
        <button type="button" className="btn btn-sm" onClick={onCancel}>
          取消
        </button>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          onClick={() => {
            const item = formToItem(form, schema);
            if (!item) return;
            onSave(item);
          }}
        >
          <Check size={14} /> 确定
        </button>
      </div>
    </div>
  );
}

/* ---------------- object form ---------------- */

function ObjectForm({
  schema,
  obj,
  setObj,
}: {
  schema: ItemSchema;
  obj: Record<string, unknown>;
  setObj: (next: Record<string, unknown>) => void;
}) {
  const get = (k: string) => {
    const v = obj[k];
    return v === undefined || v === null ? "" : String(v);
  };
  const set = (f: ItemField, raw: string) => {
    const next = { ...obj };
    const trimmed = raw.trim();
    if (trimmed === "") {
      delete next[f.key];
    } else if (f.type === "number") {
      const n = Number(trimmed);
      if (Number.isFinite(n)) next[f.key] = n;
    } else {
      next[f.key] = raw;
    }
    setObj(next);
  };
  return (
    <div className="if-grid">
      {schema.fields.map((f) => (
        <label key={f.key} className={"if-field" + (f.wide || f.type === "textarea" ? " wide" : "")}>
          <span className="label">
            {f.label}
            {f.sensitive && <span className="if-lock">高敏感</span>}
          </span>
          {f.type === "textarea" ? (
            <textarea className="textarea" rows={2} value={get(f.key)} onChange={(e) => set(f, e.target.value)} />
          ) : f.type === "select" ? (
            <select className="select" value={get(f.key)} onChange={(e) => set(f, e.target.value)}>
              <option value="">未选择</option>
              {(f.options ?? []).map((op) => (
                <option key={op} value={op}>
                  {op}
                </option>
              ))}
            </select>
          ) : (
            <input
              className="input"
              type={f.type === "password" ? "password" : f.type === "number" ? "number" : f.type === "date" ? "date" : "text"}
              step={f.type === "number" ? "any" : undefined}
              value={get(f.key)}
              autoComplete="off"
              onChange={(e) => set(f, e.target.value)}
            />
          )}
        </label>
      ))}
    </div>
  );
}
