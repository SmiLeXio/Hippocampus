import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, LoaderCircle, LockKeyhole, ArrowLeft, ShieldCheck, LifeBuoy } from "lucide-react";
import "./LockScreen.css";
import { Vault, friendlyError } from "../lib/api";
import { RecoveryCodeCard } from "../components/RecoveryCodeCard";
import { passwordStrength } from "./SetupScreen";

type Mode = "unlock" | "reset" | "resetDone";

export function LockScreen({ onUnlocked }: { onUnlocked: () => void }) {
  const [mode, setMode] = useState<Mode>("unlock");

  // unlock state
  const [pw, setPw] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [shake, setShake] = useState(0);
  const pwRef = useRef<HTMLInputElement>(null);

  // reset state
  const [code, setCode] = useState("");
  const [newPw, setNewPw] = useState("");
  const [newPw2, setNewPw2] = useState("");
  const [resetError, setResetError] = useState("");
  const [resetShake, setResetShake] = useState(0);
  const [newRecovery, setNewRecovery] = useState("");
  const [saved, setSaved] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (mode === "unlock") pwRef.current?.focus();
    if (mode === "reset") codeRef.current?.focus();
  }, [mode]);

  useEffect(() => {
    if (shake > 0) pwRef.current?.focus();
  }, [shake]);

  useEffect(() => {
    if (resetShake > 0) codeRef.current?.focus();
  }, [resetShake]);

  const unlock = async () => {
    if (busy) return;
    if (!pw) {
      setError("请输入主密码");
      setShake((n) => n + 1);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await Vault.unlock(pw);
      setPw("");
      onUnlocked();
    } catch (e) {
      setError(friendlyError(e) || "密码不正确");
      setPw("");
      setShake((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    if (busy) return;
    if (!code.trim()) {
      setResetError("请输入恢复码");
      setResetShake((n) => n + 1);
      return;
    }
    if (newPw.length < 8) {
      setResetError("新密码至少 8 位");
      setResetShake((n) => n + 1);
      return;
    }
    if (newPw !== newPw2) {
      setResetError("两次输入的新密码不一致");
      setResetShake((n) => n + 1);
      return;
    }
    setBusy(true);
    setResetError("");
    try {
      const fresh = await Vault.resetWithRecovery(code.trim(), newPw);
      setNewRecovery(fresh);
      setCode("");
      setNewPw("");
      setNewPw2("");
      setMode("resetDone");
    } catch (e) {
      setResetError(friendlyError(e));
      setResetShake((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };

  const strength = passwordStrength(newPw);

  return (
    <div className="lock-page">
      <div className="lock-aurora" aria-hidden>
        <span className="lock-orb lock-orb-1" />
        <span className="lock-orb lock-orb-2" />
        <span className="lock-orb lock-orb-3" />
        <span className="lock-dust" />
      </div>

      <div className="lock-card anim-pop">
        <div className="lock-logo">
          <img src="/logo.png" alt="" draggable={false} />
        </div>

        {mode === "unlock" && (
          <>
            <h1 className="lock-title emboss">欢迎回来</h1>
            <p className="lock-sub">输入主密码，解封你的私人档案库</p>

            <div className={"lock-form" + (error ? " anim-shake" : "")} key={shake}>
              <div className="lock-input-wrap">
                <input
                  ref={pwRef}
                  className="input"
                  type={show ? "text" : "password"}
                  value={pw}
                  autoComplete="current-password"
                  spellCheck={false}
                  placeholder="主密码"
                  onChange={(e) => {
                    setPw(e.target.value);
                    if (error) setError("");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void unlock();
                  }}
                />
                <button
                  type="button"
                  className="icon-btn lock-eye"
                  title={show ? "隐藏" : "显示"}
                  onClick={() => setShow((v) => !v)}
                >
                  {show ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              {error && <div className="lock-error">{error}</div>}
            </div>

            <button className="btn btn-primary btn-lg btn-block lock-submit" disabled={busy || !pw} onClick={() => void unlock()}>
              {busy ? <LoaderCircle size={17} className="spin" /> : <LockKeyhole size={17} />}
              {busy ? "正在解锁…" : "解锁"}
            </button>

            <button
              className="lock-forgot"
              onClick={() => {
                setError("");
                setMode("reset");
              }}
            >
              <LifeBuoy size={14} />
              忘记主密码？用恢复码重置
            </button>
          </>
        )}

        {mode === "reset" && (
          <>
            <h1 className="lock-title emboss">用恢复码重置</h1>
            <p className="lock-sub">
              输入保险库创建时保存的恢复码，设置一个新的主密码。
              <br />
              重置后会生成一个全新的恢复码。
            </p>

            <div className={"lock-form" + (resetError ? " anim-shake" : "")} key={resetShake}>
              <label className="lock-field">
                <span className="label">恢复码</span>
                <input
                  ref={codeRef}
                  className="input mono"
                  type="text"
                  value={code}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="XXXX-XXXX-XXXX-XXXX"
                  onChange={(e) => {
                    setCode(e.target.value);
                    if (resetError) setResetError("");
                  }}
                />
              </label>

              <label className="lock-field">
                <span className="label">新主密码</span>
                <input
                  className="input"
                  type={show ? "text" : "password"}
                  value={newPw}
                  autoComplete="new-password"
                  spellCheck={false}
                  placeholder="至少 8 位"
                  onChange={(e) => {
                    setNewPw(e.target.value);
                    if (resetError) setResetError("");
                  }}
                />
              </label>

              {newPw && (
                <div className="lock-strength" data-score={strength.score}>
                  <span className={"lock-strength-label score-" + strength.score}>{strength.label}</span>
                  <span className="faint">{strength.hint}</span>
                </div>
              )}

              <label className="lock-field">
                <span className="label">确认新主密码</span>
                <input
                  className="input"
                  type={show ? "text" : "password"}
                  value={newPw2}
                  autoComplete="new-password"
                  spellCheck={false}
                  placeholder="再输入一次"
                  onChange={(e) => {
                    setNewPw2(e.target.value);
                    if (resetError) setResetError("");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void reset();
                  }}
                />
              </label>

              {resetError && <div className="lock-error">{resetError}</div>}
            </div>

            <button className="btn btn-primary btn-lg btn-block lock-submit" disabled={busy} onClick={() => void reset()}>
              {busy ? <LoaderCircle size={17} className="spin" /> : <ShieldCheck size={17} />}
              {busy ? "正在重置…" : "重置主密码"}
            </button>

            <button
              className="lock-forgot"
              onClick={() => {
                setResetError("");
                setMode("unlock");
              }}
            >
              <ArrowLeft size={14} />
              返回输入主密码
            </button>
          </>
        )}

        {mode === "resetDone" && (
          <>
            <h1 className="lock-title emboss">保存新的恢复码</h1>
            <p className="lock-sub">
              主密码已经重置。这是新的恢复码，同样<strong>只显示这一次</strong>，旧的恢复码已经失效。
            </p>

            <RecoveryCodeCard code={newRecovery} confirmed={saved} onConfirmChange={setSaved} />

            <button className="btn btn-primary btn-lg btn-block lock-submit" disabled={!saved} onClick={onUnlocked}>
              进入 Hippocampus
            </button>
          </>
        )}

        <div className="lock-foot">本地加密 · argon2id + AES-256-GCM</div>
      </div>
    </div>
  );
}
