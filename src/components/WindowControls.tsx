import { useEffect, useState } from "react";
import { Minus, Square, Copy, X } from "lucide-react";
import { currentWindow, isMyGo } from "mygo-runtime";
import "./window-chrome.css";

/**
 * Custom window buttons for the frameless window (minimize / maximize-restore /
 * close). Rendered only inside a MyGo window; in a browser tab it is empty.
 */
export function WindowControls({ floating = false }: { floating?: boolean }) {
  const inMyGo = isMyGo();
  const [maxed, setMaxed] = useState(false);

  useEffect(() => {
    if (!inMyGo) return;
    let alive = true;
    const sync = () => {
      currentWindow
        .isMaximized()
        .then((v) => {
          if (alive) setMaxed(Boolean(v));
        })
        .catch(() => {});
    };
    sync();
    window.addEventListener("resize", sync);
    const timer = window.setInterval(sync, 1500);
    return () => {
      alive = false;
      window.removeEventListener("resize", sync);
      window.clearInterval(timer);
    };
  }, [inMyGo]);

  if (!inMyGo) return null;

  return (
    <div className={"win-controls" + (floating ? " win-controls-floating" : "")}>
      <button type="button" className="win-btn" title="最小化" aria-label="最小化" onClick={() => void currentWindow.minimize().catch(() => {})}>
        <Minus size={15} strokeWidth={1.8} />
      </button>
      <button
        type="button"
        className="win-btn"
        title={maxed ? "还原" : "最大化"}
        aria-label={maxed ? "还原" : "最大化"}
        onClick={() => void currentWindow.toggleMaximize().catch(() => {})}
      >
        {maxed ? <Copy size={12} strokeWidth={1.7} /> : <Square size={12} strokeWidth={1.7} />}
      </button>
      <button type="button" className="win-btn win-close" title="关闭" aria-label="关闭" onClick={() => void currentWindow.close().catch(() => {})}>
        <X size={16} strokeWidth={1.8} />
      </button>
    </div>
  );
}
