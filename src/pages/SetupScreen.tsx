import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, KeyRound, LoaderCircle, ShieldCheck, ArrowRight } from "lucide-react";
import "./SetupScreen.css";
import { Vault, friendlyError } from "../lib/api";
import { RecoveryCodeCard } from "../components/RecoveryCodeCard";

export interface PasswordStrength {
  /** 0 = 弱, 1 = 中, 2 = 强 */
  score: 0 | 1 | 2;
  label: string;
  hint: string;
}

/** Heuristic password strength: length + character classes. */
export function passwordStrength(pw: string): PasswordStrength {
  let classes = 0;
  if (/[a-z]/.test(pw)) classes++;
  if (/[A-Z]/.test(pw)) classes++;
  if (/[0-9]/.test(pw)) classes++;
  if (/[^A-Za-z0-9]/.test(pw)) classes++;

  let points = 0;
  if (pw.length >= 8) points++;
  if (pw.length >= 12) points++;
  if (pw.length >= 16) points++;
  if (classes >= 2) points++;
  if (classes >= 3) points++;
  if (pw.length >= 8 && classes >= 3) points++;

  const score: 0 | 1 | 2 = points <= 2 ? 0 : points <= 4 ? 1 : 2;
  const label = score === 0 ? "弱" : score === 1 ? "中" : "强";
  const hint =
    score === 0
      ? "至少 8 位，建议混入大写字母、数字和符号"
      : score === 1
        ? "还不错，再长一点或加个符号会更稳"
        : "很结实，记住它就好";
  return { score, label, hint };
}

export function SetupScreen({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState<1 | 2>(1);
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [shake, setShake] = useState(0);
  const [recovery, setRecovery] = useState("");
  const [saved, setSaved] = useState(false);
  const firstRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    firstRef.current?.focus();
  }, []);

  useEffect(() => {
    if (shake > 0) firstRef.current?.focus();
  }, [shake]);

  const strength = passwordStrength(pw);
  const lenOk = pw.length >= 8;
  const matchOk = pw.length > 0 && pw === pw2;
  const canSubmit = lenOk && matchOk && !busy;

  const fail = (msg: string) => {
    setError(msg);
    setShake((n) => n + 1);
  };

  const submit = async () => {
    if (busy) return;
    if (!lenOk) return fail("主密码至少 8 位");
    if (!matchOk) return fail("两次输入的主密码不一致");
    setBusy(true);
    setError("");
    try {
      const code = await Vault.setup(pw);
      setRecovery(code);
      setPw("");
      setPw2("");
      setStep(2);
    } catch (e) {
      fail(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="setup-page">
      <div className="setup-aurora" aria-hidden>
        <span className="setup-blob setup-blob-1" />
        <span className="setup-blob setup-blob-2" />
        <span className="setup-blob setup-blob-3" />
      </div>

      <div className="setup-card anim-pop">
        <div className="setup-logo">
          <img src="/logo.png" alt="" draggable={false} />
        </div>

        {step === 1 ? (
          <>
            <h1 className="setup-title emboss">创建主密码</h1>
            <p className="setup-desc">
              主密码用于派生加密密钥（argon2id），只存在你的脑子里，不会上传。
              <br />
              忘记后只能用恢复码重置——所以请一定记住它。
            </p>

            <div className={"setup-form" + (error ? " anim-shake" : "")} key={shake}>
              <label className="setup-field">
                <span className="label">主密码</span>
                <div className="setup-input-wrap">
                  <input
                    ref={firstRef}
                    className="input"
                    type={show ? "text" : "password"}
                    value={pw}
                    autoComplete="new-password"
                    spellCheck={false}
                    placeholder="至少 8 位"
                    onChange={(e) => {
                      setPw(e.target.value);
                      if (error) setError("");
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void submit();
                    }}
                  />
                  <button
                    type="button"
                    className="icon-btn setup-eye"
                    title={show ? "隐藏" : "显示"}
                    onClick={() => setShow((v) => !v)}
                  >
                    {show ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </label>

              <div className="setup-strength" data-score={strength.score}>
                <div className="setup-strength-bars">
                  {[0, 1, 2].map((i) => (
                    <span key={i} className={"setup-strength-bar" + (i <= strength.score && pw ? " on" : "")} />
                  ))}
                </div>
                <div className="setup-strength-text">
                  <span className={"setup-strength-label score-" + strength.score}>
                    {pw ? strength.label : "强度"}
                  </span>
                  <span className="faint">{pw ? strength.hint : "输入密码后这里会显示强度"}</span>
                </div>
              </div>

              <label className="setup-field">
                <span className="label">确认主密码</span>
                <input
                  className="input"
                  type={show ? "text" : "password"}
                  value={pw2}
                  autoComplete="new-password"
                  spellCheck={false}
                  placeholder="再输入一次"
                  onChange={(e) => {
                    setPw2(e.target.value);
                    if (error) setError("");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void submit();
                  }}
                />
              </label>

              <ul className="setup-rules">
                <li className={lenOk ? "ok" : ""}>
                  <ShieldCheck size={14} /> 至少 8 位
                </li>
                <li className={matchOk ? "ok" : ""}>
                  <ShieldCheck size={14} /> 两次输入一致
                </li>
              </ul>

              {error && <div className="setup-error">{error}</div>}
            </div>

            <button className="btn btn-primary btn-lg btn-block setup-submit" disabled={!canSubmit} onClick={() => void submit()}>
              {busy ? <LoaderCircle size={17} className="spin" /> : <KeyRound size={17} />}
              {busy ? "正在创建保险库…" : "创建保险库"}
            </button>

            <div className="setup-foot">
              <span>本地加密 · 密钥永不离机</span>
            </div>
          </>
        ) : (
          <>
            <h1 className="setup-title emboss">保存你的恢复码</h1>
            <p className="setup-desc">
              保险库已经创建好了。这个恢复码同样<strong>只显示这一次</strong>，它能在你忘记主密码时重置访问。
            </p>

            <RecoveryCodeCard code={recovery} confirmed={saved} onConfirmChange={setSaved} />

            <button className="btn btn-primary btn-lg btn-block setup-submit" disabled={!saved} onClick={onDone}>
              进入 Hippocampus
              <ArrowRight size={17} />
            </button>

            <div className="setup-foot">
              <span>没抄完就不要点 —— 它不会再出现第二次</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
