/**
 * Character materials. Every surface response is a runtime `CanvasTexture` painted in code — no
 * image files, no external model assets — so the whole figure stays one self-contained module.
 *
 * Colours were sampled from the reference layers (`layers/*.png`): skin #ecb196, tee #e2d4d0,
 * cardigan #282426, trousers #2d282a, hair #2a2527. Albedos are pushed slightly brighter than the
 * samples because the samples already contain the reference render's shading.
 */
import * as THREE from "three";
import { heightCanvasToNormalTexture, seededRandom } from "./geometry";
import { createHeadAlbedoTexture } from "./faceTexture";

export interface CharacterMaterialSet {
  skin: THREE.MeshPhysicalMaterial;
  /** Head skin carrying the painted face (eyes, brows, mouth, blush). */
  face: THREE.MeshPhysicalMaterial;
  hair: THREE.MeshPhysicalMaterial;
  glassesFrame: THREE.MeshPhysicalMaterial;
  lens: THREE.MeshPhysicalMaterial;
  tee: THREE.MeshPhysicalMaterial;
  cardigan: THREE.MeshPhysicalMaterial;
  pants: THREE.MeshPhysicalMaterial;
  belt: THREE.MeshPhysicalMaterial;
  buckle: THREE.MeshPhysicalMaterial;
  underwear: THREE.MeshPhysicalMaterial;
  shoeCanvas: THREE.MeshPhysicalMaterial;
  shoeRubber: THREE.MeshPhysicalMaterial;
  shoeLine: THREE.MeshPhysicalMaterial;
  all: THREE.Material[];
  textures: THREE.Texture[];
  dispose(): void;
}

/** Base skin colour, shared by the body material and the painted head. */
export const SKIN_HEX = 0xf2c3a1;
/** Hair colour, shared by the hair material and the painted brows/lashes. */
export const HAIR_HEX = 0x2b2426;

function canvas2d(size: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D | null } {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  return { canvas, ctx: canvas.getContext("2d") };
}

/** Tileable woven-cloth height field: two crossed sine families plus a twill stagger. */
function weaveHeightCanvas(size: number, threads: number, twill: number): HTMLCanvasElement {
  const { canvas, ctx } = canvas2d(size);
  if (!ctx) return canvas;
  const image = ctx.createImageData(size, size);
  const cell = size / threads;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const fx = (x / size) * threads * Math.PI * 2;
      const fy = (y / size) * threads * Math.PI * 2;
      const column = Math.floor(x / cell);
      const stagger = (column % 2 === 0 ? 1 : -1) * twill;
      const warp = Math.sin(fx) * 0.5 + 0.5;
      const weft = Math.sin(fy + stagger) * 0.5 + 0.5;
      const value = 0.5 + 0.32 * (warp * weft - 0.25) + 0.18 * Math.sin(fx * 2) * Math.sin(fy * 2);
      const channel = Math.max(0, Math.min(255, Math.round(value * 255)));
      const offset = (y * size + x) * 4;
      image.data[offset] = channel;
      image.data[offset + 1] = channel;
      image.data[offset + 2] = channel;
      image.data[offset + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

/** Lens: mostly clear with a soft diagonal reflection band, so the glasses read as glass. */
function lensTexture(): THREE.CanvasTexture {
  const size = 128;
  const { canvas, ctx } = canvas2d(size);
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    const band = ctx.createLinearGradient(0, size * 0.85, size * 0.85, 0);
    band.addColorStop(0, "rgba(214,236,244,0.04)");
    band.addColorStop(0.36, "rgba(238,250,255,0.42)");
    band.addColorStop(0.5, "rgba(255,255,255,0.6)");
    band.addColorStop(0.64, "rgba(226,244,250,0.26)");
    band.addColorStop(1, "rgba(206,230,240,0.04)");
    ctx.fillStyle = band;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size * 0.49, 0, Math.PI * 2);
    ctx.fill();

    const rim = ctx.createRadialGradient(size / 2, size / 2, size * 0.3, size / 2, size / 2, size * 0.5);
    rim.addColorStop(0, "rgba(198,226,238,0)");
    rim.addColorStop(1, "rgba(198,226,238,0.26)");
    ctx.fillStyle = rim;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size * 0.49, 0, Math.PI * 2);
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Subtle cloth albedo breakup: a woven two-tone field used as `map` on the cloth materials. */
function clothAlbedoTexture(baseHex: string, threadHex: string, threads: number): THREE.CanvasTexture {
  const size = 128;
  const { canvas, ctx } = canvas2d(size);
  if (ctx) {
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, size, size);
    ctx.globalAlpha = 0.14;
    ctx.fillStyle = threadHex;
    const step = size / threads;
    for (let i = 0; i < threads; i += 1) {
      ctx.fillRect(i * step, 0, step * 0.42, size);
      ctx.fillRect(0, i * step, size, step * 0.42);
    }
    ctx.globalAlpha = 1;
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/** Knit surface for the tee: fine horizontal ribs rather than a plain weave. */
function ribHeightCanvas(size: number, ribs: number): HTMLCanvasElement {
  const { canvas, ctx } = canvas2d(size);
  if (!ctx) return canvas;
  const image = ctx.createImageData(size, size);
  const rand = seededRandom(0x7b1e);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const rib = Math.sin((y / size) * ribs * Math.PI * 2) * 0.5 + 0.5;
      const fine = Math.sin((x / size) * ribs * 3 * Math.PI * 2) * 0.5 + 0.5;
      const noise = (rand() - 0.5) * 0.08;
      const value = 0.45 + 0.4 * rib * 0.7 + 0.14 * fine + noise;
      const channel = Math.max(0, Math.min(255, Math.round(value * 255)));
      const offset = (y * size + x) * 4;
      image.data[offset] = channel;
      image.data[offset + 1] = channel;
      image.data[offset + 2] = channel;
      image.data[offset + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

export function createCharacterMaterials(): CharacterMaterialSet {
  const textures: THREE.Texture[] = [];
  const track = <T extends THREE.Texture>(texture: T): T => {
    textures.push(texture);
    return texture;
  };

  const cloth = (
    base: number,
    roughness: number,
    options: {
      threads: number;
      twill?: number;
      normalStrength?: number;
      repeat?: number;
      sheen?: number;
      sheenColor?: number;
    },
  ) => {
    const weave = track(
      heightCanvasToNormalTexture(weaveHeightCanvas(128, options.threads, options.twill ?? 1.6), 2.4, options.repeat ?? 1),
    );
    const albedo = track(clothAlbedoTexture(`#${new THREE.Color(base).getHexString()}`, "#ffffff", options.threads));
    albedo.repeat.setScalar(options.repeat ?? 1);
    return new THREE.MeshPhysicalMaterial({
      color: base,
      map: albedo,
      roughness,
      metalness: 0,
      normalMap: weave,
      normalScale: new THREE.Vector2(options.normalStrength ?? 0.5, options.normalStrength ?? 0.5),
      sheen: options.sheen ?? 0.4,
      sheenColor: new THREE.Color(options.sheenColor ?? 0xffffff),
      sheenRoughness: 0.85,
      flatShading: false,
    });
  };

  const skin = new THREE.MeshPhysicalMaterial({
    color: SKIN_HEX,
    roughness: 0.58,
    metalness: 0,
    sheen: 0.5,
    sheenColor: new THREE.Color(0xffc7a2),
    sheenRoughness: 0.78,
    clearcoat: 0.05,
    clearcoatRoughness: 0.64,
  });

  const faceMap = track(
    createHeadAlbedoTexture({ skin: `#${new THREE.Color(SKIN_HEX).getHexString()}`, hair: "#241d1b" }),
  );
  const face = new THREE.MeshPhysicalMaterial({
    map: faceMap,
    roughness: 0.56,
    metalness: 0,
    sheen: 0.44,
    sheenColor: new THREE.Color(0xffc7a2),
    sheenRoughness: 0.78,
    clearcoat: 0.06,
    clearcoatRoughness: 0.6,
  });

  const hair = new THREE.MeshPhysicalMaterial({
    color: HAIR_HEX,
    roughness: 0.42,
    metalness: 0,
    sheen: 0.55,
    sheenColor: new THREE.Color(0x6d6376),
    sheenRoughness: 0.5,
    clearcoat: 0.22,
    clearcoatRoughness: 0.42,
  });

  const glassesFrame = new THREE.MeshPhysicalMaterial({
    color: 0x39332d,
    roughness: 0.3,
    metalness: 0.9,
    clearcoat: 0.3,
    clearcoatRoughness: 0.28,
  });

  const lensMap = track(lensTexture());
  const lens = new THREE.MeshPhysicalMaterial({
    map: lensMap,
    color: 0xeaf2f5,
    roughness: 0.04,
    metalness: 0,
    transparent: true,
    opacity: 0.42,
    side: THREE.DoubleSide,
    depthWrite: false,
    clearcoat: 1,
    clearcoatRoughness: 0.04,
  });

  const teeNormal = track(heightCanvasToNormalTexture(ribHeightCanvas(128, 22), 1.6, 1.0));
  const teeAlbedo = track(clothAlbedoTexture("#ece1d9", "#ffffff", 12));
  const tee = new THREE.MeshPhysicalMaterial({
    color: 0xeadfd6,
    map: teeAlbedo,
    roughness: 0.9,
    metalness: 0,
    normalMap: teeNormal,
    normalScale: new THREE.Vector2(0.28, 0.28),
    sheen: 0.5,
    sheenColor: new THREE.Color(0xffffff),
    sheenRoughness: 0.9,
  });

  const cardigan = cloth(0x2e2b2d, 0.92, {
    threads: 12,
    twill: 1.9,
    normalStrength: 0.45,
    repeat: 1.1,
    sheen: 0.6,
    sheenColor: 0x8f8f9c,
  });
  const pants = cloth(0x272326, 0.86, {
    threads: 16,
    twill: 2.6,
    normalStrength: 0.38,
    repeat: 1.3,
    sheen: 0.4,
    sheenColor: 0x7d7c88,
  });
  // twill used on the canvas sneakers too, just at a finer thread count
  const shoeCanvas = cloth(0x24222a, 0.8, {
    threads: 14,
    twill: 1.7,
    normalStrength: 0.4,
    repeat: 1.6,
    sheen: 0.45,
    sheenColor: 0x86858f,
  });

  const belt = new THREE.MeshPhysicalMaterial({
    color: 0x1a171a,
    roughness: 0.46,
    metalness: 0.05,
    clearcoat: 0.35,
    clearcoatRoughness: 0.42,
  });

  const buckle = new THREE.MeshPhysicalMaterial({
    color: 0x8f8a7e,
    roughness: 0.48,
    metalness: 0.8,
    clearcoat: 0.2,
    clearcoatRoughness: 0.35,
  });

  const underwear = cloth(0xeae2e1, 0.86, {
    threads: 20,
    twill: 0.9,
    normalStrength: 0.16,
    repeat: 1.2,
    sheen: 0.55,
  });

  const shoeRubber = new THREE.MeshPhysicalMaterial({
    color: 0xeeebe3,
    roughness: 0.55,
    metalness: 0,
    clearcoat: 0.25,
    clearcoatRoughness: 0.5,
  });

  const shoeLine = new THREE.MeshPhysicalMaterial({
    color: 0x1c1a1e,
    roughness: 0.5,
    metalness: 0,
  });

  const all: THREE.Material[] = [
    skin,
    face,
    hair,
    glassesFrame,
    lens,
    tee,
    cardigan,
    pants,
    belt,
    buckle,
    underwear,
    shoeCanvas,
    shoeRubber,
    shoeLine,
  ];

  return {
    skin,
    face,
    hair,
    glassesFrame,
    lens,
    tee,
    cardigan,
    pants,
    belt,
    buckle,
    underwear,
    shoeCanvas,
    shoeRubber,
    shoeLine,
    all,
    textures,
    dispose() {
      for (const texture of textures) texture.dispose();
      for (const material of all) material.dispose();
      textures.length = 0;
      all.length = 0;
    },
  };
}
