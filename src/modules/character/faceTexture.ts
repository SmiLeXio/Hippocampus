/**
 * Painted face for the character's head.
 *
 * The head is a sculpted sphere, so its UVs are plain equirectangular: the front of the face sits
 * at `u = 0.25`, the equator at `v = 0.5`, azimuth running from the character's right to its left
 * and elevation running bottom to top. Painting the whole face into that one canvas is what makes
 * a stylized 3D face read correctly — almond eyes with a dark lash line, a big brown iris with a
 * catch light, thick tapered brows, a small closed smile and soft cheek blush all become exact
 * 2D shapes instead of intersecting primitives (which is what made the earlier version look like
 * it was blinking).
 *
 * Everything is measured in radians of az/el on the head sphere, so the layout survives any change
 * to the head's radii. Nothing is loaded from disk — the canvas is painted at runtime.
 */
import * as THREE from "three";

const TAU = Math.PI * 2;

export const HEAD_TEXTURE_WIDTH = 2048;
export const HEAD_TEXTURE_HEIGHT = 1024;

/** Pixels per radian. Identical on both axes because the canvas is a 2:1 equirect. */
const PXR = HEAD_TEXTURE_WIDTH / TAU;

interface Point {
  x: number;
  y: number;
}

/** Azimuth/elevation on the head sphere → canvas pixel. */
function at(azimuth: number, elevation: number): Point {
  return {
    x: (0.25 + azimuth / TAU) * HEAD_TEXTURE_WIDTH,
    y: (0.5 - elevation / Math.PI) * HEAD_TEXTURE_HEIGHT,
  };
}

/** Eye layout, all in radians on the head sphere. */
const EYE = {
  azimuth: 0.42,
  elevation: -0.15,
  halfWidth: 0.3,
  upper: 0.17,
  lower: 0.132,
  iris: 0.186,
  pupil: 0.082,
} as const;

function sampleCubic(p0: Point, c0: Point, c1: Point, p1: Point, steps: number): Point[] {
  const out: Point[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const u = 1 - t;
    out.push({
      x: u * u * u * p0.x + 3 * u * u * t * c0.x + 3 * u * t * t * c1.x + t * t * t * p1.x,
      y: u * u * u * p0.y + 3 * u * u * t * c0.y + 3 * u * t * t * c1.y + t * t * t * p1.y,
    });
  }
  return out;
}

/** Fill a variable-width ribbon along a spine — brows, lip lines, lids. */
function taperedRibbon(ctx: CanvasRenderingContext2D, spine: Point[], halfWidths: number[], fill: string): void {
  if (spine.length < 2) return;
  const top: Point[] = [];
  const bottom: Point[] = [];
  for (let i = 0; i < spine.length; i += 1) {
    const p = spine[i];
    if (!p) continue;
    const prev = spine[Math.max(0, i - 1)] ?? p;
    const next = spine[Math.min(spine.length - 1, i + 1)] ?? p;
    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const len = Math.hypot(tx, ty) || 1;
    const nx = -ty / len;
    const ny = tx / len;
    const hw = halfWidths[Math.min(i, halfWidths.length - 1)] ?? 0;
    top.push({ x: p.x + nx * hw, y: p.y + ny * hw });
    bottom.push({ x: p.x - nx * hw, y: p.y - ny * hw });
  }
  const first = top[0];
  if (!first) return;
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (const p of top) ctx.lineTo(p.x, p.y);
  for (let i = bottom.length - 1; i >= 0; i -= 1) {
    const p = bottom[i];
    if (p) ctx.lineTo(p.x, p.y);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function softRadial(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, stops: [number, string][]): void {
  const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
  for (const [offset, color] of stops) g.addColorStop(offset, color);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fill();
}

// ---------------------------------------------------------------- eyes

function drawEye(ctx: CanvasRenderingContext2D, side: 1 | -1, hair: string): void {
  const c = at(side * EYE.azimuth, EYE.elevation);
  const w = EYE.halfWidth * PXR;
  const up = EYE.upper * PXR;
  const down = EYE.lower * PXR;
  const innerX = c.x - side * w;
  const outerX = c.x + side * w;
  const innerY = c.y + 0.026 * PXR;
  const outerY = c.y - 0.032 * PXR;

  const trace = (): void => {
    ctx.beginPath();
    ctx.moveTo(innerX, innerY);
    ctx.bezierCurveTo(
      innerX + side * w * 0.30,
      c.y - up * 1.00,
      outerX - side * w * 0.58,
      c.y - up * 1.22,
      outerX,
      outerY,
    );
    ctx.bezierCurveTo(
      outerX - side * w * 0.34,
      c.y + down * 1.20,
      innerX + side * w * 0.44,
      c.y + down * 1.16,
      innerX,
      innerY,
    );
    ctx.closePath();
  };

  // sclera
  trace();
  ctx.fillStyle = "#f8f4ef";
  ctx.fill();

  ctx.save();
  trace();
  ctx.clip();

  // lid shadow falling across the top of the eyeball
  const shade = ctx.createLinearGradient(0, c.y - up * 1.05, 0, c.y + down * 0.9);
  shade.addColorStop(0, "rgba(72, 56, 50, 0.62)");
  shade.addColorStop(0.34, "rgba(104, 84, 76, 0.18)");
  shade.addColorStop(0.72, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = shade;
  ctx.fillRect(c.x - w * 1.6, c.y - up * 1.6, w * 3.2, up * 1.6 + down * 1.6);

  // iris — slightly toward the nose so the gaze sits on the viewer
  const ir = EYE.iris * PXR;
  const ix = c.x - side * 0.014 * PXR;
  const iy = c.y - 0.004 * PXR;
  const irisFill = ctx.createRadialGradient(ix, iy + ir * 0.34, ir * 0.08, ix, iy, ir);
  irisFill.addColorStop(0, "#1d120c");
  irisFill.addColorStop(0.34, "#4a2a16");
  irisFill.addColorStop(0.68, "#7d4c27");
  irisFill.addColorStop(0.9, "#5b3519");
  irisFill.addColorStop(1, "#170e09");
  ctx.beginPath();
  ctx.arc(ix, iy, ir, 0, TAU);
  ctx.fillStyle = irisFill;
  ctx.fill();

  // warm crescent in the lower iris
  ctx.save();
  ctx.beginPath();
  ctx.arc(ix, iy, ir * 0.98, 0, TAU);
  ctx.clip();
  const glow = ctx.createRadialGradient(ix, iy + ir * 0.74, ir * 0.04, ix, iy + ir * 0.74, ir * 0.62);
  glow.addColorStop(0, "rgba(221, 165, 110, 0.66)");
  glow.addColorStop(1, "rgba(221, 165, 110, 0)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(ix, iy + ir * 0.72, ir * 0.7, 0, TAU);
  ctx.fill();
  ctx.restore();

  // pupil
  ctx.beginPath();
  ctx.arc(ix, iy, EYE.pupil * PXR, 0, TAU);
  ctx.fillStyle = "#0a0605";
  ctx.fill();

  // catch lights — the key light sits above and to the viewer's left, so both eyes agree
  ctx.fillStyle = "rgba(255, 255, 255, 0.96)";
  ctx.beginPath();
  ctx.arc(ix - ir * 0.36, iy - ir * 0.38, ir * 0.3, 0, TAU);
  ctx.fill();
  ctx.fillStyle = "rgba(255, 255, 255, 0.52)";
  ctx.beginPath();
  ctx.arc(ix + ir * 0.32, iy + ir * 0.36, ir * 0.14, 0, TAU);
  ctx.fill();

  // tear duct tint at the inner corner
  softRadial(ctx, innerX + side * w * 0.12, innerY - 0.004 * PXR, w * 0.3, [
    [0, "rgba(214, 132, 116, 0.5)"],
    [1, "rgba(214, 132, 116, 0)"],
  ]);

  ctx.restore();

  // upper lash line
  ctx.strokeStyle = hair;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = 0.044 * PXR;
  ctx.beginPath();
  ctx.moveTo(innerX + side * w * 0.03, innerY - 0.012 * PXR);
  ctx.bezierCurveTo(
    innerX + side * w * 0.3,
    c.y - up * 1.02,
    outerX - side * w * 0.58,
    c.y - up * 1.24,
    outerX,
    outerY,
  );
  ctx.stroke();

  // small outer flick
  ctx.lineWidth = 0.024 * PXR;
  ctx.beginPath();
  ctx.moveTo(outerX - side * w * 0.24, c.y - up * 0.82);
  ctx.quadraticCurveTo(outerX + side * w * 0.02, outerY - 0.012 * PXR, outerX + side * w * 0.1, outerY + 0.024 * PXR);
  ctx.stroke();

  // crease above the lid
  ctx.strokeStyle = "rgba(178, 118, 94, 0.5)";
  ctx.lineWidth = 0.015 * PXR;
  ctx.beginPath();
  ctx.moveTo(innerX + side * w * 0.16, c.y - up * 1.5);
  ctx.bezierCurveTo(
    innerX + side * w * 0.5,
    c.y - up * 1.95,
    outerX - side * w * 0.5,
    c.y - up * 1.98,
    outerX - side * w * 0.02,
    c.y - up * 1.3,
  );
  ctx.stroke();

  // lower lid
  ctx.strokeStyle = "rgba(166, 106, 84, 0.42)";
  ctx.lineWidth = 0.013 * PXR;
  ctx.beginPath();
  ctx.moveTo(innerX + side * w * 0.14, innerY + down * 0.8);
  ctx.bezierCurveTo(
    innerX + side * w * 0.5,
    c.y + down * 1.26,
    outerX - side * w * 0.42,
    c.y + down * 1.3,
    outerX,
    outerY + down * 0.62,
  );
  ctx.stroke();
}

// ---------------------------------------------------------------- brows

function drawBrow(ctx: CanvasRenderingContext2D, side: 1 | -1, hair: string): void {
  const inner = at(side * 0.13, 0.33);
  const outer = at(side * 0.8, 0.4);
  const spine = sampleCubic(
    inner,
    at(side * 0.3, 0.45),
    at(side * 0.6, 0.51),
    outer,
    26,
  );
  // thick at the inner head, thinning to a soft point at the temple
  const halfWidths = spine.map((_, i) => {
    const t = i / (spine.length - 1);
    const profile = 0.105 + 0.03 * Math.sin(Math.PI * Math.min(1, t * 1.25)) - 0.085 * Math.pow(t, 2.4);
    return profile * PXR;
  });
  taperedRibbon(ctx, spine, halfWidths.map((h) => h * 1.16), "rgba(38, 28, 24, 0.32)");
  taperedRibbon(ctx, spine, halfWidths, hair);
}

// ---------------------------------------------------------------- mouth

function drawMouth(ctx: CanvasRenderingContext2D): void {
  const left = at(-0.265, -0.508);
  const right = at(0.275, -0.478);
  const spine = sampleCubic(left, at(-0.105, -0.606), at(0.115, -0.598), right, 26);
  const halfWidths = spine.map((_, i) => {
    const t = i / (spine.length - 1);
    return (0.007 + 0.019 * Math.sin(Math.PI * t)) * PXR;
  });

  // lower lip: a soft warm shape sitting under the line
  const lipTop = spine;
  const lipBottom: Point[] = [];
  for (let i = 0; i < lipTop.length; i += 1) {
    const p = lipTop[i];
    if (!p) continue;
    const t = i / (lipTop.length - 1);
    lipBottom.push({ x: p.x, y: p.y + Math.sin(Math.PI * t) * 0.062 * PXR });
  }
  ctx.beginPath();
  const firstLip = lipTop[0];
  if (firstLip) {
    ctx.moveTo(firstLip.x, firstLip.y);
    for (const p of lipTop) ctx.lineTo(p.x, p.y);
    for (let i = lipBottom.length - 1; i >= 0; i -= 1) {
      const p = lipBottom[i];
      if (p) ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.fillStyle = "rgba(206, 128, 110, 0.42)";
    ctx.fill();
  }

  // upper lip: a thin shadow above the line
  const upper: Point[] = lipTop.map((p, i) => {
    const t = i / (lipTop.length - 1);
    return { x: p.x, y: p.y - Math.sin(Math.PI * t) * 0.03 * PXR };
  });
  ctx.beginPath();
  const firstUpper = upper[0];
  if (firstUpper) {
    ctx.moveTo(firstUpper.x, firstUpper.y);
    for (const p of upper) ctx.lineTo(p.x, p.y);
    for (let i = lipTop.length - 1; i >= 0; i -= 1) {
      const p = lipTop[i];
      if (p) ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.fillStyle = "rgba(190, 112, 94, 0.3)";
    ctx.fill();
  }

  // the smile line itself
  taperedRibbon(ctx, spine, halfWidths, "rgba(150, 82, 66, 0.86)");

  // a touch of highlight on the lower lip
  const hl = at(0.0, -0.6);
  softRadial(ctx, hl.x, hl.y, 0.14 * PXR, [
    [0, "rgba(255, 226, 214, 0.42)"],
    [1, "rgba(255, 226, 214, 0)"],
  ]);
}

// ---------------------------------------------------------------- entry

export interface FacePalette {
  skin: string;
  hair: string;
}

/**
 * Paint the whole head albedo. `skin` and `hair` are CSS colours so the face keeps matching the
 * material colours the rest of the body uses.
 */
export function createHeadAlbedoTexture(palette: FacePalette): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = HEAD_TEXTURE_WIDTH;
  canvas.height = HEAD_TEXTURE_HEIGHT;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    ctx.fillStyle = palette.skin;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // soft modelling: slightly deeper tone at the temples, forehead top and jaw
    for (const side of [1, -1] as const) {
      const temple = at(side * 0.95, 0.55);
      softRadial(ctx, temple.x, temple.y, 0.85 * PXR, [
        [0, "rgba(196, 132, 106, 0.3)"],
        [1, "rgba(196, 132, 106, 0)"],
      ]);
      const jaw = at(side * 0.5, -0.95);
      softRadial(ctx, jaw.x, jaw.y, 0.7 * PXR, [
        [0, "rgba(198, 134, 108, 0.26)"],
        [1, "rgba(198, 134, 108, 0)"],
      ]);
    }

    // warm cheeks
    for (const side of [1, -1] as const) {
      const cheek = at(side * 0.64, -0.42);
      softRadial(ctx, cheek.x, cheek.y, 0.3 * PXR, [
        [0, "rgba(226, 118, 102, 0.34)"],
        [0.62, "rgba(226, 118, 102, 0.16)"],
        [1, "rgba(226, 118, 102, 0)"],
      ]);
    }

    // nose: soft shadow under the tip and two nostril ticks
    const under = at(0.0, -0.47);
    softRadial(ctx, under.x, under.y, 0.2 * PXR, [
      [0, "rgba(176, 106, 82, 0.34)"],
      [1, "rgba(176, 106, 82, 0)"],
    ]);
    for (const side of [1, -1] as const) {
      const n = at(side * 0.06, -0.44);
      ctx.fillStyle = "rgba(120, 66, 50, 0.5)";
      ctx.beginPath();
      ctx.ellipse(n.x, n.y, 0.026 * PXR, 0.015 * PXR, side * 0.4, 0, TAU);
      ctx.fill();
    }
    // bridge highlight
    const bridge = at(0.0, -0.28);
    softRadial(ctx, bridge.x, bridge.y, 0.16 * PXR, [
      [0, "rgba(255, 232, 214, 0.3)"],
      [1, "rgba(255, 232, 214, 0)"],
    ]);

    for (const side of [1, -1] as const) drawBrow(ctx, side, palette.hair);
    for (const side of [1, -1] as const) drawEye(ctx, side, palette.hair);
    drawMouth(ctx);

    // chin dimple hint
    const chin = at(0.0, -0.92);
    softRadial(ctx, chin.x, chin.y, 0.16 * PXR, [
      [0, "rgba(255, 228, 210, 0.24)"],
      [1, "rgba(255, 228, 210, 0)"],
    ]);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.name = "head-albedo";
  return texture;
}
