/**
 * Procedural character — rebuilt as a **base body plus swappable clothing layers**.
 *
 * Structure (every layer is an independent `THREE.Group`, so any combination can be shown):
 *
 *   layer-body      bald head with a painted face, ears, neck, bare torso, arms, hands, legs,
 *                   bare feet and white boxer briefs
 *   layer-tee       cream crew-neck tee
 *   layer-pants     black slim trousers, belt + buckle, rolled cuffs
 *   layer-cardigan  charcoal shirt-jacket: open front, collar, placket, 5 buttons, chest pocket,
 *                   rolled sleeves
 *   layer-shoes     black canvas high-tops with white toe cap, sole and laces
 *   layer-glasses   thin round wire frames with clear lenses
 *   layer-hair      messy wavy black short hair
 *
 * Everything is measured off the reference layers in `layers/` (941×1672 canvas, 1 px ≈ 1.125 mm,
 * figure centre at x = 330 px, ground at y = 1580 px), so the proportions match the illustration:
 * head 0.21 m tall centred 1.584 m up, shoulders at 1.36 m, waist 1.00 m, crotch 0.78 m,
 * ankle 0.11 m. The pose baked into the geometry is the reference pose — right hand tucked in the
 * trouser pocket, left arm hanging slightly out, legs apart (left foot swung out), head tilted and
 * turned with a closed-mouth smirk.
 *
 * Units are metres, Y is up, the character faces +Z and its own left is +X. Soles sit on y = 0 and
 * the top of the hair reaches y = 1.74. Nothing is loaded from disk: geometry is analytic (lofted
 * sections, swept locks, radial sculpts) and every surface response is a `CanvasTexture` painted at
 * runtime.
 */
import * as THREE from "three";
import {
  loftSections,
  sculptEllipsoid,
  seededRandom,
  sweptLock,
  tubeAlongPath,
  type LoftSection,
  type PathStation,
} from "./geometry";
import { createCharacterMaterials, type CharacterMaterialSet } from "./materials";

/** Character height in metres at `bulk.height === 1`. */
export const CHARACTER_HEIGHT_M = 1.74;

/** Which swappable layer a group belongs to. */
export type LayerName = "body" | "hair" | "glasses" | "tee" | "cardigan" | "pants" | "shoes";

const LAYER_NAMES: LayerName[] = ["body", "hair", "glasses", "tee", "cardigan", "pants", "shoes"];

/** Data-driven body shape factors. Every value defaults to 1 (the reference build). */
export interface BulkTarget {
  /** Overall uniform scale (height). 1 → 1.74 m. */
  height?: number;
  /** Torso and shoulder width. */
  torso?: number;
  /** Belly fullness; layers on top of `torso`. */
  belly?: number;
  /** Arm and leg thickness. */
  limbs?: number;
  /** Head fullness (kept subtle so the character stays recognisable). */
  head?: number;
}

/** Backwards-compatible alias for the shape target. */
export type CharacterBulk = BulkTarget;

export interface CharacterRig {
  /** The whole figure, ready to be added to a scene. Soles sit on y = 0. */
  root: THREE.Group;
  /** Target body shape; `update` eases toward it, so a new value animates instead of snapping. */
  setBulk(bulk: BulkTarget): void;
  /** Advance the idle animation (breathing, head sway, hair drift) and the shape easing. */
  update(dt: number): void;
  /** Show or hide one clothing / body layer. */
  setLayer(name: LayerName, visible: boolean): void;
  /** Show the layers of a preset from `OUTFIT_PRESETS` and hide the rest. */
  setOutfit(id: string): void;
  /** Release every geometry, material and texture this factory created. */
  dispose(): void;
}

export const OUTFIT_PRESETS: { id: string; label: string; layers: LayerName[] }[] = [
  { id: "cardigan", label: "开衫套装", layers: ["body", "hair", "glasses", "tee", "cardigan", "pants", "shoes"] },
  { id: "base", label: "素体", layers: ["body", "hair", "glasses"] },
];

// ---------------------------------------------------------------- small helpers

const TAU = Math.PI * 2;
const v3 = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
const unit = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z).normalize();

const clamp = (n: number, a: number, b: number): number => Math.max(a, Math.min(b, n));

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Angular gaussian bump around a direction, used to sculpt soft anatomical features. */
const bump = (dir: THREE.Vector3, axis: THREE.Vector3, width: number): number => {
  const dot = clamp(dir.dot(axis), -1, 1);
  const scaled = Math.acos(dot) / width;
  return Math.exp(-scaled * scaled);
};

function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, name: string, position?: THREE.Vector3): THREE.Mesh {
  const created = new THREE.Mesh(geometry, material);
  created.name = name;
  if (position) created.position.copy(position);
  return created;
}

/** Ellipse point on a loft section, `theta` measured from +Z toward +X. */
function onEllipse(rx: number, rz: number, cz: number, theta: number): { x: number; z: number } {
  return { x: rx * Math.sin(theta), z: cz + rz * Math.cos(theta) };
}

/** Angle on an ellipse whose x-extent is the given half-width ratio. */
function angleForX(rx: number, x: number): number {
  return Math.asin(clamp(x / rx, -1, 1));
}

// ---------------------------------------------------------------- measurements

/** Landmarks in metres, root space (measured from the reference layers). */
const P = {
  /** Ankle joint height; the sole is at 0. */
  ankleY: 0.108,
  hipY: 0.868,
  waistY: 1.0,
  shoulderY: 1.352,
  /** Top of the bare skull. */
  skullTopY: 1.689,
} as const;

/** Head frame: pivot at the top of the neck, centre offset in the pivot's local space. */
const HEAD = {
  pivot: v3(0, 1.462, 0.004),
  center: v3(0, 0.126, 0.002),
  /** Head tilt: rolled toward the character's right, turned the same way, chin a touch down. */
  rotation: new THREE.Euler(0.035, -0.26, 0.26),
  radii: { x: 0.088, y: 0.102, z: 0.101 },
} as const;

/** Character's left arm (+X): hanging, slightly away from the body. */
const ARM_L = { shoulder: v3(0.14, 1.348, 0.004), elbow: v3(0.154, 1.052, 0.022), wrist: v3(0.182, 0.82, 0.03) } as const;
/** Character's right arm (-X): bent, hand tucked into the trouser pocket. */
const ARM_R = { shoulder: v3(-0.152, 1.362, 0.002), elbow: v3(-0.202, 1.078, 0.026), wrist: v3(-0.098, 0.906, 0.056) } as const;

/** Character's left leg (+X): swung out, foot turned away from the camera. */
const LEG_L = { hip: v3(0.072, P.hipY, -0.002), knee: v3(0.15, 0.496, 0.014), ankle: v3(0.244, P.ankleY, 0.01) } as const;
/** Character's right leg (-X): straight, taking the weight. */
const LEG_R = { hip: v3(-0.072, P.hipY, -0.002), knee: v3(-0.076, 0.496, 0.014), ankle: v3(-0.079, P.ankleY, 0.006) } as const;

const FOOT_L_YAW = 0.85;
const FOOT_R_YAW = -0.12;

// ---------------------------------------------------------------- frames

interface FrameSet {
  layer: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
}

/**
 * Every layer gets the same skeleton of empty groups (torso frame → head / arms, plus the two leg
 * frames) so the shape easing and the idle animation can drive all seven layers with one set of
 * numbers and the clothes can never drift away from the body.
 */
function createFrames(name: LayerName): FrameSet {
  const layer = new THREE.Group();
  layer.name = `layer-${name}`;

  const torso = new THREE.Group();
  torso.name = `${name}-torso`;
  layer.add(torso);

  const head = new THREE.Group();
  head.name = `${name}-head`;
  head.position.copy(HEAD.pivot);
  head.rotation.copy(HEAD.rotation);
  torso.add(head);

  const armL = new THREE.Group();
  armL.name = `${name}-arm-left`;
  armL.position.copy(ARM_L.shoulder);
  torso.add(armL);

  const armR = new THREE.Group();
  armR.name = `${name}-arm-right`;
  armR.position.copy(ARM_R.shoulder);
  torso.add(armR);

  const legL = new THREE.Group();
  legL.name = `${name}-leg-left`;
  legL.position.copy(LEG_L.hip);
  layer.add(legL);

  const legR = new THREE.Group();
  legR.name = `${name}-leg-right`;
  legR.position.copy(LEG_R.hip);
  layer.add(legR);

  return { layer, torso, head, armL, armR, legL, legR };
}

// ---------------------------------------------------------------- head

function headShape(dir: THREE.Vector3): number {
  let r = 1;
  // jaw narrows below the cheekbone
  const low = smoothstep(0.05, -1.0, dir.y);
  r *= 1 - 0.075 * low * clamp(Math.abs(dir.x) * 1.5, 0, 1);
  // lower face pushed forward so the mouth and chin do not wrap under the jaw
  const muzzle = smoothstep(0.2, 0.92, dir.z) * smoothstep(-0.05, -0.62, dir.y);
  r *= 1 + 0.075 * muzzle;
  // soft cheeks
  r *= 1 + 0.05 * bump(dir, unit(0.66, -0.3, 0.7), 0.52);
  // temples flatten so the head is not a perfect egg from the front
  r *= 1 - 0.04 * smoothstep(0.15, 0.98, Math.abs(dir.x)) * smoothstep(-0.5, 0.5, dir.y);
  // forehead slightly flatter than a sphere
  r *= 1 - 0.03 * smoothstep(0.25, 0.9, dir.y) * smoothstep(0.55, 0.98, dir.z);
  // cranium fuller at the back
  r *= 1 + 0.05 * smoothstep(-0.25, -0.95, dir.z);
  return r;
}

/** Build the bald head: sculpted skull with the painted face, a small nose and two ears. */
function buildSkull(mats: CharacterMaterialSet): THREE.Group {
  const group = new THREE.Group();
  group.name = "skull-frame";
  group.position.copy(HEAD.center);

  const skullGeo = sculptEllipsoid(HEAD.radii, headShape, { width: 52, height: 40 });
  group.add(mesh(skullGeo, mats.face, "skull"));

  // nose: a small rounded wedge, narrower at the bridge
  const noseGeo = sculptEllipsoid(
    { x: 0.0088, y: 0.0135, z: 0.0155 },
    (dir) => 1 - 0.34 * smoothstep(0.05, 0.95, dir.y) + 0.1 * smoothstep(-0.2, -0.9, dir.y),
    { width: 18, height: 14 },
  );
  group.add(mesh(noseGeo, mats.skin, "nose", v3(0, -0.0405, 0.0865)));

  // ears
  for (const sign of [1, -1] as const) {
    const earGeo = sculptEllipsoid(
      { x: 0.0075, y: 0.027, z: 0.017 },
      (dir) => 1 - 0.34 * bump(dir, unit(1, 0, 0), 0.55) + 0.1 * smoothstep(0.35, 0.95, dir.y),
      { width: 16, height: 16 },
    );
    const ear = mesh(earGeo, mats.skin, sign > 0 ? "ear-left" : "ear-right");
    ear.position.set(sign * 0.08, -0.011, -0.008);
    ear.rotation.set(0.05, sign * -0.34, sign * 0.1);
    group.add(ear);
  }

  return group;
}

// ---------------------------------------------------------------- neck + torso

function torsoLoft(mats: CharacterMaterialSet): THREE.BufferGeometry {
  const sections: LoftSection[] = [
    { y: 0.952, rx: 0.118, rz: 0.089, cz: -0.004, n: 2.4 },
    { y: 1.01, rx: 0.108, rz: 0.084, cz: -0.002, n: 2.4 },
    { y: 1.07, rx: 0.103, rz: 0.081, cz: 0.0, n: 2.4 },
    { y: 1.132, rx: 0.119, rz: 0.089, cz: 0.0, n: 2.5 },
    { y: 1.196, rx: 0.133, rz: 0.095, cz: 0.002, n: 2.6 },
    { y: 1.262, rx: 0.141, rz: 0.097, cz: 0.004, n: 2.6 },
    { y: 1.316, rx: 0.144, rz: 0.092, cz: 0.002, n: 2.6 },
    { y: 1.356, rx: 0.14, rz: 0.085, cz: 0.0, n: 2.5 },
    { y: 1.386, rx: 0.104, rz: 0.076, cz: -0.002, n: 2.3 },
    { y: 1.404, rx: 0.066, rz: 0.06, cz: -0.004, n: 2.2 },
  ];
  return loftSections(sections, { radial: 40, capBottom: true, capTop: true });
}

function buildNeck(mats: CharacterMaterialSet): THREE.Mesh {
  const sections: LoftSection[] = [
    { y: 1.368, rx: 0.049, rz: 0.047, cz: -0.006, n: 2.1 },
    { y: 1.404, rx: 0.042, rz: 0.041, cz: -0.008, n: 2.0 },
    { y: 1.44, rx: 0.036, rz: 0.036, cz: -0.012, n: 2.0 },
    { y: 1.474, rx: 0.032, rz: 0.032, cz: -0.016, n: 2.0 },
  ];
  return mesh(loftSections(sections, { radial: 24 }), mats.skin, "neck");
}

/** Bare pelvis under the briefs. */
function buildPelvis(mats: CharacterMaterialSet): THREE.Mesh {
  const sections: LoftSection[] = [
    { y: 0.762, rx: 0.09, rz: 0.076, cz: -0.004, n: 2.2 },
    { y: 0.8, rx: 0.114, rz: 0.089, cz: -0.006, n: 2.2 },
    { y: 0.85, rx: 0.125, rz: 0.095, cz: -0.008, n: 2.3 },
    { y: 0.9, rx: 0.123, rz: 0.093, cz: -0.006, n: 2.3 },
    { y: 0.96, rx: 0.117, rz: 0.089, cz: -0.004, n: 2.4 },
  ];
  return mesh(loftSections(sections, { radial: 32, capBottom: true, capTop: true }), mats.skin, "pelvis");
}

/** White boxer briefs — part of the base body, so the figure stays decent without clothes. */
function buildBriefs(mats: CharacterMaterialSet): THREE.Group {
  const group = new THREE.Group();
  group.name = "briefs";

  const sections: LoftSection[] = [
    { y: 0.802, rx: 0.096, rz: 0.084, cz: -0.004, n: 2.3 },
    { y: 0.845, rx: 0.113, rz: 0.091, cz: -0.006, n: 2.4 },
    { y: 0.9, rx: 0.12, rz: 0.096, cz: -0.006, n: 2.4 },
    { y: 0.95, rx: 0.121, rz: 0.093, cz: -0.004, n: 2.4 },
    { y: 0.992, rx: 0.114, rz: 0.088, cz: -0.004, n: 2.4 },
  ];
  group.add(mesh(loftSections(sections, { radial: 32, capBottom: true }), mats.underwear, "briefs-shell"));

  // a slightly proud waistband
  const band: LoftSection[] = [
    { y: 0.968, rx: 0.12, rz: 0.092, cz: -0.004, n: 2.4 },
    { y: 0.973, rx: 0.123, rz: 0.0945, cz: -0.004, n: 2.4 },
    { y: 0.99, rx: 0.121, rz: 0.0935, cz: -0.004, n: 2.4 },
    { y: 0.996, rx: 0.117, rz: 0.09, cz: -0.004, n: 2.4 },
  ];
  group.add(mesh(loftSections(band, { radial: 32 }), mats.underwear, "briefs-waistband"));

  // short leg cuffs wrapping the top of each thigh
  for (const sign of [1, -1] as const) {
    const hip = sign > 0 ? LEG_L.hip : LEG_R.hip;
    const stations: PathStation[] = [
      { point: v3(hip.x * 0.94, 0.9, -0.004), rx: 0.063, rz: 0.069 },
      { point: v3(hip.x, 0.845, -0.004), rx: 0.064, rz: 0.069 },
      { point: v3(hip.x * 1.04, 0.792, -0.002), rx: 0.063, rz: 0.068 },
    ];
    group.add(
      mesh(
        tubeAlongPath(stations, { radial: 20, capEnd: true, reference: v3(0, 0, 1) }),
        mats.underwear,
        "briefs-leg",
      ),
    );
  }
  return group;
}

// ---------------------------------------------------------------- arms

interface ArmSpec {
  shoulder: THREE.Vector3;
  elbow: THREE.Vector3;
  wrist: THREE.Vector3;
  /** Fingers curl amount (0 = hanging open, 1 = curled into a pocket). */
  curl: number;
  /** Roll of the hand about the forearm axis. */
  twist: number;
  /** Wrist bend: folds the hand back into the body (used for the pocketed hand). */
  bend: number;
}

/** Deltoid → elbow → wrist as a single swept tube, in the arm frame's local space. */
function buildArm(mats: CharacterMaterialSet, spec: ArmSpec, side: 1 | -1): THREE.Group {
  const group = new THREE.Group();
  group.name = side > 0 ? "arm-left" : "arm-right";
  const o = spec.shoulder;
  const elbow = spec.elbow.clone().sub(o);
  const wrist = spec.wrist.clone().sub(o);

  const stations: PathStation[] = [
    // rounded deltoid cap that stays inside the torso's shoulder line
    { point: v3(0.008 * side, 0.022, 0.0), rx: 0.028, rz: 0.031 },
    { point: v3(0.005 * side, 0.01, 0.002), rx: 0.045, rz: 0.049 },
    { point: v3(0.002 * side, -0.038, 0.004), rx: 0.048, rz: 0.051 },
    { point: elbow.clone().multiplyScalar(0.5).add(v3(0.006 * side, -0.02, 0.006)), rx: 0.043, rz: 0.046 },
    { point: elbow.clone(), rx: 0.037, rz: 0.04 },
    { point: elbow.clone().lerp(wrist, 0.4), rx: 0.039, rz: 0.042 },
    { point: wrist.clone(), rx: 0.0265, rz: 0.0285 },
  ];
  group.add(
    mesh(
      tubeAlongPath(stations, { radial: 20, capStart: true, capEnd: true, reference: v3(0, 0, 1) }),
      mats.skin,
      "arm-tube",
    ),
  );

  // hand
  const hand = new THREE.Group();
  hand.name = "hand";
  hand.position.copy(wrist);
  const forearmAxis = wrist.clone().sub(elbow).normalize();
  hand.quaternion.setFromUnitVectors(v3(0, -1, 0), forearmAxis);
  hand.rotateY(spec.twist);
  hand.rotateX(spec.bend);
  group.add(hand);

  const palmGeo = sculptEllipsoid(
    { x: 0.031, y: 0.038, z: 0.0155 },
    (dir) => 1 - 0.14 * smoothstep(0.25, 0.95, dir.z) + 0.06 * smoothstep(-0.15, -0.9, dir.z),
    { width: 18, height: 14 },
  );
  hand.add(mesh(palmGeo, mats.skin, "palm", v3(0, -0.032, 0)));

  const fingers: { x: number; length: number; radius: number }[] = [
    { x: side * 0.0128, length: 0.05, radius: 0.007 },
    { x: side * 0.0043, length: 0.056, radius: 0.0072 },
    { x: side * -0.0043, length: 0.052, radius: 0.0068 },
    { x: side * -0.0128, length: 0.042, radius: 0.006 },
  ];
  for (let i = 0; i < fingers.length; i += 1) {
    const f = fingers[i];
    if (!f) continue;
    const curl = spec.curl * (0.012 + i * 0.0015);
    const points = [
      v3(f.x, -0.058, 0.0),
      v3(f.x * 1.01, -0.058 - f.length * 0.52, 0.004 + curl * 0.5),
      v3(f.x * 0.95, -0.058 - f.length * 0.86, 0.008 + curl * 1.1),
      v3(f.x * 0.92, -0.058 - f.length * 0.96, 0.012 + curl * 1.6),
    ];
    hand.add(
      mesh(
        sweptLock(points, { rootRadius: f.radius, tipRadius: f.radius * 0.72, flatten: 0.95, stations: 8, radial: 6 }),
        mats.skin,
        `finger-${i}`,
      ),
    );
  }
  const thumbPoints = [
    v3(side * 0.022, -0.016, 0.004),
    v3(side * 0.031, -0.036, 0.012 + spec.curl * 0.01),
    v3(side * 0.028, -0.05, 0.018 + spec.curl * 0.02),
  ];
  hand.add(
    mesh(
      sweptLock(thumbPoints, { rootRadius: 0.0085, tipRadius: 0.006, flatten: 0.95, stations: 8, radial: 6 }),
      mats.skin,
      "thumb",
    ),
  );

  return group;
}

// ---------------------------------------------------------------- legs + feet

function buildLeg(mats: CharacterMaterialSet, spec: { hip: THREE.Vector3; knee: THREE.Vector3; ankle: THREE.Vector3 }, side: 1 | -1): THREE.Group {
  const group = new THREE.Group();
  group.name = side > 0 ? "leg-left" : "leg-right";
  const knee = spec.knee.clone().sub(spec.hip);
  const ankle = spec.ankle.clone().sub(spec.hip);

  const stations: PathStation[] = [
    { point: v3(0, 0.03, -0.004), rx: 0.062, rz: 0.068 },
    { point: knee.clone().lerp(v3(0, 0.03, -0.004), 0.72), rx: 0.057, rz: 0.062 },
    { point: knee.clone().lerp(v3(0, 0.03, -0.004), 0.38), rx: 0.053, rz: 0.057 },
    { point: knee.clone(), rx: 0.044, rz: 0.048 },
    { point: knee.clone().lerp(ankle, 0.34), rx: 0.046, rz: 0.05 },
    { point: knee.clone().lerp(ankle, 0.72), rx: 0.038, rz: 0.042 },
    { point: ankle.clone(), rx: 0.031, rz: 0.034 },
  ];
  group.add(
    mesh(tubeAlongPath(stations, { radial: 20, capStart: true, capEnd: true, reference: v3(0, 0, 1) }), mats.skin, "leg-tube"),
  );

  // bare foot, built around the ankle joint: sole at local y = -ankleY
  const foot = buildFoot(mats, side, side > 0 ? FOOT_L_YAW : FOOT_R_YAW);
  foot.position.set(ankle.x, ankle.y, ankle.z);
  group.add(foot);

  return group;
}

/** Bare foot; the sole sits on world y = 0 so it is only seen in the base outfit. */
function buildFoot(mats: CharacterMaterialSet, side: 1 | -1, yaw: number): THREE.Group {
  const group = new THREE.Group();
  group.name = side > 0 ? "foot-left" : "foot-right";
  group.rotation.y = yaw;

  const base = -P.ankleY;
  const sections: LoftSection[] = [
    { y: base, rx: 0.043, rz: 0.112, cz: 0.046, n: 2.6 },
    { y: base + 0.014, rx: 0.045, rz: 0.114, cz: 0.046, n: 2.5 },
    { y: base + 0.03, rx: 0.044, rz: 0.111, cz: 0.044, n: 2.4 },
    { y: base + 0.048, rx: 0.042, rz: 0.098, cz: 0.032, n: 2.3 },
    { y: base + 0.068, rx: 0.038, rz: 0.076, cz: 0.014, n: 2.2 },
    { y: base + 0.086, rx: 0.033, rz: 0.052, cz: 0.0, n: 2.0 },
    { y: base + 0.1, rx: 0.029, rz: 0.038, cz: -0.008, n: 2.0 },
  ];
  group.add(mesh(loftSections(sections, { radial: 26, capBottom: true, capTop: true }), mats.skin, "foot"));

  // toes hint: a slight ridge at the front
  const toe = mesh(new THREE.SphereGeometry(0.017, 12, 8), mats.skin, "toes");
  toe.position.set(0, base + 0.018, 0.128);
  toe.scale.set(2.1, 0.78, 1.15);
  group.add(toe);

  return group;
}

// ---------------------------------------------------------------- tee

function buildTee(mats: CharacterMaterialSet): { torso: THREE.Group; armL: THREE.Group; armR: THREE.Group } {
  const torso = new THREE.Group();
  torso.name = "tee-torso";

  const sections: LoftSection[] = [
    { y: 0.952, rx: 0.134, rz: 0.101, cz: -0.002, n: 2.4 },
    { y: 0.985, rx: 0.131, rz: 0.099, cz: -0.002, n: 2.4 },
    { y: 1.04, rx: 0.126, rz: 0.096, cz: 0.0, n: 2.5 },
    { y: 1.11, rx: 0.128, rz: 0.097, cz: 0.0, n: 2.5 },
    { y: 1.18, rx: 0.142, rz: 0.104, cz: 0.002, n: 2.6 },
    { y: 1.25, rx: 0.151, rz: 0.106, cz: 0.004, n: 2.6 },
    { y: 1.31, rx: 0.154, rz: 0.101, cz: 0.002, n: 2.6 },
    { y: 1.348, rx: 0.15, rz: 0.094, cz: 0.0, n: 2.5 },
    { y: 1.374, rx: 0.128, rz: 0.085, cz: 0.0, n: 2.4 },
    { y: 1.394, rx: 0.096, rz: 0.072, cz: 0.0, n: 2.3 },
  ];
  const shell = loftSections(sections, { radial: 40, capBottom: true });
  // hem: the tee is loose and rides up at the centre front, showing the waistband
  const pos = shell.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i += 1) {
    const y = pos.getY(i);
    const weight = smoothstep(1.02, 0.952, y);
    if (weight <= 0) continue;
    const theta = Math.atan2(pos.getX(i), pos.getZ(i));
    const lift = 0.048 * Math.pow(Math.max(0, Math.cos(theta)), 2.2) + 0.012 * Math.pow(Math.max(0, -Math.cos(theta)), 3);
    pos.setY(i, y + lift * weight);
  }
  pos.needsUpdate = true;
  shell.computeVertexNormals();
  torso.add(mesh(shell, mats.tee, "tee-shell"));

  // neck rib: a cone from the neck up to the shoulder seam, plus the ribbed ring
  const yoke: LoftSection[] = [
    { y: 1.378, rx: 0.05, rz: 0.048, cz: 0.0, n: 2.0 },
    { y: 1.39, rx: 0.056, rz: 0.052, cz: 0.0, n: 2.1 },
    { y: 1.4, rx: 0.082, rz: 0.064, cz: 0.0, n: 2.2 },
    { y: 1.406, rx: 0.094, rz: 0.072, cz: 0.0, n: 2.3 },
  ];
  torso.add(mesh(loftSections(yoke, { radial: 30 }), mats.tee, "tee-neck-yoke"));
  const collar = mesh(new THREE.TorusGeometry(0.064, 0.008, 10, 34), mats.tee, "tee-collar");
  collar.position.set(0, 1.4, 0.002);
  collar.rotation.set(Math.PI / 2 + 0.1, 0, 0);
  collar.scale.set(1.12, 0.86, 1);
  torso.add(collar);

  const sleeve = (side: 1 | -1): THREE.Group => {
    const group = new THREE.Group();
    const spec = side > 0 ? ARM_L : ARM_R;
    const dir = spec.elbow.clone().sub(spec.shoulder).normalize();
    const stations: PathStation[] = [
      { point: v3(-0.01 * side, 0.012, -0.004), rx: 0.046, rz: 0.05 },
      { point: v3(0.0, -0.036, 0.0), rx: 0.05, rz: 0.054 },
      { point: dir.clone().multiplyScalar(0.075), rx: 0.049, rz: 0.052 },
      { point: dir.clone().multiplyScalar(0.115), rx: 0.046, rz: 0.049 },
    ];
    group.add(mesh(tubeAlongPath(stations, { radial: 20, reference: v3(0, 0, 1) }), mats.tee, "tee-sleeve"));
    return group;
  };

  return { torso, armL: sleeve(1), armR: sleeve(-1) };
}

// ---------------------------------------------------------------- trousers

function buildPants(mats: CharacterMaterialSet): {
  torso: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
} {
  const torso = new THREE.Group();
  torso.name = "pants-torso";

  const hipSections: LoftSection[] = [
    { y: 0.782, rx: 0.124, rz: 0.094, cz: -0.004, n: 2.3 },
    { y: 0.826, rx: 0.145, rz: 0.103, cz: -0.006, n: 2.4 },
    { y: 0.87, rx: 0.148, rz: 0.107, cz: -0.008, n: 2.4 },
    { y: 0.93, rx: 0.142, rz: 0.104, cz: -0.006, n: 2.4 },
    { y: 0.975, rx: 0.135, rz: 0.101, cz: -0.004, n: 2.4 },
    { y: 1.0, rx: 0.132, rz: 0.098, cz: -0.004, n: 2.4 },
  ];
  torso.add(mesh(loftSections(hipSections, { radial: 34, capBottom: true, capTop: true }), mats.pants, "pants-hip"));

  // belt + buckle
  const beltSections: LoftSection[] = [
    { y: 0.978, rx: 0.1335, rz: 0.0995, cz: -0.004, n: 2.4 },
    { y: 0.983, rx: 0.1375, rz: 0.103, cz: -0.004, n: 2.4 },
    { y: 0.998, rx: 0.1365, rz: 0.102, cz: -0.004, n: 2.4 },
    { y: 1.003, rx: 0.1325, rz: 0.0985, cz: -0.004, n: 2.4 },
  ];
  torso.add(mesh(loftSections(beltSections, { radial: 34 }), mats.belt, "belt"));
  const buckle = mesh(new THREE.BoxGeometry(0.024, 0.02, 0.006), mats.buckle, "buckle");
  buckle.position.set(0, 0.991, 0.102);
  torso.add(buckle);

  // fly seam
  const fly = mesh(new THREE.BoxGeometry(0.006, 0.09, 0.014), mats.pants, "fly");
  fly.position.set(0.004, 0.9, 0.096);
  torso.add(fly);

  // trouser leg, in the leg frame's local space
  const leg = (spec: { hip: THREE.Vector3; knee: THREE.Vector3; ankle: THREE.Vector3 }): THREE.Group => {
    const group = new THREE.Group();
    const knee = spec.knee.clone().sub(spec.hip);
    const ankle = spec.ankle.clone().sub(spec.hip);
    // the leg stops above the shoe collar so the rolled cuff reads
    const cuffY = 0.169 - spec.hip.y;
    const cuffPoint = knee.clone().lerp(ankle, clamp((cuffY - knee.y) / (ankle.y - knee.y), 0, 1));

    const cuffAxis = cuffPoint.clone().sub(knee).normalize();
    const stations: PathStation[] = [
      { point: v3(0, 0.028, -0.004), rx: 0.074, rz: 0.078 },
      { point: knee.clone().lerp(v3(0, 0.028, -0.004), 0.7), rx: 0.063, rz: 0.067 },
      { point: knee.clone().lerp(v3(0, 0.028, -0.004), 0.36), rx: 0.056, rz: 0.06 },
      { point: knee.clone(), rx: 0.049, rz: 0.053 },
      { point: knee.clone().lerp(cuffPoint, 0.32), rx: 0.05, rz: 0.054 },
      { point: knee.clone().lerp(cuffPoint, 0.72), rx: 0.044, rz: 0.047 },
      // rolled cuff: the tube swells and tucks back in over the last few centimetres
      { point: cuffPoint.clone().addScaledVector(cuffAxis, -0.03), rx: 0.046, rz: 0.049 },
      { point: cuffPoint.clone().addScaledVector(cuffAxis, -0.014), rx: 0.05, rz: 0.053 },
      { point: cuffPoint.clone().addScaledVector(cuffAxis, -0.002), rx: 0.049, rz: 0.052 },
      { point: cuffPoint.clone().addScaledVector(cuffAxis, 0.006), rx: 0.045, rz: 0.048 },
    ];
    group.add(
      mesh(tubeAlongPath(stations, { radial: 22, capStart: true, reference: v3(0, 0, 1) }), mats.pants, "trouser-leg"),
    );

    return group;
  };

  return { torso, legL: leg(LEG_L), legR: leg(LEG_R) };
}

// ---------------------------------------------------------------- cardigan

interface CardiganSection {
  y: number;
  rx: number;
  rz: number;
  cz: number;
  /** Opening edge on the +X panel and on the -X panel (metres from the centre line). */
  gapPos: number;
  gapNeg: number;
}

/** Sections run bottom-up so the loft's winding keeps the normals pointing outward. */
const CARDIGAN_SECTIONS: CardiganSection[] = [
  { y: 0.848, rx: 0.17, rz: 0.127, cz: -0.004, gapPos: 0.093, gapNeg: -0.104 },
  { y: 0.9, rx: 0.173, rz: 0.129, cz: -0.004, gapPos: 0.094, gapNeg: -0.1 },
  { y: 0.96, rx: 0.174, rz: 0.129, cz: -0.002, gapPos: 0.092, gapNeg: -0.088 },
  { y: 1.04, rx: 0.172, rz: 0.126, cz: 0.0, gapPos: 0.088, gapNeg: -0.056 },
  { y: 1.12, rx: 0.168, rz: 0.12, cz: 0.002, gapPos: 0.078, gapNeg: -0.026 },
  { y: 1.2, rx: 0.166, rz: 0.116, cz: 0.004, gapPos: 0.07, gapNeg: -0.002 },
  { y: 1.28, rx: 0.166, rz: 0.112, cz: 0.004, gapPos: 0.062, gapNeg: 0.01 },
  { y: 1.35, rx: 0.16, rz: 0.104, cz: 0.002, gapPos: 0.058, gapNeg: 0.004 },
  { y: 1.375, rx: 0.138, rz: 0.094, cz: 0.002, gapPos: 0.05, gapNeg: 0.0 },
  { y: 1.398, rx: 0.11, rz: 0.08, cz: 0.0, gapPos: 0.04, gapNeg: -0.014 },
  { y: 1.42, rx: 0.09, rz: 0.072, cz: 0.0, gapPos: 0.028, gapNeg: -0.02 },
  { y: 1.448, rx: 0.072, rz: 0.063, cz: -0.002, gapPos: 0.018, gapNeg: -0.03 },
];

function buildCardigan(mats: CharacterMaterialSet): { torso: THREE.Group; armL: THREE.Group; armR: THREE.Group } {
  const torso = new THREE.Group();
  torso.name = "cardigan-torso";

  // open-front shell with an asymmetric opening: the buttoned (-X) panel overlaps the centre
  const shellSections: LoftSection[] = CARDIGAN_SECTIONS.map((s) => ({
    y: s.y,
    rx: s.rx,
    rz: s.rz,
    cz: s.cz,
    n: 2.5,
    startAngle: angleForX(s.rx, s.gapPos),
    endAngle: TAU - angleForX(s.rx, -s.gapNeg),
  }));
  torso.add(mesh(loftSections(shellSections, { radial: 46 }), mats.cardigan, "cardigan-shell"));

  // plackets: a raised band running down each front edge
  for (const side of [1, -1] as const) {
    const path: PathStation[] = CARDIGAN_SECTIONS.map((s) => {
      // shift the band a little inside the panel so it reads as a folded placket, not a strap
      const x = (side > 0 ? s.gapPos : s.gapNeg) + side * 0.006;
      const theta = angleForX(s.rx, x);
      const p = onEllipse(s.rx, s.rz, s.cz, side > 0 ? theta : TAU - theta);
      return { point: v3(p.x, s.y, p.z), rx: 0.011, rz: 0.006 };
    });
    torso.add(
      mesh(
        tubeAlongPath(path, { radial: 8, capStart: true, capEnd: true }),
        mats.cardigan,
        side > 0 ? "placket-left" : "placket-right",
      ),
    );
  }

  // five buttons down the wearer's right placket
  const buttonYs = [1.316, 1.226, 1.136, 1.046, 0.962];
  for (let i = 0; i < buttonYs.length; i += 1) {
    const y = buttonYs[i];
    if (y === undefined) continue;
    const section = CARDIGAN_SECTIONS.reduce<CardiganSection>((best, current) => {
      return Math.abs(current.y - y) < Math.abs(best.y - y) ? current : best;
    }, CARDIGAN_SECTIONS[0] as CardiganSection);
    const theta = angleForX(section.rx, section.gapNeg);
    const p = onEllipse(section.rx, section.rz, section.cz, TAU - theta);
    const button = mesh(new THREE.CylinderGeometry(0.0082, 0.0082, 0.0042, 16), mats.cardigan, `button-${i}`);
    button.position.set(p.x - 0.002, y, p.z + 0.008);
    button.rotation.set(Math.PI / 2, 0, 0);
    torso.add(button);
  }

  // shirt collar: one swept band round the neck that folds out into two points on the chest
  const collarPath: PathStation[] = [
    { point: v3(-0.066, 1.348, 0.09), rx: 0.02, rz: 0.006 },
    { point: v3(-0.07, 1.378, 0.062), rx: 0.022, rz: 0.007 },
    { point: v3(-0.062, 1.404, 0.03), rx: 0.023, rz: 0.011 },
    { point: v3(-0.07, 1.414, -0.01), rx: 0.024, rz: 0.014 },
    { point: v3(-0.048, 1.42, -0.05), rx: 0.025, rz: 0.014 },
    { point: v3(0.0, 1.424, -0.07), rx: 0.026, rz: 0.014 },
    { point: v3(0.048, 1.42, -0.05), rx: 0.025, rz: 0.014 },
    { point: v3(0.07, 1.414, -0.01), rx: 0.024, rz: 0.014 },
    { point: v3(0.062, 1.404, 0.03), rx: 0.023, rz: 0.011 },
    { point: v3(0.07, 1.378, 0.062), rx: 0.022, rz: 0.007 },
    { point: v3(0.066, 1.348, 0.09), rx: 0.02, rz: 0.006 },
  ];
  torso.add(mesh(tubeAlongPath(collarPath, { radial: 10, capStart: true, capEnd: true }), mats.cardigan, "collar"));

  // chest patch pocket on the wearer's left panel, curved to follow the shell
  const pocketShell: LoftSection[] = [
    { y: 1.168, rx: 0.167, rz: 0.1165, cz: 0.002, n: 2.5, startAngle: 0.46, endAngle: 1.0 },
    { y: 1.182, rx: 0.1695, rz: 0.119, cz: 0.002, n: 2.5, startAngle: 0.45, endAngle: 1.01 },
    { y: 1.252, rx: 0.1695, rz: 0.119, cz: 0.004, n: 2.5, startAngle: 0.45, endAngle: 1.01 },
    { y: 1.266, rx: 0.167, rz: 0.116, cz: 0.004, n: 2.5, startAngle: 0.46, endAngle: 1.0 },
  ];
  torso.add(mesh(loftSections(pocketShell, { radial: 14 }), mats.cardigan, "chest-pocket"));

  const sleeve = (spec: ArmSpec, side: 1 | -1): THREE.Group => {
    const group = new THREE.Group();
    const elbow = spec.elbow.clone().sub(spec.shoulder);
    const wrist = spec.wrist.clone().sub(spec.shoulder);
    const forearmAxis = wrist.clone().sub(elbow).normalize();
    const end = elbow.clone().addScaledVector(forearmAxis, side > 0 ? 0.104 : 0.052);

    const stations: PathStation[] = [
      { point: v3(-0.018 * side, 0.03, -0.006), rx: 0.026, rz: 0.029 },
      { point: v3(-0.016 * side, 0.016, -0.006), rx: 0.056, rz: 0.06 },
      { point: v3(-0.004 * side, -0.028, -0.002), rx: 0.066, rz: 0.07 },
      { point: elbow.clone().lerp(v3(0, 0, 0), 0.66), rx: 0.06, rz: 0.063 },
      { point: elbow.clone().lerp(v3(0, 0, 0), 0.32), rx: 0.058, rz: 0.06 },
      { point: elbow.clone(), rx: 0.057, rz: 0.059 },
      { point: end, rx: 0.054, rz: 0.056 },
    ];
    group.add(
      mesh(
        tubeAlongPath(stations, { radial: 22, reference: v3(0, 0, 1), capStart: true }),
        mats.cardigan,
        side > 0 ? "sleeve-left" : "sleeve-right",
      ),
    );

    const cuffA = mesh(new THREE.TorusGeometry(0.055, 0.014, 10, 24), mats.cardigan, "sleeve-cuff-outer");
    cuffA.position.copy(end).addScaledVector(forearmAxis, -0.004);
    cuffA.quaternion.setFromUnitVectors(v3(0, 0, 1), forearmAxis);
    group.add(cuffA);
    const cuffB = mesh(new THREE.TorusGeometry(0.05, 0.0105, 10, 24), mats.cardigan, "sleeve-cuff-inner");
    cuffB.position.copy(end).addScaledVector(forearmAxis, -0.026);
    cuffB.quaternion.copy(cuffA.quaternion);
    group.add(cuffB);

    return group;
  };

  const armSpecL: ArmSpec = { ...ARM_L, curl: 0.25, twist: -0.35, bend: 0.12 };
  const armSpecR: ArmSpec = { ...ARM_R, curl: 1, twist: 0.5, bend: 0.62 };

  return { torso, armL: sleeve(armSpecL, 1), armR: sleeve(armSpecR, -1) };
}

// ---------------------------------------------------------------- shoes

function buildShoe(mats: CharacterMaterialSet, side: 1 | -1, yaw: number): THREE.Group {
  const group = new THREE.Group();
  group.name = side > 0 ? "shoe-left" : "shoe-right";
  group.rotation.y = yaw;

  const base = -P.ankleY;

  // black canvas upper
  const upper: LoftSection[] = [
    { y: base, rx: 0.046, rz: 0.117, cz: 0.05, n: 2.7 },
    { y: base + 0.022, rx: 0.049, rz: 0.121, cz: 0.05, n: 2.7 },
    { y: base + 0.044, rx: 0.048, rz: 0.118, cz: 0.048, n: 2.5 },
    { y: base + 0.066, rx: 0.046, rz: 0.106, cz: 0.038, n: 2.4 },
    { y: base + 0.088, rx: 0.044, rz: 0.086, cz: 0.02, n: 2.3 },
    { y: base + 0.112, rx: 0.041, rz: 0.062, cz: 0.0, n: 2.2 },
    { y: base + 0.14, rx: 0.038, rz: 0.048, cz: -0.014, n: 2.2 },
    { y: base + 0.164, rx: 0.036, rz: 0.043, cz: -0.018, n: 2.2 },
  ];
  group.add(mesh(loftSections(upper, { radial: 28, capBottom: true }), mats.shoeCanvas, "shoe-upper"));

  // white rubber sole
  const sole: LoftSection[] = [
    { y: base - 0.002, rx: 0.049, rz: 0.121, cz: 0.05, n: 3 },
    { y: base + 0.004, rx: 0.052, rz: 0.125, cz: 0.05, n: 3 },
    { y: base + 0.02, rx: 0.052, rz: 0.124, cz: 0.05, n: 3 },
  ];
  group.add(mesh(loftSections(sole, { radial: 28, capBottom: true, capTop: true }), mats.shoeRubber, "shoe-sole"));

  // black foxing stripe running round the sole
  const foxing: LoftSection[] = [
    { y: base + 0.006, rx: 0.0526, rz: 0.1252, cz: 0.05, n: 3 },
    { y: base + 0.013, rx: 0.0516, rz: 0.1236, cz: 0.05, n: 3 },
  ];
  group.add(mesh(loftSections(foxing, { radial: 28 }), mats.shoeLine, "shoe-foxing"));

  // white rubber toe cap wrapping the front
  const toeCap: LoftSection[] = [
    { y: base, rx: 0.048, rz: 0.119, cz: 0.05, n: 2.7, startAngle: -1.02, endAngle: 1.02 },
    { y: base + 0.022, rx: 0.051, rz: 0.123, cz: 0.05, n: 2.7, startAngle: -1.02, endAngle: 1.02 },
    { y: base + 0.044, rx: 0.05, rz: 0.12, cz: 0.048, n: 2.5, startAngle: -0.94, endAngle: 0.94 },
    { y: base + 0.066, rx: 0.048, rz: 0.108, cz: 0.038, n: 2.4, startAngle: -0.78, endAngle: 0.78 },
  ];
  group.add(mesh(loftSections(toeCap, { radial: 20, capBottom: true }), mats.shoeRubber, "shoe-toe-cap"));

  // collar ring + inner lip
  const collar = mesh(new THREE.TorusGeometry(0.036, 0.0065, 8, 24), mats.shoeCanvas, "shoe-collar");
  collar.position.set(0, base + 0.162, -0.018);
  collar.rotation.set(Math.PI / 2, 0, 0);
  group.add(collar);

  // tongue
  const tongue = mesh(new THREE.BoxGeometry(0.034, 0.05, 0.008), mats.shoeRubber, "shoe-tongue");
  tongue.position.set(0, base + 0.134, 0.03);
  tongue.rotation.set(-0.3, 0, 0);
  group.add(tongue);

  // laces: cross pairs down the instep
  for (let i = 0; i < 6; i += 1) {
    const t = i / 5;
    // follow the instep surface so the laces read from the front
    const lace = mesh(new THREE.BoxGeometry(0.042 - t * 0.008, 0.0045, 0.0055), mats.shoeRubber, `lace-${i}`);
    lace.position.set(0, base + 0.09 + t * 0.056, 0.108 - t * 0.074);
    lace.rotation.set(-0.95 - t * 0.4, 0, 0);
    group.add(lace);
    const cross = mesh(new THREE.BoxGeometry(0.042 - t * 0.008, 0.004, 0.005), mats.shoeRubber, `lace-x-${i}`);
    cross.position.set(0, base + 0.098 + t * 0.056, 0.1 - t * 0.074);
    cross.rotation.set(-0.95 - t * 0.4, 0, 0);
    group.add(cross);
  }

  return group;
}

// ---------------------------------------------------------------- glasses

function buildGlasses(mats: CharacterMaterialSet): THREE.Group {
  const group = new THREE.Group();
  group.name = "glasses-frame";
  group.position.copy(HEAD.center);

  const rimRadius = 0.0305;
  const lensZ = 0.108;
  const lensY = -0.014;
  for (const side of [1, -1] as const) {
    const cx = side * 0.04;
    const rim = mesh(new THREE.TorusGeometry(rimRadius, 0.0019, 6, 30), mats.glassesFrame, "rim");
    rim.position.set(cx, lensY, lensZ);
    group.add(rim);

    const lens = mesh(new THREE.CircleGeometry(rimRadius - 0.0006, 28), mats.lens, "lens");
    lens.position.set(cx, lensY, lensZ - 0.0004);
    group.add(lens);

    // temple arm sweeping back over the ear
    const temple = sweptLock(
      [
        v3(side * (cx + rimRadius - 0.001), lensY + 0.004, lensZ),
        v3(side * 0.078, -0.004, 0.062),
        v3(side * 0.086, -0.006, 0.018),
        v3(side * 0.086, -0.012, -0.012),
      ],
      { rootRadius: 0.0017, tipRadius: 0.0012, flatten: 0.85, stations: 12, radial: 5 },
    );
    group.add(mesh(temple, mats.glassesFrame, "temple"));
  }

  const bridge = sweptLock(
    [
      v3(-0.011, lensY + 0.012, lensZ),
      v3(-0.006, lensY + 0.019, lensZ + 0.002),
      v3(0.006, lensY + 0.019, lensZ + 0.002),
      v3(0.011, lensY + 0.012, lensZ),
    ],
    { rootRadius: 0.0016, tipRadius: 0.0016, flatten: 0.9, stations: 10, radial: 5 },
  );
  group.add(mesh(bridge, mats.glassesFrame, "bridge"));

  return group;
}

// ---------------------------------------------------------------- hair

interface LockSpec {
  /** Root azimuth/elevation on the scalp, tip azimuth/elevation, how far the tip lifts off. */
  az0: number;
  el0: number;
  az1: number;
  el1: number;
  lift: number;
  swirl: number;
  r0: number;
  r1: number;
}

/** Hair volume: a big readable mass with pointed tips — not a pile of thin strands. */
function buildHair(mats: CharacterMaterialSet): { group: THREE.Group; locks: THREE.Group[] } {
  const group = new THREE.Group();
  group.name = "hair-frame";
  group.position.copy(HEAD.center);

  const capCenter = v3(0, 0.028, -0.006);
  const radii = v3(0.117, 0.119, 0.118);

  const scalp = (azimuth: number, elevation: number, out: number): THREE.Vector3 =>
    v3(
      capCenter.x + radii.x * Math.sin(azimuth) * Math.cos(elevation) * out,
      capCenter.y + radii.y * Math.sin(elevation) * out,
      capCenter.z + radii.z * Math.cos(azimuth) * Math.cos(elevation) * out,
    );

  const capShape = (dir: THREE.Vector3): number => {
    // hairline: high over the forehead, dipping at the temples and down to the nape. Below it the
    // shell is pulled inside the skull so the cap never reads as a dark band across the face.
    const front = smoothstep(-0.35, 0.85, dir.z);
    const hairline = -0.45 + 1.22 * front - 0.05 * Math.abs(dir.x);
    const below = smoothstep(hairline + 0.06, hairline - 0.3, dir.y);
    let r = 1 - 0.44 * below;
    // crown volume
    r *= 1 + 0.07 * smoothstep(-0.2, 0.9, dir.y);
    // lumpiness so the silhouette is never a smooth egg
    const lump = Math.sin(dir.x * 7.2 + 0.6) * 0.55 + Math.sin(dir.z * 6.2 - 0.3) * 0.45;
    r *= 1 + 0.05 * lump * smoothstep(-0.4, 0.3, dir.y);
    return r;
  };
  const capGeo = sculptEllipsoid(radii, capShape, { width: 46, height: 32 });
  group.add(mesh(capGeo, mats.hair, "hair-cap", capCenter));

  const specs: LockSpec[] = [
    // ---- fringe: overlapping clumps falling across the forehead, longest on the character's right
    { az0: -0.2, el0: 1.06, az1: -0.66, el1: 0.2, lift: 0.03, swirl: -0.34, r0: 0.04, r1: 0.009 },
    { az0: 0.16, el0: 1.05, az1: -0.24, el1: 0.06, lift: 0.04, swirl: -0.26, r0: 0.036, r1: 0.009 },
    { az0: -0.6, el0: 1.0, az1: -1.04, el1: 0.12, lift: 0.04, swirl: -0.2, r0: 0.038, r1: 0.009 },
    { az0: 0.5, el0: 1.0, az1: 0.32, el1: 0.02, lift: 0.04, swirl: 0.26, r0: 0.034, r1: 0.009 },
    { az0: -1.0, el0: 0.94, az1: -1.34, el1: 0.04, lift: 0.04, swirl: -0.16, r0: 0.033, r1: 0.008 },
    { az0: 0.85, el0: 0.94, az1: 0.98, el1: -0.08, lift: 0.04, swirl: 0.18, r0: 0.033, r1: 0.008 },
    { az0: 1.2, el0: 0.86, az1: 1.38, el1: -0.22, lift: 0.05, swirl: 0.12, r0: 0.03, r1: 0.008 },
    { az0: -0.32, el0: 0.92, az1: -0.54, el1: 0.04, lift: 0.05, swirl: -0.12, r0: 0.03, r1: 0.008 },
    { az0: 0.62, el0: 0.86, az1: 0.5, el1: 0.14, lift: 0.06, swirl: 0.2, r0: 0.028, r1: 0.007 },
    { az0: -0.82, el0: 0.84, az1: -0.96, el1: 0.12, lift: 0.06, swirl: -0.14, r0: 0.027, r1: 0.007 },
    { az0: 0.36, el0: 0.9, az1: 0.24, el1: 0.24, lift: 0.05, swirl: 0.18, r0: 0.032, r1: 0.007 },
    { az0: 0.12, el0: 0.86, az1: 0.02, el1: 0.16, lift: 0.05, swirl: 0.1, r0: 0.03, r1: 0.007 },
    // ---- crown: a loose side part sweeping both ways
    { az0: 0.3, el0: 1.38, az1: -0.92, el1: 1.0, lift: 0.03, swirl: -0.38, r0: 0.042, r1: 0.011 },
    { az0: -0.44, el0: 1.38, az1: 0.68, el1: 1.02, lift: 0.03, swirl: 0.34, r0: 0.04, r1: 0.011 },
    { az0: 0.94, el0: 1.26, az1: 1.4, el1: 0.76, lift: 0.04, swirl: 0.26, r0: 0.036, r1: 0.01 },
    { az0: -0.98, el0: 1.26, az1: -1.44, el1: 0.78, lift: 0.04, swirl: -0.26, r0: 0.036, r1: 0.01 },
    { az0: 1.54, el0: 1.1, az1: 2.04, el1: 0.62, lift: 0.05, swirl: 0.2, r0: 0.033, r1: 0.009 },
    { az0: -1.54, el0: 1.1, az1: -2.04, el1: 0.62, lift: 0.05, swirl: -0.2, r0: 0.033, r1: 0.009 },
    { az0: 2.5, el0: 1.04, az1: 3.06, el1: 0.7, lift: 0.05, swirl: 0.12, r0: 0.031, r1: 0.009 },
    { az0: -2.5, el0: 1.04, az1: -3.06, el1: 0.7, lift: 0.05, swirl: -0.12, r0: 0.031, r1: 0.009 },
    // ---- sides, short above the ears
    { az0: 1.66, el0: 0.46, az1: 1.78, el1: -0.24, lift: 0.04, swirl: 0.1, r0: 0.028, r1: 0.008 },
    { az0: -1.66, el0: 0.46, az1: -1.78, el1: -0.24, lift: 0.04, swirl: -0.1, r0: 0.028, r1: 0.008 },
    { az0: 2.14, el0: 0.3, az1: 2.32, el1: -0.4, lift: 0.03, swirl: 0.07, r0: 0.026, r1: 0.008 },
    { az0: -2.14, el0: 0.3, az1: -2.32, el1: -0.4, lift: 0.03, swirl: -0.07, r0: 0.026, r1: 0.008 },
    // ---- nape
    { az0: 2.9, el0: 0.5, az1: 3.06, el1: -0.44, lift: 0.03, swirl: 0.05, r0: 0.028, r1: 0.008 },
    { az0: -2.9, el0: 0.5, az1: -3.06, el1: -0.44, lift: 0.03, swirl: -0.05, r0: 0.028, r1: 0.008 },
    { az0: 3.14, el0: 0.72, az1: 3.22, el1: -0.48, lift: 0.03, swirl: 0.03, r0: 0.028, r1: 0.008 },
    { az0: 0.05, el0: 1.3, az1: 0.36, el1: 0.98, lift: 0.06, swirl: 0.26, r0: 0.03, r1: 0.007 },
    { az0: -0.08, el0: 1.22, az1: -0.5, el1: 0.9, lift: 0.06, swirl: -0.26, r0: 0.028, r1: 0.007 },
    // ---- tufts that break the crown silhouette
    { az0: 0.4, el0: 1.42, az1: 0.02, el1: 1.26, lift: 0.1, swirl: -0.44, r0: 0.024, r1: 0.006 },
    { az0: -0.52, el0: 1.42, az1: -0.96, el1: 1.2, lift: 0.09, swirl: 0.38, r0: 0.022, r1: 0.006 },
    { az0: 1.16, el0: 1.3, az1: 1.5, el1: 1.12, lift: 0.1, swirl: 0.34, r0: 0.02, r1: 0.005 },
    { az0: -1.2, el0: 1.28, az1: -1.6, el1: 1.08, lift: 0.09, swirl: -0.3, r0: 0.02, r1: 0.005 },
  ];

  const locks: THREE.Group[] = [];
  const rand = seededRandom(0x5eed1a);
  for (let i = 0; i < specs.length; i += 1) {
    const spec = specs[i];
    if (!spec) continue;
    const jitterAz = (rand() - 0.5) * 0.06;
    const jitterEl = (rand() - 0.5) * 0.06;
    const points: THREE.Vector3[] = [];
    const steps = [0, 0.34, 0.7, 1];
    for (const step of steps) {
      const azimuth = spec.az0 + (spec.az1 - spec.az0) * step + spec.swirl * Math.sin(Math.PI * step) + jitterAz * step;
      const elevation = spec.el0 + (spec.el1 - spec.el0) * step + jitterEl * step;
      const out = 0.99 + spec.lift * step * step;
      points.push(scalp(azimuth, elevation, out));
    }
    const root = points[0];
    if (!root) continue;
    const local = points.map((p) => p.clone().sub(root));
    const geometry = sweptLock(local, {
      rootRadius: spec.r0 * 0.86,
      tipRadius: spec.r1 * 0.72,
      flatten: 0.46,
      stations: 12,
      radial: 7,
      taperPower: 1.15,
    });
    const lockGroup = new THREE.Group();
    lockGroup.name = `hair-lock-${i}`;
    lockGroup.position.copy(root);
    lockGroup.add(mesh(geometry, mats.hair, `hair-lock-mesh-${i}`));
    lockGroup.userData.phase = i * 0.7;
    group.add(lockGroup);
    locks.push(lockGroup);
  }

  return { group, locks };
}

// ---------------------------------------------------------------- assembly

export function createCharacterRig(): CharacterRig {
  const mats = createCharacterMaterials();
  const root = new THREE.Group();
  root.name = "character";

  const frames: Record<LayerName, FrameSet> = {
    body: createFrames("body"),
    tee: createFrames("tee"),
    pants: createFrames("pants"),
    cardigan: createFrames("cardigan"),
    shoes: createFrames("shoes"),
    glasses: createFrames("glasses"),
    hair: createFrames("hair"),
  };
  for (const name of LAYER_NAMES) root.add(frames[name].layer);

  // ---- body -------------------------------------------------------------
  {
    const f = frames.body;
    f.head.add(buildSkull(mats));
    f.torso.add(mesh(torsoLoft(mats), mats.skin, "torso"));
    f.torso.add(buildNeck(mats));
    f.torso.add(buildPelvis(mats));
    f.torso.add(buildBriefs(mats));
    const armSpecL: ArmSpec = { ...ARM_L, curl: 0.25, twist: -0.4, bend: 0.12 };
    const armSpecR: ArmSpec = { ...ARM_R, curl: 1, twist: 0.5, bend: 0.62 };
    f.armL.add(buildArm(mats, armSpecL, 1));
    f.armR.add(buildArm(mats, armSpecR, -1));
    f.legL.add(buildLeg(mats, LEG_L, 1));
    f.legR.add(buildLeg(mats, LEG_R, -1));
  }

  // ---- tee --------------------------------------------------------------
  {
    const f = frames.tee;
    const built = buildTee(mats);
    // the sleeve groups are already authored in shoulder-local space
    f.torso.add(built.torso);
    f.armL.add(built.armL);
    f.armR.add(built.armR);
  }

  // ---- trousers ---------------------------------------------------------
  {
    const f = frames.pants;
    const built = buildPants(mats);
    f.torso.add(built.torso);
    f.legL.add(built.legL);
    f.legR.add(built.legR);
  }

  // ---- cardigan ---------------------------------------------------------
  {
    const f = frames.cardigan;
    const built = buildCardigan(mats);
    f.torso.add(built.torso);
    f.armL.add(built.armL);
    f.armR.add(built.armR);
  }

  // ---- shoes ------------------------------------------------------------
  {
    const f = frames.shoes;
    const shoeL = buildShoe(mats, 1, FOOT_L_YAW);
    const shoeR = buildShoe(mats, -1, FOOT_R_YAW);
    shoeL.position.copy(LEG_L.ankle).sub(LEG_L.hip);
    shoeR.position.copy(LEG_R.ankle).sub(LEG_R.hip);
    f.legL.add(shoeL);
    f.legR.add(shoeR);
  }

  // ---- glasses ----------------------------------------------------------
  frames.glasses.head.add(buildGlasses(mats));

  // ---- hair -------------------------------------------------------------
  const hairBuild = buildHair(mats);
  frames.hair.head.add(hairBuild.group);

  // ---- shape + animation state -----------------------------------------
  const target: Required<BulkTarget> = { height: 1, torso: 1, belly: 1, limbs: 1, head: 1 };
  const current: Required<BulkTarget> = { ...target };
  let elapsed = 0;

  const applyFrames = (): void => {
    const { height, torso: torsoW, belly, limbs, head: headW } = current;
    root.scale.setScalar(height);

    const depth = 1 + (torsoW - 1) * 0.62 + (belly - 1) * 0.55;
    const shoulderShift = (torsoW - 1) * 0.085;
    const legShift = (limbs - 1) * 0.02;
    const headScale = 1 + (headW - 1) * 0.6 + (torsoW - 1) * 0.18;

    const breath = Math.sin(elapsed * 1.35);
    const sway = Math.sin(elapsed * 0.62);
    const hairSway = Math.sin(elapsed * 0.86);

    for (const name of LAYER_NAMES) {
      const f = frames[name];
      f.torso.scale.set(torsoW, 1, depth);
      f.torso.position.y = breath * 0.0032;
      f.torso.rotation.y = 0.0;

      f.head.scale.setScalar(headScale);
      f.head.rotation.set(
        HEAD.rotation.x + breath * 0.004,
        HEAD.rotation.y + sway * 0.016,
        HEAD.rotation.z + Math.sin(elapsed * 0.48) * 0.009,
      );

      f.armL.position.set(ARM_L.shoulder.x + shoulderShift, ARM_L.shoulder.y, ARM_L.shoulder.z);
      f.armL.scale.set(limbs, 1, limbs);
      f.armL.rotation.set(Math.sin(elapsed * 0.8) * 0.01, 0, -0.016 + breath * 0.014);

      f.armR.position.set(ARM_R.shoulder.x - shoulderShift, ARM_R.shoulder.y, ARM_R.shoulder.z);
      f.armR.scale.set(limbs, 1, limbs);
      f.armR.rotation.set(0, 0, 0.012 - breath * 0.008);

      f.legL.position.set(LEG_L.hip.x + legShift, LEG_L.hip.y, LEG_L.hip.z);
      f.legL.scale.set(limbs, 1, limbs);
      f.legR.position.set(LEG_R.hip.x - legShift, LEG_R.hip.y, LEG_R.hip.z);
      f.legR.scale.set(limbs, 1, limbs);
    }

    // hair drift, outermost locks moving most
    const hairGroup = hairBuild.group;
    hairGroup.rotation.z = hairSway * 0.006;
    for (let i = 0; i < hairBuild.locks.length; i += 1) {
      const lock = hairBuild.locks[i];
      if (!lock) continue;
      const phase = typeof lock.userData.phase === "number" ? lock.userData.phase : i * 0.7;
      lock.rotation.z = Math.sin(elapsed * 1.1 + phase) * 0.018;
      lock.rotation.x = Math.sin(elapsed * 0.9 + phase * 1.3) * 0.014;
    }
  };
  applyFrames();

  const setLayer = (name: LayerName, visible: boolean): void => {
    const layer = frames[name]?.layer;
    if (layer) layer.visible = visible;
  };

  const setOutfit = (id: string): void => {
    const preset = OUTFIT_PRESETS.find((o) => o.id === id) ?? OUTFIT_PRESETS[0];
    const shown = new Set<LayerName>(preset?.layers ?? []);
    for (const name of LAYER_NAMES) setLayer(name, shown.has(name));
  };
  setOutfit("cardigan");

  return {
    root,
    setBulk(bulk: BulkTarget) {
      target.height = bulk.height ?? 1;
      target.torso = bulk.torso ?? 1;
      target.belly = bulk.belly ?? 1;
      target.limbs = bulk.limbs ?? 1;
      target.head = bulk.head ?? 1;
    },
    update(dt: number) {
      const step = Math.max(0.001, Math.min(0.1, dt));
      elapsed += step;
      current.height = THREE.MathUtils.damp(current.height, target.height, 3.2, step);
      current.torso = THREE.MathUtils.damp(current.torso, target.torso, 3.4, step);
      current.belly = THREE.MathUtils.damp(current.belly, target.belly, 3.4, step);
      current.limbs = THREE.MathUtils.damp(current.limbs, target.limbs, 3.4, step);
      current.head = THREE.MathUtils.damp(current.head, target.head, 3.2, step);
      applyFrames();
    },
    setLayer,
    setOutfit,
    dispose() {
      root.traverse((object) => {
        const asMesh = object as THREE.Mesh;
        if (asMesh.isMesh) asMesh.geometry.dispose();
      });
      mats.dispose();
      root.clear();
    },
  };
}

/**
 * The model factory the page consumes: a `THREE.Group` standing on y = 0 whose top is at
 * `CHARACTER_HEIGHT_M`. Use `createCharacterRig()` instead when you also want the animation
 * (`update`), the shape easing (`setBulk`), the layer toggles and the disposal hook.
 */
export function createCharacterModel(): THREE.Group {
  return createCharacterRig().root;
}
