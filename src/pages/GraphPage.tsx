import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import { ArrowRight, Maximize2, Network, RefreshCw, Search, Sparkles, X } from "lucide-react";
import "./graph.css";
import { useApp } from "../store";
import {
  GRAPH_REVEAL_IDS,
  KIND_LABEL,
  buildGraphData,
  categoryColor,
  type GLink,
  type GNode,
} from "../modules/graphData";

interface SimNode extends SimulationNodeDatum, GNode {}
interface SimLink extends SimulationLinkDatum<SimNode> {
  id: string;
  kind: GLink["kind"];
}

interface View {
  k: number;
  x: number;
  y: number;
}

const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));

function radiusOf(n: GNode): number {
  switch (n.kind) {
    case "self":
      return 30;
    case "category":
      return 15;
    case "person":
      return 11;
    case "device":
      return 10;
    case "policy":
      return 9.5;
    default:
      return 8.5;
  }
}

export function GraphPage() {
  const { schema, fields, byId, reveal, navigate, openAI, categoryById } = useApp();

  /* ---------- local copy of the values the graph needs ---------- */
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [scanning, setScanning] = useState(false);
  const sigRef = useRef("");

  useEffect(() => {
    const sensitiveFilled: string[] = [];
    for (const f of fields) {
      if (!f.filled) continue;
      if (f.value === null || f.value === undefined) sensitiveFilled.push(f.id);
    }
    const graphNeeded = GRAPH_REVEAL_IDS.filter((id) => byId[id]?.filled === true);
    const signature = `${graphNeeded.join(",")}|${sensitiveFilled.join(",")}`;
    if (signature === sigRef.current) return;
    sigRef.current = signature;

    let cancelled = false;
    (async () => {
      setScanning(true);
      const out: Record<string, unknown> = {};
      // non-sensitive values come straight out of the list
      for (const f of fields) {
        if (f.filled && f.value !== null && f.value !== undefined) out[f.id] = f.value;
      }
      // structured sensitive fields are decrypted one by one (these tiers do not prompt)
      for (const id of graphNeeded) {
        const v = await reveal(id);
        if (cancelled) return;
        if (v !== undefined && v !== null) out[id] = v;
      }
      if (cancelled) return;
      setValues(out);
      setScanning(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [fields, byId, reveal]);

  const graph = useMemo(() => buildGraphData(schema, fields, values), [schema, fields, values]);
  /** number of real nodes; also tells us whether the <svg> is on screen */
  const graphSize = graph.nodes.length;

  /* ---------- filters & selection ---------- */
  const [hiddenCats, setHiddenCats] = useState<Set<string>>(new Set());
  const [showEmpty, setShowEmpty] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);

  const toggleCat = (id: string) => {
    setHiddenCats((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const catCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const n of graph.nodes) {
      if (!n.category || n.kind === "category") continue;
      m.set(n.category, (m.get(n.category) ?? 0) + 1);
    }
    return m;
  }, [graph]);

  const visible = useMemo(() => {
    const nodes: GNode[] = graph.nodes.filter(
      (n) => n.kind === "self" || !n.category || !hiddenCats.has(n.category),
    );
    const ids = new Set(nodes.map((n) => n.id));
    const links: GLink[] = graph.links.filter((l) => ids.has(l.source) && ids.has(l.target));
    const dimIds = new Set<string>();
    if (showEmpty) {
      for (const cid of graph.emptyCategories) {
        if (hiddenCats.has(cid)) continue;
        const nid = `cat:${cid}`;
        if (ids.has(nid)) continue;
        nodes.push({
          id: nid,
          label: categoryById[cid]?.name ?? cid,
          kind: "category",
          category: cid,
          detail: "暂无数据",
        });
        links.push({ id: `self->${nid}:dim`, source: "self", target: nid, kind: "self" });
        ids.add(nid);
        dimIds.add(nid);
      }
    }
    return { nodes, links, dimIds };
  }, [graph, hiddenCats, showEmpty, categoryById]);

  const stats = useMemo(() => {
    const nodeCount = visible.nodes.filter((n) => !visible.dimIds.has(n.id)).length;
    const linkCount = visible.links.filter((l) => !l.id.endsWith(":dim")).length;
    return { nodeCount, linkCount };
  }, [visible]);

  /* ---------- viewport ---------- */
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [size, setSize] = useState({ w: 900, h: 600 });
  const [view, setView] = useState<View>({ k: 1, x: 0, y: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [panning, setPanning] = useState(false);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const apply = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 10 && h > 10) setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* ---------- force layout ---------- */
  const nodeEls = useRef<Map<string, SVGGElement>>(new Map());
  const edgeEls = useRef<Map<string, SVGLineElement>>(new Map());
  const posRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const simRef = useRef<Simulation<SimNode, SimLink> | null>(null);
  const simNodesRef = useRef<SimNode[]>([]);
  const [layoutSeed, setLayoutSeed] = useState(0);

  const layoutKey = useMemo(
    () => visible.nodes.map((n) => n.id).join("|") + "#" + visible.links.map((l) => l.id).join("|"),
    [visible],
  );

  useEffect(() => {
    const { w, h } = size;
    if (w < 10 || h < 10) return;
    const cx = w / 2;
    const cy = h / 2;

    const nodes: SimNode[] = visible.nodes.map((n) => {
      const prev = posRef.current.get(n.id);
      const sim: SimNode = { ...n };
      if (prev) {
        sim.x = prev.x;
        sim.y = prev.y;
      } else if (n.kind === "self") {
        sim.x = cx;
        sim.y = cy;
      } else {
        const ang = Math.random() * Math.PI * 2;
        const rad = n.kind === "category" ? 140 + Math.random() * 40 : 220 + Math.random() * 60;
        sim.x = cx + Math.cos(ang) * rad;
        sim.y = cy + Math.sin(ang) * rad;
      }
      return sim;
    });
    const links: SimLink[] = visible.links.map((l) => ({
      id: l.id,
      kind: l.kind,
      source: l.source,
      target: l.target,
    }));

    const sim = forceSimulation<SimNode, SimLink>(nodes)
      .force(
        "link",
        forceLink<SimNode, SimLink>(links)
          .id((d) => d.id)
          .distance((l) => (l.kind === "self" ? 132 : l.kind === "cross" ? 220 : 64))
          .strength((l) => (l.kind === "cross" ? 0.05 : 0.55)),
      )
      .force(
        "charge",
        forceManyBody<SimNode>()
          .strength((d) => (d.kind === "self" ? -1300 : d.kind === "category" ? -460 : -170))
          .distanceMax(760),
      )
      .force("center", forceCenter(cx, cy))
      .force("collide", forceCollide<SimNode>().radius((d) => radiusOf(d) + 16).iterations(2))
      .force("gx", forceX<SimNode>(cx).strength(0.035))
      .force("gy", forceY<SimNode>(cy).strength(0.035))
      .alpha(0.9)
      .alphaDecay(0.024);

    sim.on("tick", () => {
      for (const l of links) {
        const s = l.source as SimNode;
        const t = l.target as SimNode;
        const el = edgeEls.current.get(l.id);
        if (!el) continue;
        el.setAttribute("x1", (s.x ?? 0).toFixed(2));
        el.setAttribute("y1", (s.y ?? 0).toFixed(2));
        el.setAttribute("x2", (t.x ?? 0).toFixed(2));
        el.setAttribute("y2", (t.y ?? 0).toFixed(2));
      }
      for (const n of nodes) {
        const el = nodeEls.current.get(n.id);
        if (el) el.setAttribute("transform", `translate(${(n.x ?? 0).toFixed(2)},${(n.y ?? 0).toFixed(2)})`);
        if (n.x !== undefined && n.y !== undefined) posRef.current.set(n.id, { x: n.x, y: n.y });
      }
    });

    simRef.current = sim;
    simNodesRef.current = nodes;

    return () => {
      sim.stop();
      simRef.current = null;
      simNodesRef.current = [];
    };
  }, [layoutKey, size, layoutSeed]);

  /* ---------- node dragging + background panning ---------- */
  const dragRef = useRef<{ id: string; moved: boolean } | null>(null);
  const panRef = useRef<{ px: number; py: number; vx: number; vy: number } | null>(null);
  const clickGuard = useRef(0);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const pan = panRef.current;
      if (pan) {
        setView({ k: viewRef.current.k, x: pan.vx + (e.clientX - pan.px), y: pan.vy + (e.clientY - pan.py) });
        return;
      }
      const drag = dragRef.current;
      const svg = svgRef.current;
      if (!drag || !svg) return;
      const rect = svg.getBoundingClientRect();
      const v = viewRef.current;
      const wx = (e.clientX - rect.left - v.x) / v.k;
      const wy = (e.clientY - rect.top - v.y) / v.k;
      const node = simNodesRef.current.find((n) => n.id === drag.id);
      if (!node) return;
      node.fx = wx;
      node.fy = wy;
      drag.moved = true;
    };

    const onUp = () => {
      if (panRef.current) {
        panRef.current = null;
        setPanning(false);
        return;
      }
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;
      const node = simNodesRef.current.find((n) => n.id === drag.id);
      if (node) {
        node.fx = null;
        node.fy = null;
      }
      simRef.current?.alphaTarget(0);
      if (drag.moved) clickGuard.current = performance.now();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, []);

  const onNodePointerDown = (e: React.PointerEvent, n: GNode) => {
    e.stopPropagation();
    const sim = simRef.current;
    const node = simNodesRef.current.find((x) => x.id === n.id);
    if (!sim || !node) return;
    dragRef.current = { id: n.id, moved: false };
    node.fx = node.x;
    node.fy = node.y;
    sim.alphaTarget(0.26).restart();
  };

  const onBackgroundPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    panRef.current = { px: e.clientX, py: e.clientY, vx: view.x, vy: view.y };
    setPanning(true);
  };

  /* ---------- wheel zoom centred on the pointer ---------- */
  // The <svg> only exists once there is data, so re-bind whenever that changes.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      setView((v) => {
        const factor = Math.exp(-e.deltaY * 0.0016);
        const k = clamp(v.k * factor, 0.32, 3.2);
        const ratio = k / v.k;
        return { k, x: px - (px - v.x) * ratio, y: py - (py - v.y) * ratio };
      });
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [graphSize]);

  /* ---------- highlight sets ---------- */
  const focusId = hoverId ?? selectedId;
  const hotNodes = useMemo(() => {
    if (!focusId) return null;
    const set = new Set<string>([focusId]);
    for (const l of visible.links) {
      if (l.source === focusId) set.add(l.target);
      if (l.target === focusId) set.add(l.source);
    }
    return set;
  }, [focusId, visible]);

  const hotLinks = useMemo(() => {
    if (!focusId) return null;
    const set = new Set<string>();
    for (const l of visible.links) {
      if (l.source === focusId || l.target === focusId) set.add(l.id);
    }
    return set;
  }, [focusId, visible]);

  /* ---------- controls ---------- */
  const centerOn = useCallback(
    (id: string, zoom?: number) => {
      const p = posRef.current.get(id);
      if (!p) return;
      const k = zoom ?? Math.max(1.15, viewRef.current.k);
      setView({ k, x: size.w / 2 - p.x * k, y: size.h / 2 - p.y * k });
    },
    [size.w, size.h],
  );

  const resetView = () => setView({ k: 1, x: 0, y: 0 });

  const relayout = () => {
    posRef.current.clear();
    setLayoutSeed((s) => s + 1);
    setView({ k: 1, x: 0, y: 0 });
  };

  const onSearch = (next: string) => {
    setQuery(next);
    const q = next.trim().toLowerCase();
    if (!q) return;
    const hit =
      visible.nodes.find((n) => n.label.toLowerCase() === q) ??
      visible.nodes.find((n) => n.label.toLowerCase().includes(q));
    if (!hit) return;
    setSelectedId(hit.id);
    centerOn(hit.id, Math.max(1.25, viewRef.current.k));
  };

  const selected = useMemo(
    () => (selectedId ? visible.nodes.find((n) => n.id === selectedId) ?? null : null),
    [selectedId, visible],
  );

  const selectedCategory = selected?.category ? categoryById[selected.category] : undefined;
  const selectedField = selected?.field ? byId[selected.field] : undefined;

  const selectedLinks = useMemo(() => {
    if (!selectedId) return [] as GLink[];
    return visible.links.filter((l) => l.source === selectedId || l.target === selectedId);
  }, [selectedId, visible]);

  const labelOf = (id: string): string => visible.nodes.find((n) => n.id === id)?.label ?? id;
  const isEmptyGraph = graphSize <= 1 && graph.emptyCategories.length >= schema.length;

  const viewportStyle: CSSProperties = {
    transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`,
    transition: panning ? "none" : undefined,
  };

  return (
    <div className="graph-page">
      <header className="gp-head">
        <div>
          <h1 className="graph-title">关系图谱</h1>
          <p className="gp-sub">把散落在各个模块里的信息连起来看：人物、设备、保单、账号，以及它们之间的关系</p>
        </div>
        <div className="gp-stats">
          <span className="gp-stat-num">{stats.nodeCount}</span> 个节点
          <span className="gp-stat-dot" role="presentation" />
          <span className="gp-stat-num">{stats.linkCount}</span> 条关系
          {scanning && <span className="gp-scanning">正在读取加密关系…</span>}
        </div>
      </header>

      <div className="gp-bar">
        <div className="gp-chips">
          {schema.map((c) => {
            const count = catCounts.get(c.id) ?? 0;
            const off = hiddenCats.has(c.id);
            return (
              <button
                key={c.id}
                className={"gp-chip" + (off ? " is-off" : "") + (count === 0 ? " is-quiet" : "")}
                onClick={() => toggleCat(c.id)}
                title={off ? "点击显示这个类别" : "点击隐藏这个类别"}
              >
                <span className="gp-chip-dot" style={{ background: categoryColor(c.id) }} />
                {c.name}
                {count > 0 && <span className="gp-chip-count">{count}</span>}
              </button>
            );
          })}
        </div>

        <div className="gp-tools">
          <label className="gp-search">
            <Search size={14} />
            <input
              value={query}
              onChange={(e) => onSearch(e.target.value)}
              placeholder="搜人物 / 设备 / 地点…"
              spellCheck={false}
            />
            {query && (
              <button className="gp-search-clear" onClick={() => setQuery("")} title="清空">
                <X size={13} />
              </button>
            )}
          </label>
          <button
            className={"btn btn-sm" + (showEmpty ? " btn-primary" : "")}
            onClick={() => setShowEmpty((v) => !v)}
            title="把还没有数据的类别也画出来（暗色）"
          >
            <Network size={14} />
            {showEmpty ? "隐藏空类别" : "显示空类别"}
          </button>
          <button className="btn btn-sm" onClick={resetView} title="回到默认视角">
            <Maximize2 size={14} />
            重置视图
          </button>
          <button className="btn btn-sm" onClick={relayout} title="重新计算布局">
            <RefreshCw size={14} />
            重新布局
          </button>
        </div>
      </div>

      <div className="gp-stage">
        <div className="gp-canvas" ref={wrapRef}>
          <div className="gp-stars" role="presentation" />

          {isEmptyGraph ? (
            <div className="gp-empty">
              <div className="gp-empty-orb" role="presentation" />
              <h2>图谱还是空的</h2>
              <p>
                关系图谱会把你已经录入的信息连成一张网。先填几个字段，或者直接告诉 AI，
                让它把家人、设备、保单录进来。
              </p>
              <div className="gp-empty-actions">
                <button className="btn btn-primary btn-md" onClick={() => navigate({ page: "category", id: "basic" })}>
                  去填写基本信息
                </button>
                <button className="btn btn-md" onClick={openAI}>
                  <Sparkles size={14} />
                  让 AI 帮我录入
                </button>
              </div>
            </div>
          ) : (
            <svg ref={svgRef} className="gp-svg" onPointerDown={onBackgroundPointerDown} role="presentation">
              <g className="gp-viewport" style={viewportStyle}>
                <g className="gp-links">
                  {visible.links.map((l) => {
                    const hot = hotLinks?.has(l.id) ?? false;
                    const dim = hotLinks ? !hot : false;
                    const ghost = visible.dimIds.has(l.target) || visible.dimIds.has(l.source);
                    return (
                      <line
                        key={l.id}
                        ref={(el) => {
                          if (el) edgeEls.current.set(l.id, el);
                          else edgeEls.current.delete(l.id);
                        }}
                        className={
                          "gp-link gp-link-" +
                          l.kind +
                          (hot ? " is-hot" : "") +
                          (dim ? " is-dim" : "") +
                          (ghost ? " is-ghost" : "")
                        }
                      />
                    );
                  })}
                </g>

                <g className="gp-nodes">
                  {visible.nodes.map((n) => {
                    const r = radiusOf(n);
                    const color = n.kind === "self" ? "var(--mint)" : categoryColor(n.category);
                    const hot = hotNodes ? hotNodes.has(n.id) : false;
                    const dim = hotNodes ? !hot : false;
                    const extra =
                      (n.id === selectedId ? " is-selected" : "") +
                      (visible.dimIds.has(n.id) ? " is-ghost" : "") +
                      (hot ? " is-hot" : "") +
                      (dim ? " is-dim" : "");
                    return (
                      <g
                        key={n.id}
                        ref={(el) => {
                          if (el) nodeEls.current.set(n.id, el);
                          else nodeEls.current.delete(n.id);
                        }}
                        className={"gp-node gp-node-" + n.kind + extra}
                        onPointerDown={(e) => onNodePointerDown(e, n)}
                        onClick={() => {
                          if (performance.now() - clickGuard.current < 240) return;
                          setSelectedId(n.id);
                        }}
                        onPointerEnter={() => setHoverId(n.id)}
                        onPointerLeave={() => setHoverId((prev) => (prev === n.id ? null : prev))}
                      >
                        {n.kind === "self" && <circle className="gp-halo" r={r + 6} style={{ fill: color }} />}
                        <circle className="gp-dot" r={r} style={{ fill: color }} />
                        {n.kind === "self" && (
                          <text className="gp-self-label" y={5}>
                            我
                          </text>
                        )}
                        {n.kind !== "self" && (
                          <text className="gp-label" y={r + 15}>
                            {n.label}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </g>
              </g>
            </svg>
          )}

          {!isEmptyGraph && (
            <div className="gp-hint">滚轮缩放 · 拖拽空白平移 · 拖节点调整位置 · 点击查看详情</div>
          )}

          {/* ---------- slide-in detail panel ---------- */}
          <aside className={"gp-detail" + (selected ? " is-open" : "")}>
            {selected && (
              <>
                <button className="gp-detail-close" onClick={() => setSelectedId(null)} title="关闭">
                  <X size={15} />
                </button>
                <div className="gp-detail-kind">
                  <span
                    className="gp-detail-dot"
                    style={{
                      background: selected.kind === "self" ? "var(--mint)" : categoryColor(selected.category),
                    }}
                  />
                  {KIND_LABEL[selected.kind]}
                </div>
                <h3 className="gp-detail-name">{selected.label}</h3>
                {selected.detail && <div className="gp-detail-sub">{selected.detail}</div>}

                <dl className="gp-detail-list">
                  <div>
                    <dt>所属类别</dt>
                    <dd>{selectedCategory?.name ?? "—"}</dd>
                  </div>
                  <div>
                    <dt>相关字段</dt>
                    <dd>{selectedField?.label ?? (selected.field ? selected.field : "—")}</dd>
                  </div>
                  <div>
                    <dt>关系数</dt>
                    <dd>{selectedLinks.length}</dd>
                  </div>
                </dl>

                {selectedLinks.length > 0 && (
                  <div className="gp-detail-rel">
                    <div className="gp-detail-rel-title">相关节点</div>
                    <div className="gp-detail-rel-list">
                      {selectedLinks.slice(0, 12).map((l) => {
                        const otherId = l.source === selected.id ? l.target : l.source;
                        return (
                          <button
                            key={l.id}
                            className={"gp-rel gp-rel-" + l.kind}
                            onClick={() => {
                              setSelectedId(otherId);
                              centerOn(otherId);
                            }}
                          >
                            {labelOf(otherId)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="gp-detail-actions">
                  <button
                    className="btn btn-primary btn-md btn-block"
                    disabled={!selected.category}
                    onClick={() => {
                      if (selected.category) navigate({ page: "category", id: selected.category });
                    }}
                  >
                    前往模块
                    <ArrowRight size={14} />
                  </button>
                  <button className="btn btn-md btn-block" onClick={openAI}>
                    <Sparkles size={14} />
                    让 AI 补充这个结点
                  </button>
                </div>
              </>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
