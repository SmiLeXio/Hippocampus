/**
 * Procedural geometry helpers for the character factory.
 *
 * Everything here builds real `BufferGeometry` from analytic descriptions: nothing is loaded from
 * disk, nothing is imported from three's examples/ folder, and every function is deterministic.
 */
import * as THREE from "three";

const TAU = Math.PI * 2;

/**
 * Signed power. Used to morph a circle into a superellipse: `e === 1` is a plain circle,
 * `e < 1` squares it off, so a single loft can describe both a soft cloth tube and a boxy hem.
 */
export function sgnPow(value: number, exponent: number): number {
  if (value === 0) return 0;
  return Math.sign(value) * Math.pow(Math.abs(value), exponent);
}

/** One horizontal slice of a lofted surface. */
export interface LoftSection {
  /** Height of this slice along the object's local +Y. */
  y: number;
  /** Half-extent along X. */
  rx: number;
  /** Half-extent along Z. */
  rz: number;
  /** Centre offset along X (default 0). */
  cx?: number;
  /** Centre offset along Z (default 0). */
  cz?: number;
  /** Superellipse exponent: 2 = ellipse, 4+ = boxy. Default 2. */
  n?: number;
  /**
   * Start of the angular sweep in radians, measured from the front (+Z) and turning toward +X.
   * Defaults to 0; a value above zero opens the front of the shell (the cardigan).
   */
  startAngle?: number;
  /** End of the angular sweep in radians. Defaults to +TAU. */
  endAngle?: number;
}

export interface LoftOptions {
  /** Facets around the sweep. Default 32. */
  radial?: number;
  /** Close the bottom with a fan. Default false. */
  capBottom?: boolean;
  /** Close the top with a fan. Default false. */
  capTop?: boolean;
  /** Flip triangle winding (used by mirrored parts). Default false. */
  flipWinding?: boolean;
}

function sectionPoint(section: LoftSection, theta: number, out: THREE.Vector3): THREE.Vector3 {
  const n = section.n ?? 2;
  const e = 2 / Math.max(1, n);
  const cx = section.cx ?? 0;
  const cz = section.cz ?? 0;
  const x = cx + section.rx * sgnPow(Math.sin(theta), e);
  const z = cz + section.rz * sgnPow(Math.cos(theta), e);
  return out.set(x, section.y, z);
}

/**
 * Loft a stack of sections into an indexed triangle surface.
 *
 * Each ring carries `radial + 1` vertices so the seam keeps a clean UV run, which is what the
 * fabric normal maps need. Open front shells simply declare `startAngle`/`endAngle`.
 */
export function loftSections(sections: LoftSection[], options: LoftOptions = {}): THREE.BufferGeometry {
  const radial = Math.max(6, Math.floor(options.radial ?? 32));
  const rings: LoftSection[] = sections.filter((s) => Number.isFinite(s.y) && s.rx > 0 && s.rz > 0);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const scratch = new THREE.Vector3();

  if (rings.length < 2) return new THREE.BufferGeometry();

  for (let r = 0; r < rings.length; r += 1) {
    const section = rings[r];
    if (!section) continue;
    const start = section.startAngle ?? 0;
    const end = section.endAngle ?? TAU;
    for (let i = 0; i <= radial; i += 1) {
      const t = i / radial;
      const theta = start + (end - start) * t;
      sectionPoint(section, theta, scratch);
      positions.push(scratch.x, scratch.y, scratch.z);
      uvs.push(t, r / Math.max(1, rings.length - 1));
    }
  }

  const stride = radial + 1;
  for (let r = 0; r < rings.length - 1; r += 1) {
    for (let i = 0; i < radial; i += 1) {
      const a = r * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      if (options.flipWinding) {
        indices.push(a, c, b, b, c, d);
      } else {
        indices.push(a, b, c, b, d, c);
      }
    }
  }

  const addCap = (section: LoftSection, flip: boolean) => {
    const centerIndex = positions.length / 3;
    positions.push(section.cx ?? 0, section.y, section.cz ?? 0);
    uvs.push(0.5, flip ? 0 : 1);
    const ringStart = flip ? (rings.length - 1) * stride : 0;
    const start = section.startAngle ?? 0;
    const end = section.endAngle ?? TAU;
    const closed = Math.abs(end - start - TAU) < 1e-3;
    const last = closed ? radial - 1 : radial;
    for (let i = 0; i < last; i += 1) {
      const a = ringStart + i;
      const b = ringStart + i + 1;
      if (flip) indices.push(centerIndex, a, b);
      else indices.push(centerIndex, b, a);
    }
  };
  if (options.capBottom) {
    const first = rings[0];
    if (first) addCap(first, false);
  }
  if (options.capTop) {
    const last = rings[rings.length - 1];
    if (last) addCap(last, true);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  weldSeamNormals(geometry, rings.length, radial);
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Average the normals of the duplicated seam column so a closed loft shows no crease.
 *
 * The seam vertex exists twice (u = 0 and u = 1) so the texture can run around the surface; its two
 * copies sit on different triangles and `computeVertexNormals` therefore gives them different
 * normals — which reads as a hard vertical crease exactly where the front of a garment is.
 */
export function weldSeamNormals(geometry: THREE.BufferGeometry, rows: number, radial: number): void {
  const normal = geometry.getAttribute("normal") as THREE.BufferAttribute | undefined;
  if (!normal) return;
  const stride = radial + 1;
  for (let row = 0; row < rows; row += 1) {
    const first = row * stride;
    const last = first + radial;
    if (last >= normal.count) break;
    const x = normal.getX(first) + normal.getX(last);
    const y = normal.getY(first) + normal.getY(last);
    const z = normal.getZ(first) + normal.getZ(last);
    const length = Math.hypot(x, y, z) || 1;
    normal.setXYZ(first, x / length, y / length, z / length);
    normal.setXYZ(last, x / length, y / length, z / length);
  }
  normal.needsUpdate = true;
}

/** One slice of a limb tube that follows a path. */
export interface PathStation {
  point: THREE.Vector3;
  /** Half-extent across the frame's side axis. */
  rx: number;
  /** Half-extent across the frame's forward axis. */
  rz: number;
  /** Twist about the tangent, in radians. */
  twist?: number;
}

export interface TubeOptions {
  radial?: number;
  capStart?: boolean;
  capEnd?: boolean;
  /** Reference axis used to build the frame. Defaults to +Z; pass +X for near-vertical limbs. */
  reference?: THREE.Vector3;
}

/**
 * Sweep an elliptical section along a polyline. Used for arms, sleeves and trouser legs where the
 * limb changes direction at the elbow or knee and a straight capsule would cut the corner.
 */
export function tubeAlongPath(stations: PathStation[], options: TubeOptions = {}): THREE.BufferGeometry {
  const radial = Math.max(6, Math.floor(options.radial ?? 24));
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  if (stations.length < 2) return new THREE.BufferGeometry();

  const positionAttribute: number[] = [];
  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const reference = options.reference ? options.reference.clone() : new THREE.Vector3(0, 0, 1);

  for (let s = 0; s < stations.length; s += 1) {
    const station = stations[s];
    if (!station) continue;
    const prev = stations[Math.max(0, s - 1)] ?? station;
    const next = stations[Math.min(stations.length - 1, s + 1)] ?? station;
    tangent.copy(next.point).sub(prev.point);
    if (tangent.lengthSq() < 1e-10) tangent.set(0, 1, 0);
    tangent.normalize();

    side.crossVectors(reference, tangent);
    if (side.lengthSq() < 1e-8) side.set(1, 0, 0);
    side.normalize();
    forward.crossVectors(tangent, side).normalize();

    const twist = station.twist ?? 0;
    for (let i = 0; i <= radial; i += 1) {
      const t = i / radial;
      const theta = t * TAU + twist;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const x = station.point.x + side.x * station.rx * cosT + forward.x * station.rz * sinT;
      const y = station.point.y + side.y * station.rx * cosT + forward.y * station.rz * sinT;
      const z = station.point.z + side.z * station.rx * cosT + forward.z * station.rz * sinT;
      positions.push(x, y, z);
      positionAttribute.push(x, y, z);
      uvs.push(t, s / Math.max(1, stations.length - 1));
    }
  }

  const stride = radial + 1;
  for (let s = 0; s < stations.length - 1; s += 1) {
    for (let i = 0; i < radial; i += 1) {
      const a = s * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const addCap = (station: PathStation, ringIndex: number, flip: boolean) => {
    const centerIndex = positions.length / 3;
    const center = station.point;
    positions.push(center.x, center.y, center.z);
    uvs.push(0.5, flip ? 1 : 0);
    const ringStart = ringIndex * stride;
    for (let i = 0; i < radial; i += 1) {
      const a = ringStart + i;
      const b = ringStart + i + 1;
      if (flip) indices.push(centerIndex, b, a);
      else indices.push(centerIndex, a, b);
    }
  };
  if (options.capStart) {
    const first = stations[0];
    if (first) addCap(first, 0, true);
  }
  if (options.capEnd) {
    const last = stations[stations.length - 1];
    if (last) addCap(last, stations.length - 1, false);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  weldSeamNormals(geometry, stations.length, radial);
  geometry.computeBoundingSphere();
  return geometry;
}

/** Radial sculpting: `shape` receives the unit direction (in the sculpted frame) and returns a multiplier. */
export type SculptFn = (dir: THREE.Vector3) => number;

/**
 * Build a smooth organic volume from an ellipsoid whose radius is warped by `shape`.
 *
 * The sphere keeps its own UVs and a closed, pole-safe topology, so the result is a continuous
 * surface rather than a pile of primitives — which is what the head and the hair cap need.
 */
export function sculptEllipsoid(
  radii: { x: number; y: number; z: number },
  shape: SculptFn,
  segments: { width?: number; height?: number } = {},
): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(1, segments.width ?? 56, segments.height ?? 40);
  const position = geometry.getAttribute("position") as THREE.BufferAttribute;
  const dir = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 1) {
    dir.set(position.getX(i), position.getY(i), position.getZ(i));
    if (dir.lengthSq() < 1e-12) dir.set(0, 1, 0);
    dir.normalize();
    const base =
      1 /
      Math.sqrt(
        (dir.x * dir.x) / (radii.x * radii.x) +
          (dir.y * dir.y) / (radii.y * radii.y) +
          (dir.z * dir.z) / (radii.z * radii.z),
      );
    const radius = base * Math.max(0.05, shape(dir));
    position.setXYZ(i, dir.x * radius, dir.y * radius, dir.z * radius);
  }
  position.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

export interface LockOptions {
  /** Radius at the root. */
  rootRadius: number;
  /** Radius at the tip (a small number makes the lock pointed). */
  tipRadius: number;
  /** Flattening across the lock: < 1 gives a flat ribbon, 1 a round strand. */
  flatten?: number;
  /** Number of rings along the curve. */
  stations?: number;
  /** Facets around the lock. */
  radial?: number;
  /** Taper curve exponent: > 1 keeps the lock thick longer, < 1 thins it quickly. */
  taperPower?: number;
}

/**
 * Sweep a tapered, flattened lock along a spline — the building block for hair locks and eyebrows.
 */
export function sweptLock(points: THREE.Vector3[], options: LockOptions): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points, false, "catmullrom", 0.4);
  const stations = Math.max(4, Math.floor(options.stations ?? 14));
  const flatten = options.flatten ?? 0.72;
  const taperPower = options.taperPower ?? 0.8;
  const list: PathStation[] = [];
  for (let i = 0; i <= stations; i += 1) {
    const t = i / stations;
    const point = curve.getPoint(t);
    const eased = Math.pow(t, taperPower);
    const radius = options.rootRadius + (options.tipRadius - options.rootRadius) * eased;
    list.push({ point, rx: radius, rz: radius * flatten, twist: t * 0.45 });
  }
  return tubeAlongPath(list, {
    radial: options.radial ?? 8,
    capStart: true,
    capEnd: true,
    reference: new THREE.Vector3(0, 0, 1),
  });
}

/** Mirror a geometry across the YZ plane, flipping the winding so the mirror still faces outward. */
export function mirrorAcrossX(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const mirrored = geometry.clone();
  mirrored.scale(-1, 1, 1);
  const index = mirrored.getIndex();
  if (index) {
    // A reflection inverts winding: swap the 2nd and 3rd index of every triangle to flip it back.
    const array = index.array;
    for (let i = 0; i + 2 < array.length; i += 3) {
      const second = array[i + 1] ?? 0;
      const third = array[i + 2] ?? 0;
      array[i + 1] = third;
      array[i + 2] = second;
    }
    index.needsUpdate = true;
  }
  mirrored.computeVertexNormals();
  mirrored.computeBoundingSphere();
  return mirrored;
}

/** Convert a height canvas into a tangent-space normal map texture. */
export function heightCanvasToNormalTexture(
  canvas: HTMLCanvasElement,
  strength = 2.0,
  repeat = 1,
): THREE.CanvasTexture {
  const size = canvas.width;
  const source = canvas.getContext("2d");
  const texture = document.createElement("canvas");
  texture.width = size;
  texture.height = size;
  const target = texture.getContext("2d");
  if (source && target) {
    const heightData = source.getImageData(0, 0, size, size);
    const out = target.createImageData(size, size);
    const at = (x: number, y: number) => {
      const px = ((x + size) % size) * 4;
      const py = ((y + size) % size) * 4;
      return heightData.data[py + px] ?? 0;
    };
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const dx = (at(x + 1, y) - at(x - 1, y)) / 255;
        const dy = (at(x, y + 1) - at(x, y - 1)) / 255;
        const nx = -dx * strength;
        const ny = -dy * strength;
        const nz = 1;
        const length = Math.hypot(nx, ny, nz);
        const offset = (y * size + x) * 4;
        out.data[offset] = Math.round(((nx / length) * 0.5 + 0.5) * 255);
        out.data[offset + 1] = Math.round(((ny / length) * 0.5 + 0.5) * 255);
        out.data[offset + 2] = Math.round(((nz / length) * 0.5 + 0.5) * 255);
        out.data[offset + 3] = 255;
      }
    }
    target.putImageData(out, 0, 0);
  }
  const map = new THREE.CanvasTexture(texture);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.setScalar(repeat);
  map.needsUpdate = true;
  return map;
}

/** A small deterministic PRNG, so procedural placement is identical on every build. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
