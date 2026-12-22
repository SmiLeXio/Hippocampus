import { useState } from "react";
import { Copy, Check, ShieldAlert } from "lucide-react";
import { copySecret } from "../lib/api";
import "./RecoveryCodeCard.css";

/**
 * Shows a recovery code (grouped, monospace) with a copy button and the
 * "only shown once" warning. Used by the setup flow, the lock-screen reset
 * flow and the change-password modal.
 */
export function RecoveryCodeCard({
  code,
  confirmed,
  onConfirmChange,
}: {
  code: string;
  confirmed: boolean;
  onConfirmChange: (next: boolean) => void;
}) {
  const [copied, setCopied] = useState(false);
  const groups = code.split("-").filter(Boolean);
  const list = groups.length > 1 ? groups : [code];

  const doCopy = async () => {
    const ok = await copySecret(code, 0);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div className="rc">
      <div className="rc-paper paper">
        <div className="rc-head">
          <ShieldAlert size={15} />
          <span>恢复码 · 只显示这一次</span>
          <button type="button" className="rc-copy" onClick={() => void doCopy()} title="复制恢复码">
            {copied ? <Check size={14} /> : <Copy size={14} />}
            <span>{copied ? "已复制" : "复制"}</span>
          </button>
        </div>
        <div className="rc-groups mono">
          {list.map((g, i) => (
            <span className="rc-group" key={i}>
              {g}
            </span>
          ))}
        </div>
        <div className="rc-note">
          忘记主密码时，这是唯一能找回数据的东西。抄在纸上，别拍照存在手机里。
        </div>
      </div>
      <label className={"rc-confirm" + (confirmed ? " " : "")}>
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(e) => onConfirmChange(e.target.checked)}
        />
        <span className="rc-box" aria-hidden />
        <span>我已抄写并妥善保存恢复码</span>
      </label>
    </div>
  );
}
