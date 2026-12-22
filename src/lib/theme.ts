export type ThemePref = "dark" | "light" | "system";

const KEY = "hippo.theme";

export function getThemePref(): ThemePref {
  const v = localStorage.getItem(KEY);
  return v === "light" || v === "system" || v === "dark" ? v : "dark";
}

export function effectiveTheme(pref: ThemePref): "dark" | "light" {
  if (pref === "system") {
    return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
  }
  return pref;
}

export function applyTheme(pref: ThemePref) {
  const eff = effectiveTheme(pref);
  document.documentElement.dataset.theme = eff;
  try {
    localStorage.setItem(KEY, pref);
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new CustomEvent("hippo-theme", { detail: eff }));
}

export function initTheme() {
  applyTheme(getThemePref());
  window.matchMedia?.("(prefers-color-scheme: light)").addEventListener?.("change", () => {
    if (getThemePref() === "system") applyTheme("system");
  });
}
