import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  BellRing,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileText,
  Lock,
  LoaderCircle,
  Paperclip,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import "./CategoryPage.css";
import { Data, downloadB64, friendlyError, readFileAsB64 } from "../lib/api";
import type { FieldView } from "../lib/api";
import { useApp } from "../store";
import { categoryIcon } from "../lib/icons";
import { FieldEditor } from "../components/FieldEditor";
import { MaskedValue } from "../components/MaskedValue";
import { EmptyState, Modal } from "../components/ui";
import { getItemSchema, getObjectSchema } from "../lib/itemSchemas";
import { daysUntil, formatDate, formatNumber, humanSize, valueToText } from "../lib/format";

/* ---------------- copy ---------------- */

const CATEGORY_BLURB: Record<string, string> = {
  basic: "你是谁——姓名、生日、证件与基本身份",
  health: "身高体重、体检、病史与用药，自己的身体档案",
  contact_social: "电话、地址、家人朋友与紧急联系人",
  education_career: "学历、证书、工作经历与职业目标",
  housing: "住哪儿、房租多少、租约什么时候到期",
  assets: "现金、存款、投资、房产、车辆与贵重物品",
  liabilities_expenses: "欠款、月供与每一类生活支出",
  income_cashflow: "工资、副业、投资收益与月度现金流",
  legal_insurance: "证件、保单、合同与需要留痕的法律事项",
  digital_assets: "设备、账号、订阅、域名与云上的一切",
  habits_interests: "习惯、兴趣、宠物、阅读与年度计划",
  security_privacy: "加密方式、备份频率、应急方案与可信联系人",
  credentials: "网站与账号密码，全部高敏感加密保管",
  reminders: "各种即将到期的事：续费、年检、租约、证件",
  documents: "证件扫描件、合同与照片，加密存在本机",
};

const FIELD_TYPES: { value: string; label: string }[] = [
  { value: "string", label: "文本" },
  { value: "number", label: "数字" },
  { value: "date", label: "日期" },
  { value: "boolean", label: "是 / 否" },
  { value: "array", label: "列表" },
  { value: "object", label: "对象" },
];

const FIELD_TIERS: { value: string; label: string }[] = [
  { value: "internal", label: "普通（本页直接可见）" },
  { value: "sensitive", label: "敏感（需点眼睛解密）" },
  { value: "highly_sensitive", label: "高敏感（需再次验证主密码）" },
];

/* ---------------- helpers ---------------- */

type AnyRec = Record<string, unknown>;

function asRec(v: unknown): AnyRec {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as AnyRec) : {};
}
function asArr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function str(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  return "";
}
function isNumType(t: string): boolean {
  return t === "number" || t === "integer";
}
function isSensitiveTier(t: string): boolean {
  return t === "sensitive" || t === "highly_sensitive";
}
function specialFieldId(categoryId: string): string | null {
  if (categoryId === "credentials") return "credentials.items";
  if (categoryId === "reminders") return "reminders.items";
  if (categoryId === "documents") return "documents.files";
  return null;
}

/* ---------------- page ---------------- */

export function CategoryPage({ categoryId }: { categoryId: string }) {
  const { categoryById, byId, fields, refresh, toast } = useApp();
  const cat = categoryById[categoryId];
  const [editing, setEditing] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  const defs = cat?.fields ?? [];
  const catFields = useMemo(() => fields.filter((f) => f.category === categoryId), [fields, categoryId]);
  const filledCount = catFields.filter((f) => f.filled).length;
  const totalCount = defs.length || catFields.length;
  const pct = totalCount > 0 ? Math.round((filledCount / totalCount) * 100) : 0;

  if (!cat) {
    return (
      <div className="cat-page">
        <EmptyState icon={<FileText size={22} />} title="找不到这个分类" text="它可能来自导入的备份，重新加载后再试。" />
      </div>
    );
  }

  const Icon = categoryIcon(cat.icon);
  const blurb = CATEGORY_BLURB[cat.id] ?? "这一类别的全部字段";
  const specialId = specialFieldId(cat.id);
  const restDefs = specialId ? defs.filter((d) => d.id !== specialId) : defs;

  return (
    <div className="cat-page">
      {/* ---------- header ---------- */}
      <header className="cat-head panel anim-fade-up">
        <div className="cat-head-icon">
          <Icon size={26} />
        </div>
        <div className="cat-head-text">
          <h1 className="cat-title emboss">{cat.name}</h1>
          <p className="cat-blurb">{blurb}</p>
          <div className="cat-progress">
            <span className="cat-progress-bar">
              <span className="cat-progress-fill" style={{ width: `${pct}%` }} />
            </span>
            <span className="cat-progress-text faint">
              已填 {filledCount} / {totalCount}
            </span>
          </div>
        </div>
        <button className="btn btn-sm cat-add" onClick={() => setAddOpen(true)}>
          <Plus size={15} />
          自定义字段
        </button>
      </header>

      {/* ---------- special categories ---------- */}
      {cat.id === "credentials" && specialId && (
        <CredentialsView fieldId={specialId} field={byId[specialId]} onEdit={setEditing} />
      )}
      {cat.id === "reminders" && specialId && (
        <RemindersView fieldId={specialId} field={byId[specialId]} onEdit={setEditing} />
      )}
      {cat.id === "documents" && specialId && (
        <DocumentsView fieldId={specialId} field={byId[specialId]} onEdit={setEditing} />
      )}

      {/* ---------- field grid ---------- */}
      {restDefs.length > 0 && (
        <section className="cat-grid-wrap">
          {specialId && <div className="cat-sub-title">其它字段</div>}
          <div className="cat-grid">
            {restDefs.map((def, i) => {
              const fv = byId[def.id];
              const high = def.sensitivity === "highly_sensitive";
              const sens = isSensitiveTier(def.sensitivity);
              return (
                <div
                  key={def.id}
                  role="button"
                  tabIndex={0}
                  className={"fcard anim-fade-up" + (fv?.filled ? " filled" : "")}
                  style={{ animationDelay: `${Math.min(i, 16) * 28}ms` }}
                  onClick={() => setEditing(def.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setEditing(def.id);
                    }
                  }}
                >
                  <div className="fcard-head">
                    <span className="fcard-label truncate" title={def.label}>
                      {def.label}
                    </span>
                    {def.custom && <span className="fcard-tag custom">自定义</span>}
                    {high ? (
                      <span className="fcard-tag high">
                        <Lock size={10} /> 高敏感
                      </span>
                    ) : sens ? (
                      <span className="fcard-tag sens">
                        <Lock size={10} /> 敏感
                      </span>
                    ) : null}
                  </div>
                  <div className="fcard-value">
                    {fv ? <PlainValue field={fv} /> : <span className="faint">未填写</span>}
                  </div>
                  <button
                    type="button"
                    className="fcard-edit"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditing(def.id);
                    }}
                  >
                    <Pencil size={13} /> 编辑
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {restDefs.length === 0 && !specialId && (
        <EmptyState
          icon={<FileText size={22} />}
          title="这个类别还没有字段"
          text="点右上角的「自定义字段」自己加一个。"
        />
      )}

      <FieldEditor fieldId={editing} open={!!editing} onClose={() => setEditing(null)} />

      <AddFieldModal
        open={addOpen}
        categoryId={categoryId}
        onClose={() => setAddOpen(false)}
        onAdded={() => {
          void refresh();
          toast("已添加自定义字段", "success");
        }}
      />
    </div>
  );
}

/* ---------------- plain value rendering ---------------- */

function PlainValue({ field }: { field: FieldView }) {
  if (!field.filled) return <span className="fcard-empty faint">未填写</span>;
  if (isSensitiveTier(field.sensitivity)) {
    return <MaskedValue field={field} />;
  }

  const v = field.value;

  if (field.type === "boolean") {
    return <span className={"pv-bool " + (v ? "yes" : "no")}>{v ? "是" : "否"}</span>;
  }
  if (isNumType(field.type)) {
    const n = typeof v === "number" ? v : Number(v);
    return <span className="pv-num mono tabular">{Number.isFinite(n) ? formatNumber(n, 2) : valueToText(v)}</span>;
  }
  if (field.type === "date") {
    return <span className="pv-date mono">{formatDate(v) || valueToText(v)}</span>;
  }
  if (Array.isArray(v)) {
    const schema = getItemSchema(field.id);
    const primaryKey = schema?.primary ?? "name";
    const items = v.slice(0, 2).map((it) => {
      if (it && typeof it === "object" && !Array.isArray(it)) {
        const o = it as AnyRec;
        return str(o[primaryKey]) || str(o.name) || str(o.title) || valueToText(it);
      }
      return valueToText(it);
    });
    return (
      <span className="pv-array">
        <span className="pv-count">{v.length} 项</span>
        {items.length > 0 && (
          <span className="pv-array-items truncate">
            {items.join("、")}
            {v.length > 2 ? "…" : ""}
          </span>
        )}
      </span>
    );
  }
  if (v && typeof v === "object") {
    const o = v as AnyRec;
    const schema = getObjectSchema(field.id);
    const primary = schema ? str(o[schema.primary]) : "";
    const keys = Object.keys(o);
    const summary = primary || valueToText(v) || `${keys.length} 个字段`;
    return (
      <span className="pv-object">
        <span className="truncate">{summary}</span>
        <span className="pv-count">{keys.length} 个字段</span>
      </span>
    );
  }
  const text = str(v);
  if (!text) return <span className="fcard-empty faint">未填写</span>;
  return <span className="pv-text line-clamp-2 selectable">{text}</span>;
}

/* ---------------- credentials ---------------- */

function CredentialsView({
  fieldId,
  field,
  onEdit,
}: {
  fieldId: string;
  field?: FieldView;
  onEdit: (id: string) => void;
}) {
  const { revealed, reveal, copy } = useApp();
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<Record<number, boolean>>({});

  const raw = revealed[fieldId];
  const items = useMemo(() => (Array.isArray(raw) ? raw.map(asRec) : null), [raw]);
  const filled = !!field?.filled;

  const unlock = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await reveal(fieldId);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="spec panel anim-fade-up" style={{ animationDelay: "60ms" }}>
      <div className="spec-head">
        <div className="spec-head-text">
          <div className="spec-title">
            <ShieldCheck size={16} />
            密码保险箱
          </div>
          <p className="spec-desc">
            这一栏是整个保险库里最敏感的内容，属于<strong>高敏感</strong>字段。查看前需要再次输入主密码，并且 25 秒后自动重新上锁。
          </p>
        </div>
        <div className="spec-head-actions">
          {!items && (
            <button className="btn btn-primary btn-sm" onClick={() => void unlock()} disabled={busy}>
              {busy ? <LoaderCircle size={15} className="spin" /> : <Lock size={15} />}
              解锁查看凭证
            </button>
          )}
          <button className="btn btn-sm" onClick={() => onEdit(fieldId)}>
            <Plus size={15} />
            {filled ? "管理凭证" : "添加凭证"}
          </button>
        </div>
      </div>

      {!items ? (
        filled ? (
          <div className="spec-locked faint">
            <Lock size={14} />
            已加密保存，点上面的「解锁查看凭证」查看内容
          </div>
        ) : (
          <div className="spec-empty">
            <div className="faint">还没有任何凭证。</div>
            <button className="btn btn-sm btn-dashed" onClick={() => onEdit(fieldId)}>
              <Plus size={14} /> 添加第一条凭证
            </button>
          </div>
        )
      ) : items.length === 0 ? (
        <div className="spec-empty">
          <div className="faint">还没有任何凭证。</div>
          <button className="btn btn-sm btn-dashed" onClick={() => onEdit(fieldId)}>
            <Plus size={14} /> 添加第一条凭证
          </button>
        </div>
      ) : (
        <div className="cred-grid">
          {items.map((o, i) => {
            const pw = str(o.password);
            const service = str(o.service) || str(o.name) || "（未命名）";
            return (
              <article key={i} className="cred-card anim-fade-up" style={{ animationDelay: `${Math.min(i, 8) * 34}ms` }}>
                <header className="cred-head">
                  <div className="grow">
                    <div className="cred-service truncate" title={service}>
                      {service}
                    </div>
                    {str(o.url) && <div className="cred-url truncate faint">{str(o.url)}</div>}
                  </div>
                  <button className="icon-btn" title="编辑这一栏" onClick={() => onEdit(fieldId)}>
                    <Pencil size={15} />
                  </button>
                </header>

                {str(o.username) && (
                  <div className="cred-row">
                    <span className="cred-k">账号</span>
                    <span className="cred-v mono truncate selectable">{str(o.username)}</span>
                    <button className="icon-btn cred-btn" title="复制账号" onClick={() => void copy(str(o.username), "账号")}>
                      <Copy size={13} />
                    </button>
                  </div>
                )}

                <div className="cred-row">
                  <span className="cred-k">密码</span>
                  <span className="cred-v mono cred-pw selectable">{shown[i] ? pw || "（空）" : "••••••••"}</span>
                  <button
                    className="icon-btn cred-btn"
                    title={shown[i] ? "隐藏" : "显示"}
                    onClick={() => setShown((s) => ({ ...s, [i]: !s[i] }))}
                  >
                    {shown[i] ? <EyeOff size={13} /> : <Eye size={13} />}
                  </button>
                  <button
                    className="icon-btn cred-btn"
                    title="复制密码"
                    onClick={() => void copy(pw, "密码")}
                    disabled={!pw}
                  >
                    <Copy size={13} />
                  </button>
                </div>

                {str(o.note) && <div className="cred-note faint">{str(o.note)}</div>}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

/* ---------------- reminders ---------------- */

function RemindersView({
  fieldId,
  field,
  onEdit,
}: {
  fieldId: string;
  field?: FieldView;
  onEdit: (id: string) => void;
}) {
  const items = useMemo(() => {
    const rows = asArr(field?.value).map((it, idx) => {
      const o = asRec(it);
      const date = str(o.date);
      return { key: idx, name: str(o.name) || "到期事项", date, note: str(o.note), days: daysUntil(date) };
    });
    return rows.sort((a, b) => (a.days ?? 99999) - (b.days ?? 99999));
  }, [field?.value]);

  return (
    <section className="spec panel anim-fade-up" style={{ animationDelay: "60ms" }}>
      <div className="spec-head">
        <div className="spec-head-text">
          <div className="spec-title">
            <BellRing size={16} />
            到期时间线
          </div>
          <p className="spec-desc">按日期排好序，快到期的排在前面。租约与设备保修到期也会出现在总览页的提醒卡里。</p>
        </div>
        <div className="spec-head-actions">
          <button className="btn btn-sm" onClick={() => onEdit(fieldId)}>
            <Plus size={15} />
            {items.length ? "管理提醒" : "添加提醒"}
          </button>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="spec-empty">
          <div className="faint">还没有登记任何到期事项。</div>
          <button className="btn btn-sm btn-dashed" onClick={() => onEdit(fieldId)}>
            <Plus size={14} /> 添加第一条提醒
          </button>
        </div>
      ) : (
        <ol className="tl">
          {items.map((it, i) => {
            const tone =
              it.days === null ? "none" : it.days < 0 ? "past" : it.days <= 7 ? "hot" : it.days <= 30 ? "warm" : "calm";
            return (
              <li key={it.key} className="tl-item anim-fade-up" style={{ animationDelay: `${Math.min(i, 10) * 30}ms` }}>
                <span className={"tl-dot " + tone} />
                <div className="tl-body">
                  <div className="tl-row">
                    <span className="tl-name truncate">{it.name}</span>
                    <span className="tl-date mono faint">{it.date || "—"}</span>
                    <span className={"tl-days " + tone}>{daysLabel(it.days)}</span>
                  </div>
                  {it.note && <div className="tl-note faint">{it.note}</div>}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function daysLabel(days: number | null): string {
  if (days === null) return "无日期";
  if (days < 0) return `已过期 ${Math.abs(days)} 天`;
  if (days === 0) return "就是今天";
  return `${days} 天后`;
}

/* ---------------- documents ---------------- */

interface DocFile extends AnyRec {
  name?: string;
  fileId?: string;
  size?: number;
  addedAt?: string;
  note?: string;
}

function DocumentsView({
  fieldId,
  field,
  onEdit,
}: {
  fieldId: string;
  field?: FieldView;
  onEdit: (id: string) => void;
}) {
  const { revealed, reveal, saveField, toast } = useApp();
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const filled = !!field?.filled;
  const raw = revealed[fieldId];
  const files = useMemo<DocFile[] | null>(
    () => (Array.isArray(raw) ? raw.map((x) => asRec(x) as DocFile) : filled ? null : []),
    [raw, filled],
  );

  const load = async () => {
    if (loading) return;
    setLoading(true);
    try {
      await reveal(fieldId);
    } finally {
      setLoading(false);
    }
  };

  /** Current list, decrypting on demand. */
  const currentList = async (): Promise<DocFile[]> => {
    const already = revealed[fieldId];
    if (Array.isArray(already)) return already.map((x) => asRec(x) as DocFile);
    if (!filled) return [];
    const v = await reveal(fieldId);
    return Array.isArray(v) ? v.map((x) => asRec(x) as DocFile) : [];
  };

  const persist = async (next: DocFile[], message: string) => {
    const ok = await saveField(fieldId, next, "user");
    if (ok) {
      toast(message, "success");
      if (next.length > 0) await reveal(fieldId);
    }
  };

  const onPick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || busy) return;
    setBusy(true);
    try {
      const b64 = await readFileAsB64(file);
      const info = await Data.saveAttachment(file.name, b64);
      const list = await currentList();
      const next: DocFile[] = [
        ...list,
        { name: info.name, fileId: info.fileId, size: info.size, addedAt: new Date().toISOString(), note: "" },
      ];
      await persist(next, "已加密保存附件");
    } catch (err) {
      toast(friendlyError(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const download = async (f: DocFile) => {
    const id = str(f.fileId);
    if (!id) return;
    try {
      const blob = await Data.readAttachment(id);
      downloadB64(blob.name || str(f.name) || "attachment", blob.dataB64);
    } catch (err) {
      toast(friendlyError(err), "error");
    }
  };

  const remove = async (f: DocFile, idx: number) => {
    const id = str(f.fileId);
    if (id) {
      try {
        await Data.deleteAttachment(id);
      } catch (err) {
        toast(friendlyError(err), "error");
      }
    }
    const list = await currentList();
    const next = list.filter((_, i) => i !== idx);
    await persist(next, "已删除附件");
  };

  return (
    <section className="spec panel anim-fade-up" style={{ animationDelay: "60ms" }}>
      <div className="spec-head">
        <div className="spec-head-text">
          <div className="spec-title">
            <Paperclip size={16} />
            证件与附件
          </div>
          <p className="spec-desc">
            文件本身会单独加密后存在本机（单个最大 20 MB），这里只记录清单。文件名、大小和备注保存在「附件文件」这个敏感字段里。
          </p>
        </div>
        <div className="spec-head-actions">
          <input ref={inputRef} type="file" className="doc-input" onChange={(e) => void onPick(e)} />
          <button className="btn btn-primary btn-sm" onClick={() => inputRef.current?.click()} disabled={busy}>
            {busy ? <LoaderCircle size={15} className="spin" /> : <Upload size={15} />}
            上传文件
          </button>
        </div>
      </div>

      {files === null ? (
        <div className="spec-empty">
          <div className="faint">附件清单是敏感字段，需要解密一次才能显示。</div>
          <button className="btn btn-sm btn-dashed" onClick={() => void load()} disabled={loading}>
            {loading ? <LoaderCircle size={14} className="spin" /> : <Eye size={14} />}
            点击加载附件列表
          </button>
        </div>
      ) : files.length === 0 ? (
        <div className="spec-empty">
          <div className="faint">还没有上传任何附件。</div>
          <button className="btn btn-sm btn-dashed" onClick={() => inputRef.current?.click()} disabled={busy}>
            <Upload size={14} /> 上传第一个文件
          </button>
        </div>
      ) : (
        <div className="doc-grid">
          {files.map((f, i) => (
            <article
              key={`${str(f.fileId)}-${i}`}
              className="doc-card anim-fade-up"
              style={{ animationDelay: `${Math.min(i, 8) * 34}ms` }}
            >
              <div className="doc-icon">
                <FileText size={20} />
              </div>
              <div className="doc-body">
                <div className="doc-name truncate" title={str(f.name)}>
                  {str(f.name) || "未命名文件"}
                </div>
                <div className="doc-meta faint">
                  <span>{humanSize(Number(f.size) || 0)}</span>
                  {str(f.addedAt) && <span>· {formatDate(str(f.addedAt))}</span>}
                </div>
                {str(f.note) && <div className="doc-note faint line-clamp-2">{str(f.note)}</div>}
              </div>
              <div className="doc-actions">
                <button className="icon-btn" title="下载" onClick={() => void download(f)}>
                  <Download size={15} />
                </button>
                <button className="icon-btn" title="编辑清单" onClick={() => onEdit(fieldId)}>
                  <Pencil size={15} />
                </button>
                <button className="icon-btn doc-del" title="删除" onClick={() => void remove(f, i)}>
                  <Trash2 size={15} />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

/* ---------------- add custom field modal ---------------- */

function AddFieldModal({
  open,
  categoryId,
  onClose,
  onAdded,
}: {
  open: boolean;
  categoryId: string;
  onClose: () => void;
  onAdded: () => void;
}) {
  const { toast } = useApp();
  const [label, setLabel] = useState("");
  const [type, setType] = useState("string");
  const [tier, setTier] = useState("internal");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setLabel("");
      setType("string");
      setTier("internal");
      setBusy(false);
    }
  }, [open]);

  const submit = async () => {
    const name = label.trim();
    if (!name || busy) {
      if (!name) toast("请填写字段名称", "error");
      return;
    }
    setBusy(true);
    try {
      await Data.addCustomField(categoryId, name, type, tier);
      onAdded();
      onClose();
    } catch (e) {
      toast(friendlyError(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="添加自定义字段"
      width={440}
      footer={
        <>
          <span className="grow" />
          <button className="btn" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button className="btn btn-primary" onClick={() => void submit()} disabled={busy || !label.trim()}>
            {busy ? <LoaderCircle size={16} className="spin" /> : <Check size={16} />}
            添加
          </button>
        </>
      }
    >
      <div className="addf">
        <label className="addf-field">
          <span className="label">字段名称</span>
          <input
            className="input"
            value={label}
            autoFocus
            placeholder="例如：跑步成绩"
            onChange={(e) => setLabel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void submit();
            }}
          />
        </label>
        <div className="addf-row">
          <label className="addf-field">
            <span className="label">类型</span>
            <select className="select" value={type} onChange={(e) => setType(e.target.value)}>
              {FIELD_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <label className="addf-field">
            <span className="label">敏感级别</span>
            <select className="select" value={tier} onChange={(e) => setTier(e.target.value)}>
              {FIELD_TIERS.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="addf-hint faint">
          敏感与高敏感字段不会在总览页或 AI 上下文里以明文出现；高敏感字段每次查看都需要再次输入主密码。
        </div>
      </div>
    </Modal>
  );
}
