import { useCallback, useEffect, useState } from "react";
import { Vault } from "./lib/api";
import { initTheme } from "./lib/theme";
import { AppProvider } from "./store";
import { Shell } from "./layout/Shell";
import { SetupScreen } from "./pages/SetupScreen";
import { LockScreen } from "./pages/LockScreen";
import { ReauthModal } from "./components/ReauthModal";
import { Toasts } from "./components/ui";
import { WindowControls } from "./components/WindowControls";
import { isMyGo } from "mygo-runtime";

type Phase = "loading" | "setup" | "lock" | "ready";

export default function App() {
  const [phase, setPhase] = useState<Phase>("loading");

  const boot = useCallback(async () => {
    try {
      const st = await Vault.status();
      if (!st.exists) setPhase("setup");
      else if (!st.unlocked) setPhase("lock");
      else setPhase("ready");
    } catch {
      setPhase("lock");
    }
  }, []);

  useEffect(() => {
    initTheme();
    void boot();
  }, [boot]);

  return (
    <>
      <div className="app-bg" />
      {isMyGo() && phase !== "ready" && (
        <>
          <div className="window-drag-strip" />
          <WindowControls floating />
        </>
      )}
      {phase === "loading" && <SplashScreen />}
      {phase === "setup" && (
        <SetupScreen
          onDone={() => {
            setPhase("ready");
          }}
        />
      )}
      {phase === "lock" && (
        <LockScreen
          onUnlocked={() => {
            setPhase("ready");
          }}
        />
      )}
      {phase === "ready" && (
        <AppProvider onLocked={() => setPhase("lock")}>
          <Shell />
        </AppProvider>
      )}
    </>
  );
}

function SplashScreen() {
  return (
    <div className="splash">
      <div className="splash-logo anim-pop">
        <img src="/icon.png" alt="" onError={(e) => ((e.currentTarget as HTMLImageElement).style.display = "none")} />
      </div>
      <div className="splash-name">Hippocampus</div>
      <div className="splash-sub">海马体 · 你的私人档案库</div>
    </div>
  );
}
