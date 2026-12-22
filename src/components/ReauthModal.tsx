import { useEffect, useRef, useState } from "react";
import { ShieldCheck, Eye, EyeOff, LoaderCircle } from "lucide-react";
import { useApp } from "../store";
import { Modal } from "./ui";

/** Modal that asks for the master password again to unlock highly_sensitive fields. */
export function ReauthModal() {
  const { reauthOpen, reauthError, submitReauth, cancelReauth, settings } = useApp();
  const [pw, setPw] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (reauthOpen) {
      setPw("");
      setShow(false);
      setBusy(false);
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [reauthOpen]);

  useEffect(() => {
    if (reauthError) setShake((n) => n + 1);
  }, [reauthError]);

  const submit = async () => {
    if (!pw || busy) return;
    setBusy(true);
    const ok = await submitReauth(pw);
    setBusy(false);
    if (!ok) setPw("");
  };

  return (
    <Modal open={reauthOpen} onClose={cancelReauth} width={430} title="再次验证身份">
      <div className="reauth">
        <div className="reauth-badge">
          <ShieldCheck size={26} />
        </div>
        <p className="reauth-text">
          这个字段属于<strong>高敏感</strong>信息。输入主密码确认身份后，{settings.highRevealTTLSeconds} 秒内可以查看和修改高敏感内容。
        </p>
        <div key={shake} className={"reauth-field" + (reauthError ? " anim-shake" : "")}>
          <input
            ref={inputRef}
            className="input"
            type={show ? "text" : "password"}
            placeholder="主密码"
            value={pw}
            autoComplete="off"
            onChange={(e) => setPw(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void submit();
            }}
          />
          <button type="button" className="icon-btn reauth-eye" onClick={() => setShow((v) => !v)} title={show ? "隐藏" : "显示"}>
            {show ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>
        {reauthError && <div className="reauth-error">{reauthError}</div>}
        <div className="reauth-actions">
          <button className="btn" onClick={cancelReauth} disabled={busy}>
            取消
          </button>
          <button className="btn btn-primary" onClick={() => void submit()} disabled={busy || !pw}>
            {busy ? <LoaderCircle size={16} className="spin" /> : null}
            验证
          </button>
        </div>
      </div>
    </Modal>
  );
}
