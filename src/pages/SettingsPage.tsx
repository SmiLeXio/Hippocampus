import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import {
  AlertTriangle,
  Check,
  Download,
  FileJson,
  FolderKey,
  HardDriveDownload,
  Info as InfoIcon,
  KeyRound,
  LoaderCircle,
  Monitor,
  Moon,
  Palette,
  Save,
  ShieldCheck,
  Sparkles,
  Sun,
  Upload,
  X,
} from "lucide-react";
import "./SettingsPage.css";
import { AI, AppInfo, Data, ERR, Vault, downloadB64, friendlyError, hasCode, readFileAsB64 } from "../lib/api";
import type { AIConfigView, AppInfoView, ProviderInfo, Settings } from "../lib/api";
import { useApp } from "../store";
import { applyTheme, getThemePref, type ThemePref } from "../lib/theme";
import { ConfirmModal, Modal, Switch } from "../components/ui";
import { RecoveryCodeCard } from "../components/RecoveryCodeCard";

export function SettingsPage() {
  return (
    <div className="set-page">
      <ThemeSection />
      <SecuritySection />
      <PasswordSection />
      <AISection />
      <BackupSection />
      <AboutSection />
    </div>
  );
}

/* ---------------- appearance ---------------- */

const THEMES: { value: ThemePref; label: string; icon: typeof Sun }[] = [
  { value: "dark", label: "深色", icon: Moon },
  { value: "light", label: "浅色", icon: Sun },
  { value: "system", label: "跟随系统", icon: Monitor },
];

function ThemeSection() {
  const [pref, setPref] = useState<ThemePref>(() => getThemePref());

  const pick = (next: ThemePref) => {
    setPref(next);
    applyTheme(next);
  };

  return (
    <Section icon={<Palette size={16} />} title="外观" desc="换一个看起来舒服的底色。选择记在本机，下次打开还是它。">
      <div className="theme-row">
        {THEMES.map((t) => {
          const Icon = t.icon;
          const active = pref === t.value;
          return (
            <button key={t.value} className={"theme-opt" + (active ? " active" : "")} onClick={() => pick(t.value)}>
              <span className="theme-swatch" data-preview={t.value}>
                <Icon size={18} />
              </span>
              <span className="theme-label">{t.label}</span>
              {active && (
                <span className="theme-check">
                  <Check size={13} />
                </span>
              )}
            </button>
          );
        })}
      </div>
      <p className="set-note faint">
        「跟随系统」会跟着系统的深浅色设置切换；切换主题只影响界面配色，不改动任何数据。
      </p>
    </Section>
  );
}

/* ---------------- security ---------------- */

const AUTO_LOCK_OPTIONS = [
  { value: 1, label: "1 分钟" },
  { value: 5, label: "5 分钟" },
  { value: 10, label: "10 分钟" },
  { value: 15, label: "15 分钟" },
  { value: 30, label: "30 分钟" },
  { value: 60, label: "60 分钟" },
  { value: 0, label: "永不" },
];

function clampInt(v: number, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-row-text">
        <div className="set-row-label">{label}</div>
        {hint && <div className="set-row-hint faint">{hint}</div>}
      </div>
      <div className="set-row-ctl">{children}</div>
    </div>
  );
}

function SecuritySection() {
  const { settings, updateSettings, toast } = useApp();
  const [draft, setDraft] = useState<Settings>(settings);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(settings);

  const save = async () => {
    if (saving) return;
    setSaving(true);
    const next: Settings = {
      ...draft,
      clearClipboardSeconds: clampInt(draft.clearClipboardSeconds, 0, 600, 30),
      highRevealTTLSeconds: clampInt(draft.highRevealTTLSeconds, 15, 300, 120),
    };
    setDraft(next);
    await updateSettings(next);
    setSaving(false);
    toast("设置已保存", "success");
  };

  return (
    <Section icon={<ShieldCheck size={16} />} title="安全" desc="保险库什么时候自动上锁、复制出去的内容留多久。">
      <div className="set-rows">
        <Row label="自动锁定" hint="闲置多久后自动锁定，并清空内存里的密钥。">
          <select
            className="select set-select"
            value={draft.autoLockMinutes}
            onChange={(e) => setDraft({ ...draft, autoLockMinutes: Number(e.target.value) })}
          >
            {AUTO_LOCK_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Row>

        <Row label="切到后台立即锁定" hint="窗口切到后台时马上上锁。公用电脑上建议打开。">
          <Switch
            checked={draft.lockOnBlur}
            onChange={(next) => setDraft({ ...draft, lockOnBlur: next })}
            label="切到后台立即锁定"
          />
        </Row>

        <Row label="复制后清空剪贴板" hint="复制密码等内容后，多少秒把剪贴板清掉（0 表示不清空）。">
          <div className="set-num">
            <input
              className="input set-num-input"
              type="number"
              min={0}
              max={600}
              value={draft.clearClipboardSeconds}
              onChange={(e) => setDraft({ ...draft, clearClipboardSeconds: Number(e.target.value) })}
            />
            <span className="set-num-unit faint">秒</span>
          </div>
        </Row>

        <Row label="高敏感二次验证有效期" hint="验证主密码后，多久之内可以查看高敏感字段。范围 15–300 秒。">
          <div className="set-num">
            <input
              className="input set-num-input"
              type="number"
              min={15}
              max={300}
              value={draft.highRevealTTLSeconds}
              onChange={(e) => setDraft({ ...draft, highRevealTTLSeconds: Number(e.target.value) })}
            />
            <span className="set-num-unit faint">秒</span>
          </div>
        </Row>
      </div>

      <div className="set-actions">
        <button className="btn btn-primary" onClick={() => void save()} disabled={saving || !dirty}>
          {saving ? <LoaderCircle size={16} className="spin" /> : <Save size={16} />}
          保存设置
        </button>
        {dirty ? (
          <button className="btn btn-ghost" onClick={() => setDraft(settings)} disabled={saving}>
            还原
          </button>
        ) : (
          <span className="faint set-saved-hint">没有未保存的改动</span>
        )}
      </div>
    </Section>
  );
}

/* ---------------- change master password ---------------- */

function PasswordSection() {
  const { toast } = useApp();
  const [oldPw, setOldPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [newPw2, setNewPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [recovery, setRecovery] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const submit = async () => {
    if (busy) return;
    if (!oldPw) {
      setError("请输入当前主密码");
      return;
    }
    if (newPw.length < 8) {
      setError("新密码至少 8 位");
      return;
    }
    if (newPw !== newPw2) {
      setError("两次输入的新密码不一致");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const code = await Vault.changePassword(oldPw, newPw);
      setOldPw("");
      setNewPw("");
      setNewPw2("");
      setSaved(false);
      setRecovery(code);
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  const closeRecovery = () => {
    if (!saved) {
      toast("请先确认已抄写恢复码，它只显示这一次", "error");
      return;
    }
    setRecovery(null);
    setSaved(false);
  };

  return (
    <Section icon={<KeyRound size={16} />} title="修改主密码" desc="改完之后旧的恢复码立刻失效，系统会给你一个新的。">
      <div className="set-field-grid">
        <label className="set-field">
          <span className="label">当前主密码</span>
          <input
            className="input"
            type="password"
            value={oldPw}
            autoComplete="current-password"
            onChange={(e) => {
              setOldPw(e.target.value);
              if (error) setError("");
            }}
          />
        </label>
        <label className="set-field">
          <span className="label">新主密码</span>
          <input
            className="input"
            type="password"
            value={newPw}
            autoComplete="new-password"
            placeholder="至少 8 位"
            onChange={(e) => {
              setNewPw(e.target.value);
              if (error) setError("");
            }}
          />
        </label>
        <label className="set-field">
          <span className="label">确认新主密码</span>
          <input
            className="input"
            type="password"
            value={newPw2}
            autoComplete="new-password"
            onChange={(e) => {
              setNewPw2(e.target.value);
              if (error) setError("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") void submit();
            }}
          />
        </label>
      </div>

      {error && <div className="set-error">{error}</div>}

      <div className="set-actions">
        <button className="btn btn-primary" onClick={() => void submit()} disabled={busy || !oldPw || !newPw}>
          {busy ? <LoaderCircle size={16} className="spin" /> : <KeyRound size={16} />}
          修改主密码
        </button>
      </div>

      <Modal
        open={!!recovery}
        onClose={closeRecovery}
        title="新的恢复码"
        width={480}
        footer={
          <>
            <span className="grow" />
            <button className="btn btn-primary" onClick={closeRecovery} disabled={!saved}>
              我已保存，关闭
            </button>
          </>
        }
      >
        <p className="set-modal-text">
          主密码已更新。这是<strong>新的恢复码</strong>，旧的恢复码已经失效，而且它只显示这一次。
        </p>
        {recovery && <RecoveryCodeCard code={recovery} confirmed={saved} onConfirmChange={setSaved} />}
      </Modal>
    </Section>
  );
}

/* ---------------- AI assistant ---------------- */

function AISection() {
  const { toast } = useApp();
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [cfg, setCfg] = useState<AIConfigView | null>(null);
  const [provider, setProvider] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [clearing, setClearing] = useState(false);

  const reloadConfig = async () => {
    const conf = await AI.config();
    setCfg(conf);
    setProvider(conf.provider || "");
    setBaseUrl(conf.baseUrl || "");
    setModel(conf.model || "");
    return conf;
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [provs, conf] = await Promise.all([AI.providers(), AI.config()]);
        if (cancelled) return;
        const list = provs ?? [];
        setProviders(list);
        setCfg(conf);
        const first = list.find((p) => p.id === conf.provider) ?? list[0];
        setProvider(conf.provider || first?.id || "");
        setBaseUrl(conf.baseUrl || first?.defaultBase || "");
        setModel(conf.model || first?.defaultModel || "");
      } catch (e) {
        if (!cancelled) toast(friendlyError(e), "error");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [toast]);

  const current = providers.find((p) => p.id === provider);

  const onProviderChange = (nextId: string) => {
    const oldP = providers.find((p) => p.id === provider);
    const newP = providers.find((p) => p.id === nextId);
    setProvider(nextId);
    if (!newP) return;
    if (!baseUrl.trim() || baseUrl === oldP?.defaultBase) setBaseUrl(newP.defaultBase);
    if (!model.trim() || model === oldP?.defaultModel) setModel(newP.defaultModel);
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await AI.setConfig(provider, baseUrl.trim(), model.trim(), apiKey.trim(), false);
      setApiKey("");
      await reloadConfig();
      toast("AI 配置已保存", "success");
    } catch (e) {
      toast(friendlyError(e), "error");
    } finally {
      setSaving(false);
    }
  };

  const clearKey = async () => {
    if (clearing) return;
    setClearing(true);
    try {
      await AI.setConfig(provider, baseUrl.trim(), model.trim(), "", true);
      await reloadConfig();
      toast("已清除 API Key", "success");
    } catch (e) {
      toast(friendlyError(e), "error");
    } finally {
      setClearing(false);
    }
  };

  const test = async () => {
    if (testing) return;
    setTesting(true);
    try {
      const reply = await AI.test();
      const said = (reply || "").trim().slice(0, 40);
      toast(said ? `连接成功：${said}` : "连接成功", "success");
    } catch (e) {
      toast(friendlyError(e), "error");
    } finally {
      setTesting(false);
    }
  };

  return (
    <Section
      icon={<Sparkles size={16} />}
      title="AI 助手"
      desc="配置好后，在总览页说一句话，AI 就能把信息整理成字段更新，确认后才写入。"
    >
      {loading ? (
        <div className="set-loading">
          <LoaderCircle size={16} className="spin" /> 正在读取配置…
        </div>
      ) : (
        <>
          <div className="set-field-grid">
            <label className="set-field">
              <span className="label">服务商</span>
              <select className="select" value={provider} onChange={(e) => onProviderChange(e.target.value)}>
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="set-field">
              <span className="label">Base URL</span>
              <input
                className="input mono"
                value={baseUrl}
                spellCheck={false}
                placeholder={current?.defaultBase ?? "https://api.example.com/v1"}
                onChange={(e) => setBaseUrl(e.target.value)}
              />
            </label>
            <label className="set-field">
              <span className="label">模型名</span>
              <input
                className="input mono"
                value={model}
                spellCheck={false}
                placeholder={current?.defaultModel ?? "model-name"}
                onChange={(e) => setModel(e.target.value)}
              />
            </label>

            <label className="set-field set-field-wide">
              <span className="label">API Key</span>
              <div className="set-key-row">
                <input
                  className="input mono"
                  type="password"
                  value={apiKey}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={cfg?.hasKey ? "已配置，留空则保持不变" : "粘贴你的 API Key"}
                  onChange={(e) => setApiKey(e.target.value)}
                />
                {cfg?.hasKey && (
                  <button className="btn btn-sm btn-ghost set-key-clear" onClick={() => void clearKey()} disabled={clearing}>
                    {clearing ? <LoaderCircle size={14} className="spin" /> : <X size={14} />}
                    清除 Key
                  </button>
                )}
              </div>
              {cfg?.hasKey && <div className="set-field-hint faint">已经保存了一个 Key，它不会显示出来。</div>}
            </label>
          </div>

          {current?.hint && <p className="set-note faint">{current.hint}</p>}

          <div className="set-actions">
            <button className="btn btn-primary" onClick={() => void save()} disabled={saving}>
              {saving ? <LoaderCircle size={16} className="spin" /> : <Save size={16} />}
              保存
            </button>
            <button className="btn" onClick={() => void test()} disabled={testing}>
              {testing ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}
              测试连接
            </button>
          </div>

          <div className="set-privacy">
            <InfoIcon size={15} />
            <div>
              发送给 AI 前，<strong>sensitive / highly_sensitive</strong> 字段会被替换成占位符 <code>«F:id»</code>
              ，AI 看不到真实值，只能看到字段名和非敏感内容。AI 想写入任何字段时，都会先给你确认 diff，你点了才会保存。
            </div>
          </div>
        </>
      )}
    </Section>
  );
}

/* ---------------- backup & export ---------------- */

function BackupSection() {
  const { toast, requestReauth } = useApp();
  const fileRef = useRef<HTMLInputElement>(null);

  const [bakPw, setBakPw] = useState("");
  const [exportBusy, setExportBusy] = useState(false);

  const [importName, setImportName] = useState("");
  const [importB64, setImportB64] = useState("");
  const [importPw, setImportPw] = useState("");
  const [importConfirm, setImportConfirm] = useState(false);
  const [importBusy, setImportBusy] = useState(false);

  const [plainOpen, setPlainOpen] = useState(false);
  const [plainPw, setPlainPw] = useState("");
  const [plainBusy, setPlainBusy] = useState(false);

  const exportEncrypted = async () => {
    if (exportBusy) return;
    if (bakPw.length < 6) {
      toast("备份密码至少 6 位", "error");
      return;
    }
    setExportBusy(true);
    try {
      const blob = await Data.exportBackup(bakPw);
      downloadB64(blob.filename || "hippocampus.hbackup", blob.dataB64, "application/json");
      toast("加密备份已导出", "success");
      setBakPw("");
    } catch (e) {
      toast(friendlyError(e), "error");
    } finally {
      setExportBusy(false);
    }
  };

  const pickImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const b64 = await readFileAsB64(file);
      setImportB64(b64);
      setImportName(file.name);
      setImportPw("");
      toast(`已读取 ${file.name}，输入备份密码后确认导入`, "info");
    } catch (err) {
      toast(friendlyError(err), "error");
    }
  };

  const doImport = async () => {
    if (importBusy) return;
    if (!importB64) return;
    if (!importPw) {
      toast("请输入备份密码", "error");
      return;
    }
    setImportBusy(true);
    try {
      await Data.importBackup(importB64, importPw);
      toast("导入完成，正在重新加载…", "success");
      window.setTimeout(() => window.location.reload(), 700);
    } catch (e) {
      toast(friendlyError(e), "error");
      setImportConfirm(false);
    } finally {
      setImportBusy(false);
    }
  };

  const startPlain = async () => {
    const ok = await requestReauth();
    if (!ok) return;
    setPlainPw("");
    setPlainOpen(true);
  };

  const doPlain = async () => {
    if (plainBusy) return;
    if (!plainPw) {
      toast("请输入当前主密码", "error");
      return;
    }
    setPlainBusy(true);
    try {
      const blob = await Data.exportPlain(plainPw);
      downloadB64(blob.filename || "hippocampus-plain.json", blob.dataB64, "application/json");
      toast("明文备份已导出，请立刻妥善保管", "success");
      setPlainOpen(false);
      setPlainPw("");
    } catch (e) {
      if (hasCode(e, ERR.reauth)) {
        toast("高敏感字段要求重新验证身份，请再点一次「导出明文 JSON」", "error");
        setPlainOpen(false);
      } else {
        toast(friendlyError(e), "error");
      }
    } finally {
      setPlainBusy(false);
    }
  };

  return (
    <Section
      icon={<HardDriveDownload size={16} />}
      title="备份与导出"
      desc="备份文件存到哪儿由你决定——这里只负责生成，不会上传到任何地方。"
    >
      <div className="set-backup-grid">
        <div className="bak-card">
          <div className="bak-title">
            <FolderKey size={15} />
            导出加密备份
          </div>
          <p className="bak-desc faint">把整个保险库打包成一个 .hbackup 文件，用你下面设定的密码重新加密。</p>
          <div className="bak-row">
            <input
              className="input"
              type="password"
              value={bakPw}
              autoComplete="new-password"
              placeholder="备份密码（至少 6 位）"
              onChange={(e) => setBakPw(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void exportEncrypted();
              }}
            />
            <button className="btn btn-primary" onClick={() => void exportEncrypted()} disabled={exportBusy}>
              {exportBusy ? <LoaderCircle size={16} className="spin" /> : <Download size={16} />}
              导出
            </button>
          </div>
        </div>

        <div className="bak-card">
          <div className="bak-title">
            <Upload size={15} />
            导入备份
          </div>
          <p className="bak-desc faint">
            从 .hbackup 文件恢复。导入会<strong>覆盖当前保险库</strong>，完成后回到锁定状态。
          </p>
          <input ref={fileRef} type="file" accept=".hbackup,.json" className="doc-input" onChange={(e) => void pickImport(e)} />
          <div className="bak-row">
            <button className="btn" onClick={() => fileRef.current?.click()}>
              <Upload size={16} />
              选择 .hbackup 文件
            </button>
            <span className="bak-file truncate faint">{importName || "还没有选择文件"}</span>
          </div>
          {importB64 && (
            <div className="bak-row bak-row-confirm">
              <input
                className="input"
                type="password"
                value={importPw}
                autoComplete="off"
                placeholder="备份密码"
                onChange={(e) => setImportPw(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") setImportConfirm(true);
                }}
              />
              <button className="btn btn-danger" onClick={() => setImportConfirm(true)} disabled={!importPw}>
                导入并覆盖
              </button>
            </div>
          )}
        </div>

        <div className="bak-card bak-card-wide">
          <div className="bak-title">
            <FileJson size={15} />
            导出明文 JSON
          </div>
          <p className="bak-desc faint">
            把当前所有字段导出成<strong>没有加密</strong>的 JSON，方便你自己做统计或迁移。任何人拿到这个文件都能看到全部内容。
          </p>
          <div className="bak-row">
            <button className="btn btn-danger" onClick={() => void startPlain()}>
              <AlertTriangle size={16} />
              导出明文 JSON
            </button>
            <span className="bak-warn faint">会先验证主密码，然后还要再确认一次。</span>
          </div>
        </div>
      </div>

      <ConfirmModal
        open={importConfirm}
        title="确认导入备份"
        danger
        busy={importBusy}
        confirmText="覆盖并导入"
        message={
          <div className="set-confirm-msg">
            <div>
              导入 <strong className="mono">{importName}</strong> 会<strong>覆盖当前保险库里的全部内容</strong>
              ，现有数据不会保留。
            </div>
            <div className="set-confirm-sub">导入完成后会回到锁定状态，用备份里的主密码解锁。</div>
          </div>
        }
        onConfirm={() => void doImport()}
        onCancel={() => setImportConfirm(false)}
      />

      <Modal
        open={plainOpen}
        onClose={() => setPlainOpen(false)}
        title="导出明文 JSON"
        width={460}
        footer={
          <>
            <span className="grow" />
            <button className="btn" onClick={() => setPlainOpen(false)} disabled={plainBusy}>
              取消
            </button>
            <button className="btn btn-danger" onClick={() => void doPlain()} disabled={plainBusy || !plainPw}>
              {plainBusy ? <LoaderCircle size={16} className="spin" /> : <AlertTriangle size={16} />}
              我明白，导出明文
            </button>
          </>
        }
      >
        <div className="set-plain">
          <div className="set-plain-warn">
            <AlertTriangle size={16} />
            <div>
              导出的 JSON <strong>完全没有加密</strong>，包括高敏感字段在内的一切都是明文。请存到只有你能看到的地方，用完就删掉。
            </div>
          </div>
          <label className="set-field">
            <span className="label">输入当前主密码确认</span>
            <input
              className="input"
              type="password"
              value={plainPw}
              autoFocus
              autoComplete="current-password"
              onChange={(e) => setPlainPw(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void doPlain();
              }}
            />
          </label>
        </div>
      </Modal>
    </Section>
  );
}

/* ---------------- about ---------------- */

function AboutRow({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div className="about-row">
      <span className="about-k faint">{k}</span>
      <span className={"about-v selectable" + (mono ? " mono" : "")} title={v}>
        {v}
      </span>
    </div>
  );
}

function AboutSection() {
  const [info, setInfo] = useState<AppInfoView | null>(null);

  useEffect(() => {
    let cancelled = false;
    AppInfo.info()
      .then((i) => {
        if (!cancelled) setInfo(i);
      })
      .catch(() => {
        /* 读不到环境信息不影响使用 */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const modeLabel = !info ? "—" : info.mode === "desktop" ? "桌面版" : "网页版";

  return (
    <Section icon={<InfoIcon size={16} />} title="关于" desc="这个保险库跑在哪儿、版本是多少。">
      <div className="about-grid">
        <AboutRow k="版本" v={info?.appVersion || "—"} mono />
        <AboutRow k="运行方式" v={modeLabel} />
        <AboutRow k="操作系统" v={info ? `${info.os} ${info.arch}` : "—"} />
        <AboutRow k="数据目录" v={info?.dataDir || "—"} mono />
      </div>
      <p className="set-note faint">
        所有加密都在本机完成：主密码只用于派生出加密密钥，密钥只待在当前进程的内存里，锁定后立刻清空。
        没有你的允许，任何字段都不会离开这台电脑。
      </p>
    </Section>
  );
}

/* ---------------- layout helpers ---------------- */

function Section({
  icon,
  title,
  desc,
  children,
}: {
  icon: ReactNode;
  title: string;
  desc?: string;
  children: ReactNode;
}) {
  return (
    <section className="set-card panel anim-fade-up">
      <header className="set-card-head">
        <div className="set-card-title">
          <span className="set-card-icon">{icon}</span>
          {title}
        </div>
        {desc && <p className="set-card-desc faint">{desc}</p>}
      </header>
      <div className="set-card-body">{children}</div>
    </section>
  );
}
