import { useEffect, useMemo, useRef } from "react";
import "./character2d.css";
import { bmiOf } from "../lib/format";

// —— 裁切好的透明图层（941×1672，全部像素对齐）——————————————
import cardiganBody from "../assets/character/cardigan/body.webp";
import cardiganTee from "../assets/character/cardigan/tee.webp";
import cardiganPants from "../assets/character/cardigan/pants.webp";
import cardiganOuter from "../assets/character/cardigan/cardigan.webp";
import cardiganShoes from "../assets/character/cardigan/shoes.webp";
import cardiganGlasses from "../assets/character/cardigan/glasses.webp";
import cardiganHair from "../assets/character/cardigan/hair.webp";
import hoodieFull from "../assets/character/hoodie/full.webp";
import hoodieHair from "../assets/character/hoodie/hair.webp";
import suitFull from "../assets/character/suit/full.webp";
import suitHair from "../assets/character/suit/hair.webp";
import winterFull from "../assets/character/winter/full.webp";
import winterHair from "../assets/character/winter/hair.webp";
import summerFull from "../assets/character/summer/full.webp";
import summerHair from "../assets/character/summer/hair.webp";

export interface OutfitLayer {
  src: string;
  /** 视差深度（0 = 基底，越大越靠前：倾斜时位移越多） */
  depth: number;
  kind?: "base" | "hair" | "glasses" | "outer";
}

export interface OutfitDef {
  id: string;
  label: string;
  /** 这套衣服的氛围光颜色 */
  accent: string;
  layers: OutfitLayer[];
}

/** 所有可换的套装（HealthPage 的换装 chips 直接从这里渲染）。 */
export const OUTFITS: OutfitDef[] = [
  {
    id: "cardigan",
    label: "开衫日常",
    accent: "#2fd9b4",
    layers: [
      { src: cardiganBody, depth: 0, kind: "base" },
      { src: cardiganTee, depth: 0.9 },
      { src: cardiganPants, depth: 0.9 },
      { src: cardiganOuter, depth: 2.2, kind: "outer" },
      { src: cardiganShoes, depth: 0.9 },
      { src: cardiganGlasses, depth: 3.3, kind: "glasses" },
      { src: cardiganHair, depth: 4.2, kind: "hair" },
    ],
  },
  {
    id: "hoodie",
    label: "卫衣休闲",
    accent: "#6fd8ae",
    layers: [
      { src: hoodieFull, depth: 0, kind: "base" },
      { src: hoodieHair, depth: 4.2, kind: "hair" },
    ],
  },
  {
    id: "suit",
    label: "正装",
    accent: "#5aa9ff",
    layers: [
      { src: suitFull, depth: 0, kind: "base" },
      { src: suitHair, depth: 4.2, kind: "hair" },
    ],
  },
  {
    id: "winter",
    label: "冬装",
    accent: "#e0a35c",
    layers: [
      { src: winterFull, depth: 0, kind: "base" },
      { src: winterHair, depth: 4.2, kind: "hair" },
    ],
  },
  {
    id: "summer",
    label: "夏日",
    accent: "#ffc857",
    layers: [
      { src: summerFull, depth: 0, kind: "base" },
      { src: summerHair, depth: 4.2, kind: "hair" },
    ],
  },
];

export interface Character2DProps {
  /** 身高（cm），140–210 → 整体纵向缩放 */
  heightCm?: number;
  /** 体重（kg）+ 体脂率 → 轻微横向胖瘦 */
  weightKg?: number;
  bodyFatRate?: number;
  gender?: string;
  age?: number | null;
  /** 换装预设 id（见 OUTFITS），默认开衫日常 */
  outfit?: string;
  className?: string;
}

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n));
}

const PARTICLE_SEEDS = [12, 27, 38, 51, 63, 71, 22, 84, 9, 45, 58, 77];

/**
 * 2D 分层角色 + "2 渲染 3" 的视差卡效果：
 * 指针移动时整个立绘在 3D 透视里倾斜，不同深度图层（头发 / 眼镜 / 外套）产生错位，
 * 叠加随指针移动的高光、氛围光、底座光环、呼吸和漂浮微粒 —— 平面立绘因此有了立体感。
 */
export function Character2D({
  heightCm = 170,
  weightKg = 65,
  bodyFatRate = 20,
  outfit = "cardigan",
  className = "",
}: Character2DProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const current = OUTFITS.find((o) => o.id === outfit) ?? OUTFITS[0]!;

  // 数据驱动：身高 → 纵向比例；BMI/体脂 → 轻微横向胖瘦（纯 CSS 过渡，不重排）
  const h = clamp(heightCm, 140, 210);
  const heightScale = 0.93 + ((h - 140) / 70) * 0.13; // 0.93 – 1.06
  const bmi = bmiOf(h, Math.max(35, weightKg)) ?? 21.5;
  const widthScale = clamp(1 + (bmi - 21.5) * 0.006 + (bodyFatRate - 20) * 0.0018, 0.95, 1.07);

  // 预加载所有套装图，切换时零等待
  useEffect(() => {
    for (const o of OUTFITS) {
      for (const l of o.layers) {
        const img = new Image();
        img.src = l.src;
      }
    }
  }, []);

  const particles = useMemo(
    () =>
      PARTICLE_SEEDS.map((x, i) => ({
        left: `${x}%`,
        bottom: `${6 + ((x * 7) % 42)}%`,
        size: 2 + (i % 3),
        dur: `${6 + (i % 5) * 1.3}s`,
        delay: `${(i * 0.7) % 5}s`,
      })),
    [],
  );

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = stageRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;
    const nx = clamp(((e.clientX - r.left) / r.width) * 2 - 1, -1, 1);
    const ny = clamp(((e.clientY - r.top) / r.height) * 2 - 1, -1, 1);
    el.style.setProperty("--px", nx.toFixed(3));
    el.style.setProperty("--py", ny.toFixed(3));
    el.style.setProperty("--ry", (nx * 13).toFixed(2) + "deg");
    el.style.setProperty("--rx", (-ny * 9).toFixed(2) + "deg");
    el.style.setProperty("--mx", (((nx + 1) / 2) * 100).toFixed(1) + "%");
    el.style.setProperty("--my", (((ny + 1) / 2) * 100).toFixed(1) + "%");
  };

  const onLeave = () => {
    const el = stageRef.current;
    if (!el) return;
    el.style.setProperty("--px", "0");
    el.style.setProperty("--py", "0");
    el.style.setProperty("--ry", "0deg");
    el.style.setProperty("--rx", "0deg");
    el.style.setProperty("--mx", "50%");
    el.style.setProperty("--my", "30%");
  };

  return (
    <div
      ref={stageRef}
      className={"c2d " + className}
      style={{ ["--accent" as string]: current.accent }}
      onPointerMove={onMove}
      onPointerLeave={onLeave}
    >
      {/* 氛围光 */}
      <div className="c2d-aura" aria-hidden />
      {/* 底座光环（2D 画出来的"舞台"） */}
      <div className="c2d-rings" aria-hidden>
        <span className="c2d-ring c2d-ring-a" />
        <span className="c2d-ring c2d-ring-b" />
        <span className="c2d-ring-core" />
      </div>
      {/* 地面接触阴影 */}
      <div className="c2d-ground" aria-hidden />

      {/* 3D 透视倾斜容器 */}
      <div className="c2d-tilt">
        <div
          className="c2d-scale"
          style={{ transform: `scale(${widthScale.toFixed(3)}, ${heightScale.toFixed(3)})` }}
        >
          <div className="c2d-figure" key={current.id}>
            {current.layers.map((l, i) => (
              <div
                key={i}
                className={"c2d-layer" + (l.kind ? " c2d-kind-" + l.kind : "")}
                style={{ ["--d" as string]: l.depth, zIndex: i + 1 }}
              >
                <img
                  className={"c2d-img" + (l.kind === "hair" ? " c2d-img-hair" : "")}
                  src={l.src}
                  alt=""
                  draggable={false}
                />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 随指针移动的高光 */}
      <div className="c2d-sheen" aria-hidden />
      {/* 漂浮微粒 */}
      <div className="c2d-particles" aria-hidden>
        {particles.map((p, i) => (
          <span
            key={i}
            style={{
              left: p.left,
              bottom: p.bottom,
              width: p.size,
              height: p.size,
              animationDuration: p.dur,
              animationDelay: p.delay,
            }}
          />
        ))}
      </div>
    </div>
  );
}
