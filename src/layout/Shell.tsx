import { useEffect, useState } from "react";
import { LayoutDashboard, Network, History, Settings, Lock, Search, Sparkles } from "lucide-react";
import "./shell.css";
import { useApp } from "../store";
import { categoryIcon } from "../lib/icons";
import { Dashboard } from "../pages/Dashboard";
import { CategoryPage } from "../pages/CategoryPage";
import { HealthPage } from "../pages/HealthPage";
import { WalletPage } from "../pages/WalletPage";
import { GraphPage } from "../pages/GraphPage";
import { HistoryPage } from "../pages/HistoryPage";
import { SettingsPage } from "../pages/SettingsPage";
import { SearchOverlay } from "../components/SearchOverlay";
import { AIDrawer } from "../components/AIDrawer";
import { ReauthModal } from "../components/ReauthModal";
import { Toasts } from "../components/ui";
import { WindowControls } from "../components/WindowControls";

export function Shell() {
  const { route, navigate, schema, lock, toggleAI, aiOpen } = useApp();
  const [searchOpen, setSearchOpen] = useState(false);
  const [aiPulse, setAiPulse] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen(true);
      } else if (mod && e.key.toLowerCase() === "j") {
        e.preventDefault();
        toggleAI();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleAI]);

  const activeCategory = route.page === "category" ? route.id : null;
  const current = activeCategory ? schema.find((c) => c.id === activeCategory) : undefined;
  const Icon = activeCategory ? categoryIcon(current?.icon) : undefined;

  let title = "总览";
  if (route.page === "category") title = current?.name ?? "档案";
  else if (route.page === "graph") title = "关系图谱";
  else if (route.page === "history") title = "修改历史";
  else if (route.page === "settings") title = "设置";

  const routeKey = route.page === "category" ? `category:${route.id}` : route.page;

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <img className="brand-logo" src="/logo.png" alt="" draggable={false} />
          <div className="brand-text">
            <div className="brand-name emboss">Hippocampus</div>
            <div className="brand-sub">海马体 · 私人档案库</div>
          </div>
        </div>

        <nav className="nav scroll-y">
          <button
            className={"nav-item" + (route.page === "dashboard" ? " active" : "")}
            onClick={() => navigate({ page: "dashboard" })}
          >
            <LayoutDashboard size={17} />
            <span>总览</span>
          </button>

          <div className="nav-label">我的档案</div>
          {schema.map((c) => {
            const I = categoryIcon(c.icon);
            const active = route.page === "category" && route.id === c.id;
            return (
              <button
                key={c.id}
                className={"nav-item" + (active ? " active" : "")}
                onClick={() => navigate({ page: "category", id: c.id })}
              >
                <I size={17} />
                <span className="grow truncate">{c.name}</span>
              </button>
            );
          })}

          <div className="nav-label">探索</div>
          <button className={"nav-item" + (route.page === "graph" ? " active" : "")} onClick={() => navigate({ page: "graph" })}>
            <Network size={17} />
            <span>关系图谱</span>
          </button>
          <button className={"nav-item" + (route.page === "history" ? " active" : "")} onClick={() => navigate({ page: "history" })}>
            <History size={17} />
            <span>修改历史</span>
          </button>
        </nav>

        <div className="sidebar-foot">
          <button className="nav-item" onClick={() => navigate({ page: "settings" })}>
            <Settings size={17} />
            <span className="grow">设置</span>
          </button>
          <button className="nav-item nav-lock" onClick={() => void lock()} title="立即锁定（清除内存中的密钥）">
            <Lock size={17} />
            <span className="grow">锁定</span>
          </button>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="topbar-title">
            {Icon ? <Icon size={18} /> : null}
            <span>{title}</span>
          </div>
          <div className="topbar-actions">
            <button className="search-trigger" onClick={() => setSearchOpen(true)} title="搜索档案 (Ctrl+K)">
              <Search size={15} />
              <span>搜索档案…</span>
              <kbd>Ctrl K</kbd>
            </button>
            <button
              className={"btn btn-primary ai-trigger" + (aiPulse ? " pulse" : "")}
              onClick={() => {
                setAiPulse(true);
                window.setTimeout(() => setAiPulse(false), 900);
                toggleAI();
              }}
              title="和 AI 说一句话，直接把信息录进来 (Ctrl+J)"
            >
              <Sparkles size={16} />
              <span>AI 录入</span>
            </button>
            <WindowControls />
          </div>
        </header>

        <div className="page-area scroll-y" key={routeKey}>
          <div className="page-inner">
            {route.page === "dashboard" && <Dashboard />}
            {route.page === "category" && route.id === "assets" && <WalletPage />}
            {route.page === "category" && route.id === "health" && <HealthPage />}
            {route.page === "category" && route.id !== "assets" && route.id !== "health" && (
              <CategoryPage categoryId={route.id} />
            )}
            {route.page === "graph" && <GraphPage />}
            {route.page === "history" && <HistoryPage />}
            {route.page === "settings" && <SettingsPage />}
          </div>
        </div>
      </main>

      <AIDrawer open={aiOpen} />
      <SearchOverlay open={searchOpen} onClose={() => setSearchOpen(false)} />
      <ReauthModal />
      <Toasts />
    </div>
  );
}
