import { Vault, Data, AI, AppInfo } from "../mygo";

export { Vault, Data, AI, AppInfo };
export type {
  AIConfigView,
  AppInfoView,
  ApplyResult,
  AttachmentBlob,
  AttachmentInfo,
  BackupBlob,
  CategoryDef,
  ChatMessage,
  ChatResult,
  FieldDef,
  FieldView,
  HistoryView,
  Proposal,
  ProviderInfo,
  Settings,
  VaultStatus,
} from "../mygo";

/** Error text of anything thrown by a bound Go call. */
export function errText(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "string") return e;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}

/** True when a Go error message carries one of our sentinel codes. */
export function hasCode(e: unknown, code: string): boolean {
  return errText(e).includes(code);
}

export const ERR = {
  locked: "locked",
  reauth: "reauth_required",
  wrongPassword: "wrong_password",
  tooShort: "password_too_short",
  already: "already_initialized",
  notInit: "not_initialized",
  badRecovery: "bad_recovery_code",
  badBackup: "bad_backup_file",
  aiNotConfigured: "ai_not_configured",
  aiBaseURL: "ai_base_url_required",
  aiModel: "ai_model_required",
} as const;

/** Map Go sentinel errors to friendly Chinese messages. */
export function friendlyError(e: unknown): string {
  const t = errText(e);
  const map: [string, string][] = [
    ["wrong_password", "密码不正确"],
    ["password_too_short", "密码太短了（至少 8 位）"],
    ["reauth_required", "需要再次验证身份"],
    ["locked", "保险库已锁定，请重新解锁"],
    ["bad_recovery_code", "恢复码不正确"],
    ["bad_backup_file", "备份文件无效或已损坏"],
    ["already_initialized", "保险库已存在"],
    ["not_initialized", "还没有创建保险库"],
    ["ai_not_configured", "还没有配置 AI：请到「设置 → AI 助手」填入 API Key"],
    ["ai_base_url_required", "请填写 Base URL"],
    ["ai_model_required", "请填写模型名"],
    ["empty_message", "说点什么吧"],
    ["attachment_too_large", "附件超过 20MB 上限"],
  ];
  for (const [code, msg] of map) if (t.includes(code)) return msg;
  return t.replace(/^[A-Za-z]+\.[A-Za-z]+:\s*/, "") || "操作失败";
}

export function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToB64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

/** Trigger a browser download from base64 data. */
export function downloadB64(filename: string, b64: string, mime = "application/octet-stream") {
  const bytes = b64ToBytes(b64);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
}

export function readFileAsB64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(new Error("读取文件失败"));
    fr.onload = () => {
      const s = String(fr.result || "");
      const i = s.indexOf(",");
      resolve(i >= 0 ? s.slice(i + 1) : s);
    };
    fr.readAsDataURL(file);
  });
}

/** Copy to clipboard and clear it after `clearAfterSec` seconds. */
export async function copySecret(text: string, clearAfterSec: number): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    } catch {
      return false;
    }
  }
  if (clearAfterSec > 0) {
    window.setTimeout(() => {
      navigator.clipboard?.writeText("").catch(() => {});
    }, clearAfterSec * 1000);
  }
  return true;
}
