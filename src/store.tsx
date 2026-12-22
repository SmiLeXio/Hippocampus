import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AppInfo,
  Data,
  ERR,
  Vault,
  copySecret,
  friendlyError,
  hasCode,
} from "./lib/api";
import type {
  AppInfoView,
  CategoryDef,
  FieldView,
  Settings,
  VaultStatus,
} from "./lib/api";

export type Route =
  | { page: "dashboard" }
  | { page: "category"; id: string }
  | { page: "graph" }
  | { page: "history" }
  | { page: "settings" };

export type ToastKind = "info" | "success" | "error";
export interface ToastItem {
  id: number;
  kind: ToastKind;
  text: string;
}

export interface AppStore {
  ready: boolean;
  info: AppInfoView;
  status: VaultStatus;
  settings: Settings;
  schema: CategoryDef[];
  categoryById: Record<string, CategoryDef>;
  fields: FieldView[];
  byId: Record<string, FieldView>;
  route: Route;
  revealed: Record<string, unknown>;
  aiOpen: boolean;
  toasts: ToastItem[];
  reauthOpen: boolean;
  reauthError: string;

  navigate(route: Route): void;
  refresh(): Promise<void>;
  reloadStatus(): Promise<void>;
  updateSettings(next: Settings): Promise<void>;
  saveField(id: string, value: unknown, source?: string): Promise<boolean>;
  clearField(id: string, source?: string): Promise<boolean>;
  reveal(id: string): Promise<unknown | undefined>;
  revealMany(ids: string[]): Promise<void>;
  hide(id: string): void;
  hideAll(): void;
  copy(text: string, label?: string): Promise<void>;
  toast(text: string, kind?: ToastKind): void;
  dismissToast(id: number): void;
  lock(): Promise<void>;
  openAI(): void;
  closeAI(): void;
  toggleAI(): void;
  requestReauth(): Promise<boolean>;
  submitReauth(password: string): Promise<boolean>;
  cancelReauth(): void;
}

const Ctx = createContext<AppStore | null>(null);

export function useApp(): AppStore {
  const s = useContext(Ctx);
  if (!s) throw new Error("useApp must be used inside <AppProvider>");
  return s;
}

const REVEAL_HIDE_MS = 25000;

export function AppProvider({ children, onLocked }: { children: ReactNode; onLocked: () => void }) {
  const [ready, setReady] = useState(false);
  const [info, setInfo] = useState<AppInfoView>({
    os: "",
    arch: "",
    goVersion: "",
    appVersion: "",
    mode: "desktop",
    dataDir: "",
  });
  const [status, setStatus] = useState<VaultStatus>({
    exists: true,
    unlocked: true,
    highAvailable: false,
    dataDir: "",
    settings: {
      autoLockMinutes: 5,
      lockOnBlur: true,
      maskSensitive: true,
      clearClipboardSeconds: 30,
      highRevealTTLSeconds: 120,
      reducedMotion: false,
      language: "zh",
    },
    fieldCount: 0,
  });
  const [schema, setSchema] = useState<CategoryDef[]>([]);
  const [fields, setFields] = useState<FieldView[]>([]);
  const [routeState, setRoute] = useState<Route>(() => {
    try {
      const raw = sessionStorage.getItem("hippo.route");
      if (raw) {
        const r = JSON.parse(raw) as Route;
        if (r && typeof r.page === "string") return r;
      }
    } catch {
      /* ignore */
    }
    return { page: "dashboard" };
  });
  const [revealed, setRevealed] = useState<Record<string, unknown>>({});
  const [aiOpen, setAiOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [reauthOpen, setReauthOpen] = useState(false);
  const [reauthError, setReauthError] = useState("");
  const reauthResolver = useRef<((ok: boolean) => void) | null>(null);
  const hideTimers = useRef<Record<string, number>>({});
  const toastSeq = useRef(1);
  const onLockedRef = useRef(onLocked);
  onLockedRef.current = onLocked;

  const settings = status.settings;

  const toast = useCallback((text: string, kind: ToastKind = "info") => {
    const id = toastSeq.current++;
    setToasts((prev) => [...prev.slice(-3), { id, kind, text }]);
    window.setTimeout(
      () => setToasts((prev) => prev.filter((t) => t.id !== id)),
      kind === "error" ? 5200 : 3200,
    );
  }, []);

  const handleLocked = useCallback(() => {
    setRevealed({});
    setAiOpen(false);
    onLockedRef.current();
  }, []);

  const handleErr = useCallback(
    (e: unknown) => {
      if (hasCode(e, ERR.locked)) {
        handleLocked();
        return;
      }
      toast(friendlyError(e), "error");
    },
    [handleLocked, toast],
  );

  const loadAll = useCallback(async () => {
    const [st, sc, fl, nf] = await Promise.all([Vault.status(), Data.schema(), Data.list(), AppInfo.info()]);
    setStatus(st);
    setSchema(sc);
    setFields(fl);
    setInfo(nf);
    setReady(true);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const [st, fl] = await Promise.all([Vault.status(), Data.list()]);
      if (!st.unlocked) {
        handleLocked();
        return;
      }
      setStatus(st);
      setFields(fl);
    } catch (e) {
      handleErr(e);
    }
  }, [handleErr, handleLocked]);

  const reloadStatus = useCallback(async () => {
    try {
      const st = await Vault.status();
      if (!st.unlocked) {
        handleLocked();
        return;
      }
      setStatus(st);
    } catch (e) {
      handleErr(e);
    }
  }, [handleErr, handleLocked]);

  useEffect(() => {
    loadAll().catch((e) => handleErr(e));
  }, [loadAll, handleErr]);

  // ---- reauth -----------------------------------------------------------
  const requestReauth = useCallback(() => {
    return new Promise<boolean>((resolve) => {
      reauthResolver.current = resolve;
      setReauthError("");
      setReauthOpen(true);
    });
  }, []);

  const submitReauth = useCallback(async (password: string) => {
    try {
      await Vault.reauth(password);
      setReauthOpen(false);
      setReauthError("");
      const r = reauthResolver.current;
      reauthResolver.current = null;
      r?.(true);
      const st = await Vault.status();
      setStatus(st);
      return true;
    } catch (e) {
      setReauthError(friendlyError(e));
      return false;
    }
  }, []);

  const cancelReauth = useCallback(() => {
    setReauthOpen(false);
    const r = reauthResolver.current;
    reauthResolver.current = null;
    r?.(false);
  }, []);

  // ---- fields -----------------------------------------------------------
  const saveField = useCallback(
    async (id: string, value: unknown, source = "user"): Promise<boolean> => {
      try {
        await Data.setField(id, value, source);
      } catch (e) {
        if (hasCode(e, ERR.reauth)) {
          const ok = await requestReauth();
          if (!ok) return false;
          try {
            await Data.setField(id, value, source);
          } catch (e2) {
            handleErr(e2);
            return false;
          }
        } else {
          handleErr(e);
          return false;
        }
      }
      // refresh that field (+ list so derived views update)
      try {
        const [fl, st] = await Promise.all([Data.list(), Vault.status()]);
        setFields(fl);
        setStatus(st);
      } catch (e) {
        handleErr(e);
      }
      setRevealed((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      return true;
    },
    [handleErr, requestReauth],
  );

  const clearField = useCallback(
    async (id: string, source = "user") => {
      try {
        await Data.deleteField(id);
      } catch (e) {
        if (hasCode(e, ERR.reauth)) {
          const ok = await requestReauth();
          if (!ok) return false;
          try {
            await Data.deleteField(id);
          } catch (e2) {
            handleErr(e2);
            return false;
          }
        } else {
          handleErr(e);
          return false;
        }
      }
      try {
        const fl = await Data.list();
        setFields(fl);
      } catch (e) {
        handleErr(e);
      }
      return true;
    },
    [handleErr, requestReauth],
  );

  const hide = useCallback((id: string) => {
    const t = hideTimers.current[id];
    if (t) {
      window.clearTimeout(t);
      delete hideTimers.current[id];
    }
    setRevealed((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  const reveal = useCallback(
    async (id: string): Promise<unknown | undefined> => {
      const doReveal = async (): Promise<unknown> => Data.reveal(id);
      try {
        let val: unknown;
        try {
          val = await doReveal();
        } catch (e) {
          if (hasCode(e, ERR.reauth)) {
            const ok = await requestReauth();
            if (!ok) return undefined;
            val = await doReveal();
          } else {
            handleErr(e);
            return undefined;
          }
        }
        setRevealed((prev) => ({ ...prev, [id]: val }));
        const old = hideTimers.current[id];
        if (old) window.clearTimeout(old);
        hideTimers.current[id] = window.setTimeout(() => {
          delete hideTimers.current[id];
          setRevealed((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
        }, REVEAL_HIDE_MS);
        return val;
      } catch (e) {
        handleErr(e);
        return undefined;
      }
    },
    [handleErr, requestReauth],
  );

  const hideAll = useCallback(() => {
    Object.values(hideTimers.current).forEach((t) => window.clearTimeout(t));
    hideTimers.current = {};
    setRevealed({});
  }, []);

  const revealMany = useCallback(
    async (ids: string[]) => {
      const unique = Array.from(new Set(ids));
      await Promise.all(
        unique.map(async (id) => {
          try {
            const val = await Data.reveal(id);
            setRevealed((prev) => ({ ...prev, [id]: val }));
            const old = hideTimers.current[id];
            if (old) window.clearTimeout(old);
            hideTimers.current[id] = window.setTimeout(() => {
              delete hideTimers.current[id];
              setRevealed((prev) => {
                const next = { ...prev };
                delete next[id];
                return next;
              });
            }, REVEAL_HIDE_MS);
          } catch {
            /* skip fields that need re-auth */
          }
        }),
      );
    },
    [],
  );

  const copy = useCallback(
    async (text: string, label?: string) => {
      const ok = await copySecret(text, settings.clearClipboardSeconds);
      if (!ok) {
        toast("复制失败：剪贴板不可用", "error");
        return;
      }
      const n = settings.clearClipboardSeconds;
      toast(n > 0 ? `已复制${label ? " " + label : ""}，${n} 秒后自动清空剪贴板` : `已复制${label ? " " + label : ""}`, "success");
    },
    [settings.clearClipboardSeconds, toast],
  );

  const updateSettings = useCallback(
    async (next: Settings) => {
      try {
        await Vault.setSettings(next);
        const st = await Vault.status();
        setStatus(st);
      } catch (e) {
        handleErr(e);
      }
    },
    [handleErr],
  );

  const lock = useCallback(async () => {
    try {
      await Vault.lock();
    } catch {
      /* ignore */
    }
    handleLocked();
  }, [handleLocked]);

  const navigate = useCallback((r: Route) => {
    setRoute(r);
    try {
      sessionStorage.setItem("hippo.route", JSON.stringify(r));
    } catch {
      /* ignore */
    }
  }, []);

  // ---- idle auto lock & activity ---------------------------------------
  useEffect(() => {
    if (!ready) return;
    let lastTouch = 0;
    const onActivity = () => {
      const now = Date.now();
      if (now - lastTouch > 10000) {
        lastTouch = now;
        Vault.touch().catch(() => {});
      }
    };
    const onVis = () => {
      if (document.hidden && settings.lockOnBlur) {
        Vault.lock().catch(() => {}).finally(handleLocked);
      }
    };
    window.addEventListener("pointerdown", onActivity, { passive: true });
    window.addEventListener("keydown", onActivity);
    document.addEventListener("visibilitychange", onVis);
    const timer = window.setInterval(async () => {
      try {
        const st = await Vault.status();
        if (!st.unlocked) {
          handleLocked();
        } else {
          setStatus((prev) => (prev.unlocked === st.unlocked && prev.highAvailable === st.highAvailable ? prev : st));
        }
      } catch {
        handleLocked();
      }
    }, 15000);
    return () => {
      window.removeEventListener("pointerdown", onActivity);
      window.removeEventListener("keydown", onActivity);
      document.removeEventListener("visibilitychange", onVis);
      window.clearInterval(timer);
    };
  }, [ready, settings.lockOnBlur, handleLocked]);

  const categoryById = useMemo(() => {
    const m: Record<string, CategoryDef> = {};
    for (const c of schema) m[c.id] = c;
    return m;
  }, [schema]);

  const byId = useMemo(() => {
    const m: Record<string, FieldView> = {};
    for (const f of fields) m[f.id] = f;
    return m;
  }, [fields]);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const value: AppStore = {
    ready,
    info,
    status,
    settings,
    schema,
    categoryById,
    fields,
    byId,
    route: routeState,
    revealed,
    aiOpen,
    toasts,
    reauthOpen,
    reauthError,
    navigate,
    refresh,
    reloadStatus,
    updateSettings,
    saveField,
    clearField,
    reveal,
    revealMany,
    hide,
    hideAll,
    copy,
    toast,
    dismissToast,
    lock,
    openAI: () => setAiOpen(true),
    closeAI: () => setAiOpen(false),
    toggleAI: () => setAiOpen((v) => !v),
    requestReauth,
    submitReauth,
    cancelReauth,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
