import { useEffect, useRef } from "react";
import * as THREE from "three";
import {
  CHARACTER_HEIGHT_M,
  createCharacterRig,
  type BulkTarget,
  type CharacterRig,
} from "./character/createCharacterModel";
import "./figure3d.css";

export interface Figure3DProps {
  /** 身高（cm），140–210 → 整体缩放 */
  heightCm?: number;
  /** 体重（kg），与体脂率一起决定躯干 / 手臂粗细 */
  weightKg?: number;
  bodyFatRate?: number;
  /** "女" 只做极轻微的处理（这个角色不换装、不改特征） */
  gender?: string;
  age?: number | null;
  /** 换装预设 id（见 character/OUTFIT_PRESETS），默认开衫套装 */
  outfit?: string;
  className?: string;
}

interface FigureTargets {
  heightCm: number;
  weightKg: number;
  bodyFatRate: number;
  female: boolean;
}

interface Derived {
  /** 身高相对基准（174cm）的缩放 */
  height: number;
  torso: number;
  belly: number;
  limbs: number;
  head: number;
}

const MINT = 0x2fd9b4;
const NAVY_DEEP = 0x0e2547;

const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));

function derive(t: FigureTargets): Derived {
  const height = clamp(t.heightCm / (CHARACTER_HEIGHT_M * 100), 0.8, 1.18);
  const hM = Math.max(0.6, t.heightCm / 100);
  const bmi = t.weightKg / (hM * hM);
  const bmiT = clamp((bmi - 22) / 10, -0.8, 1.6);
  const fatT = clamp((t.bodyFatRate - 20) / 16, -0.8, 1.6);
  const bulk = clamp(1 + bmiT * 0.3 + fatT * 0.26, 0.62, 1.85);
  // 柔和的性别差异：不改服装，只收一点肩宽与四肢粗细
  const femTorso = t.female ? 0.96 : 1;
  const femLimbs = t.female ? 0.94 : 1;
  return {
    height,
    torso: clamp((0.9 + 0.34 * (bulk - 1)) * femTorso, 0.72, 1.45),
    belly: clamp(0.82 + 0.72 * (bulk - 1), 0.6, 1.7),
    limbs: clamp((0.86 + 0.4 * (bulk - 1)) * femLimbs, 0.68, 1.55),
    head: clamp(1 + 0.16 * (bulk - 1), 0.92, 1.14),
  };
}

function radialTexture(inner: string, outer: string): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, inner);
    g.addColorStop(0.55, inner);
    g.addColorStop(1, outer);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function disposeMaterial(m: THREE.Material) {
  const maybeTex = m as THREE.Material & { map?: THREE.Texture | null };
  if (maybeTex.map) maybeTex.map.dispose();
  m.dispose();
}

/** Procedural Pixar-style figure standing on a mint-lit base. */
export function Figure3D({
  heightCm = 170,
  weightKg = 65,
  bodyFatRate = 20,
  gender = "",
  age = null,
  outfit = "cardigan",
  className = "",
}: Figure3DProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const rigRef = useRef<CharacterRig | null>(null);
  const outfitRef = useRef(outfit);
  const targetsRef = useRef<FigureTargets>({
    heightCm,
    weightKg,
    bodyFatRate,
    female: gender === "女",
  });
  const applyRef = useRef<(d: Derived) => void>(() => {});

  // age 仍保留在 props 里（页面照旧传），这一版素体不再用年龄做灰发，避免破坏参考配色
  void age;

  // 换装：props 变化时直接切层，不重建场景
  useEffect(() => {
    outfitRef.current = outfit;
    rigRef.current?.setOutfit(outfit);
  }, [outfit]);

  useEffect(() => {
    const next: FigureTargets = {
      heightCm,
      weightKg,
      bodyFatRate,
      female: gender === "女",
    };
    targetsRef.current = next;
    applyRef.current(derive(next));
  }, [heightCm, weightKg, bodyFatRate, gender]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
    camera.position.set(0, 1.35, 5.6);
    camera.lookAt(0, 1.06, 0);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;
    const canvas = renderer.domElement;
    canvas.className = "figure3d-canvas";
    host.appendChild(canvas);

    // ---- lights ---------------------------------------------------------
    scene.add(new THREE.HemisphereLight(0xe4f6ff, 0x0a1a33, 1.05));
    const key = new THREE.DirectionalLight(0xfff6ea, 2.1);
    key.position.set(2.2, 3.6, 3.2);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x2fd9b4, 0.85);
    rim.position.set(-2.6, 1.6, -2.4);
    scene.add(rim);
    const fill = new THREE.DirectionalLight(0x9fc4ff, 0.5);
    fill.position.set(-1.8, 1.9, 3.0);
    scene.add(fill);

    // ---- base -----------------------------------------------------------
    const baseGeo = new THREE.CylinderGeometry(0.62, 0.7, 0.14, 64);
    const baseMat = new THREE.MeshStandardMaterial({ color: NAVY_DEEP, roughness: 0.42, metalness: 0.32 });
    const base = new THREE.Mesh(baseGeo, baseMat);
    base.position.y = -0.07;
    scene.add(base);

    const glowTex = radialTexture("rgba(47,217,180,0.95)", "rgba(47,217,180,0)");
    const glowGeo = new THREE.CircleGeometry(0.78, 56);
    const glowMat = new THREE.MeshBasicMaterial({
      map: glowTex,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0.72,
    });
    const glow = new THREE.Mesh(glowGeo, glowMat);
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = 0.012;
    scene.add(glow);

    const shadowTex = radialTexture("rgba(0,0,0,0.62)", "rgba(0,0,0,0)");
    const shadowGeo = new THREE.CircleGeometry(0.52, 44);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.72,
    });
    const underShadow = new THREE.Mesh(shadowGeo, shadowMat);
    underShadow.rotation.x = -Math.PI / 2;
    underShadow.position.y = 0.008;
    scene.add(underShadow);

    const ringGeo = new THREE.TorusGeometry(0.63, 0.009, 8, 80);
    const ringMat = new THREE.MeshBasicMaterial({ color: MINT, transparent: true, opacity: 0.5 });
    const baseRing = new THREE.Mesh(ringGeo, ringMat);
    baseRing.rotation.x = Math.PI / 2;
    baseRing.position.y = 0.014;
    scene.add(baseRing);

    // ---- figure ---------------------------------------------------------
    const pivot = new THREE.Group();
    scene.add(pivot);
    const rig = createCharacterRig();
    rigRef.current = rig;
    rig.setOutfit(outfitRef.current);
    pivot.add(rig.root);

    // ---- pointer interaction --------------------------------------------
    let rotY = -0.22;
    let velY = 0;
    let tilt = 0.05;
    let tiltTarget = 0.05;
    let dragging = false;
    let lastPx = 0;
    let lastPy = 0;
    let lastMoveAt = 0;

    const onDown = (e: PointerEvent) => {
      if (e.button !== undefined && e.button !== 0) return;
      dragging = true;
      lastPx = e.clientX;
      lastPy = e.clientY;
      lastMoveAt = performance.now();
      velY = 0;
      canvas.setPointerCapture(e.pointerId);
      host.classList.add("is-dragging");
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastPx;
      const dy = e.clientY - lastPy;
      lastPx = e.clientX;
      lastPy = e.clientY;
      const now = performance.now();
      const dt = Math.max(8, now - lastMoveAt) / 1000;
      lastMoveAt = now;
      const delta = dx * 0.0085;
      rotY += delta;
      velY = clamp(delta / dt, -6, 6);
      tiltTarget = clamp(tiltTarget + dy * 0.0035, -0.32, 0.42);
    };
    const onUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      host.classList.remove("is-dragging");
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      if (performance.now() - lastMoveAt > 120) velY = 0;
    };

    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);

    // ---- sizing / camera framing ----------------------------------------
    let viewHeight = 1.9;
    let viewWidth = 1;
    const camTarget = new THREE.Vector3(0, 1.06, 0);
    const frame = () => {
      const h = viewHeight;
      camTarget.set(0, h * 0.52, 0);
      const aspect = Math.max(0.45, viewWidth);
      const dist = Math.max(3.0, (h * 1.45) / Math.tan((camera.fov * Math.PI) / 360) / 2 / Math.min(1, aspect * 1.7));
      camera.position.set(0, camTarget.y + 0.16, dist);
      camera.lookAt(camTarget);
      camera.updateProjectionMatrix();
    };

    const resize = () => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (w < 2 || h < 2) return;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);
      viewWidth = w / h;
      camera.aspect = viewWidth;
      frame();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    // ---- data-driven shape ----------------------------------------------
    let currentHeight = 1;
    const applyTarget = (d: Derived) => {
      const bulk: BulkTarget = {
        height: d.height,
        torso: d.torso,
        belly: d.belly,
        limbs: d.limbs,
        head: d.head,
      };
      rig.setBulk(bulk);
    };
    applyRef.current = applyTarget;
    applyTarget(derive(targetsRef.current));

    // ---- animation loop -------------------------------------------------
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    const autoSpin = reduced ? 0.04 : 0.26;

    let raf = 0;
    let last = performance.now();

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.06, Math.max(0.001, (now - last) / 1000));
      last = now;
      const t = now / 1000;

      // 加载瞬间从默认比例平滑长到目标体型（rig 内部自己缓动）
      rig.update(reduced ? dt * 0.12 : dt);

      if (!dragging) {
        rotY += (autoSpin + velY) * dt;
        velY *= Math.exp(-3.4 * dt);
        if (Math.abs(velY) < 0.002) velY = 0;
        tiltTarget = THREE.MathUtils.damp(tiltTarget, 0, 0.8, dt);
      }
      tilt = THREE.MathUtils.damp(tilt, tiltTarget, 9, dt);
      pivot.rotation.y = rotY;
      pivot.rotation.x = tilt;

      // 相机随身高轻微跟随
      const targetHeight = Math.max(1, CHARACTER_HEIGHT_M * currentHeight);
      currentHeight = THREE.MathUtils.damp(currentHeight, rig.root.scale.y || 1, 3.2, dt);
      viewHeight = THREE.MathUtils.damp(viewHeight, targetHeight * 1.06, 3, dt);
      frame();

      glowMat.opacity = 0.62 + Math.sin(t * 0.9) * 0.12;
      ringMat.opacity = 0.4 + Math.sin(t * 0.9) * 0.12;

      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(tick);

    // ---- cleanup --------------------------------------------------------
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      applyRef.current = () => {};
      rigRef.current = null;
      rig.dispose();
      baseGeo.dispose();
      glowGeo.dispose();
      shadowGeo.dispose();
      ringGeo.dispose();
      disposeMaterial(baseMat);
      disposeMaterial(glowMat);
      disposeMaterial(shadowMat);
      disposeMaterial(ringMat);
      glowTex.dispose();
      shadowTex.dispose();
      renderer.dispose();
      if (canvas.parentElement === host) host.removeChild(canvas);
    };
  }, []);

  return <div ref={hostRef} className={"figure3d " + className} aria-label="可拖拽旋转的三维人物模型" />;
}
