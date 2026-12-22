// Web-server stand-in for "mygo-runtime". Used only when building with
// `vite --mode web` (aliased in vite.config.ts). It maps the generated
// bind(...) calls to POST /api/call handled by `Hippocampus -web :8787`.

export function bind<A extends unknown[], R>(method: string, args: (...a: A) => unknown[]) {
  const run = async (...a: A): Promise<R> => {
    const res = await fetch("/api/call", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ method, args: args(...a) }),
    });
    let data: { ok?: boolean; result?: R; error?: string };
    try {
      data = await res.json();
    } catch {
      throw new Error(`server_error: ${res.status}`);
    }
    if (!data.ok) throw new Error(data.error || "call_failed");
    return data.result as R;
  };
  (run as unknown as { with: () => typeof run }).with = () => run;
  return run as typeof run & { with: () => typeof run };
}

export function event<T>(_name: string) {
  return {
    on: (_listener: (payload: T) => void) => () => {},
  };
}

export function isMyGo(): boolean {
  return false;
}

export function runtime(): never {
  throw new Error("not running in a MyGo window");
}

// Window controls do not exist in a browser tab; provide inert stubs so the
// same components compile and run in web mode.
export const currentWindow = {
  minimize: async () => {},
  maximize: async () => {},
  unmaximize: async () => {},
  toggleMaximize: async () => {},
  isMaximized: async () => false,
  isMinimized: async () => false,
  toggleFullScreen: async () => {},
  setFullScreen: async (_on: boolean) => {},
  isFullScreen: async () => false,
  close: async () => {},
  setTitle: async (_t: string) => {},
  focus: async () => {},
  isFocused: async () => true,
  setSize: async (_w: number, _h: number) => {},
  setPosition: async (_x: number, _y: number) => {},
  center: async () => {},
  setAlwaysOnTop: async (_on: boolean) => {},
  isAlwaysOnTop: async () => false,
  getBounds: async () => ({ x: 0, y: 0, width: 0, height: 0 }),
};
