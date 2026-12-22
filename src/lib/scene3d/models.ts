import {
  BufferGeometry,
  CapsuleGeometry,
  CatmullRomCurve3,
  type Color,
  DataTexture,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshToonMaterial,
  NearestFilter,
  Quaternion,
  RedFormat,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Paint, Palette } from "@/lib/scene3d/colors";

/** Farthest a plant base may sit from the pot's axis (world units). */
export const PLANT_MAX_RADIUS = 1.1;
/** Radius inside which a poured granule is guaranteed to land on soil. */
export const SOIL_SCATTER_RADIUS = 1.2;
const SOIL_EDGE = 1.47;

/** Height of the soil mound at distance `r` from the pot's axis. */
export function soilHeight(r: number): number {
  const k = Math.min(1, r / SOIL_EDGE);
  return 0.82 - 0.14 * k * k;
}

export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let ramp: DataTexture | null = null;
/** Three-band light ramp: shade, mid, lit. Gives every surface the flat,
 *  stepped shading of a cartoon instead of a smooth gradient. */
export function toonRamp(): DataTexture {
  if (!ramp) {
    ramp = new DataTexture(new Uint8Array([150, 208, 255, 255]), 4, 1, RedFormat);
    ramp.minFilter = NearestFilter;
    ramp.magFilter = NearestFilter;
    ramp.needsUpdate = true;
  }
  return ramp;
}

const shift = (h: number, s: number, l: number) => (c: Color) => {
  c.offsetHSL(h, s, l);
};

/** Meshes tagged this way are skipped by the ink-outline pass. */
export const NO_OUTLINE = "noOutline";

function toon(palette: Palette, paint: Paint): MeshToonMaterial {
  const mat = new MeshToonMaterial({ gradientMap: toonRamp() });
  palette.bind(mat.color, paint);
  return mat;
}

const ball = (radius: number, detail = 1) =>
  new SphereGeometry(radius, Math.round(20 * detail), Math.round(14 * detail));

/** Smooth tube along a curve whose radius tapers from r0 to r1. */
function taperedTube(points: Vector3[], r0: number, r1: number, segments = 26, sides = 12) {
  const curve = new CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(segments, false);
  const positions: number[] = [];
  const indices: number[] = [];
  const p = new Vector3();
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    curve.getPointAt(t, p);
    const r = r0 + (r1 - r0) * t;
    const n = frames.normals[i];
    const b = frames.binormals[i];
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * Math.PI * 2;
      const cx = Math.cos(a) * r;
      const cy = Math.sin(a) * r;
      positions.push(
        p.x + cx * n.x + cy * b.x,
        p.y + cx * n.y + cy * b.y,
        p.z + cx * n.z + cy * b.z,
      );
    }
  }
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < sides; j++) {
      const a = i * sides + j;
      const b = i * sides + ((j + 1) % sides);
      const c = (i + 1) * sides + j;
      const d = (i + 1) * sides + ((j + 1) % sides);
      indices.push(a, b, c, b, d, c);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

const v3 = (x: number, y: number, z: number) => new Vector3(x, y, z);

/** One mesh from many parts that share a material: one draw call (and one
 *  outline, one shadow draw) instead of one per part. */
function merged(parts: BufferGeometry[], material: MeshToonMaterial): Mesh {
  const geometry = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return new Mesh(geometry, material);
}

/** Glazed bonsai pot — foot ring, pinstripe, rolled rim — holding a soil
 *  mound dressed with gravel, moss cushions, a rock and pebbles.
 *  Origin on the ground. */
export function buildPot(palette: Palette): Group {
  const group = new Group();

  const profile = [
    [0, 0.13],
    [0.84, 0.13],
    [0.9, 0.02],
    [0.96, 0],
    [1.1, 0],
    [1.16, 0.03],
    [1.2, 0.12],
    [1.34, 0.18],
    [1.47, 0.29],
    [1.56, 0.45],
    [1.615, 0.64],
    [1.66, 0.79],
    [1.69, 0.84],
    [1.75, 0.87],
    [1.775, 0.93],
    [1.75, 0.985],
    [1.67, 1.0],
    [1.57, 0.985],
    [1.52, 0.93],
    [1.49, 0.86],
    [1.47, 0.55],
  ].map(([r, y]) => new Vector2(r, y));
  group.add(new Mesh(new LatheGeometry(profile, 72), toon(palette, { css: "--bonsai-pot" })));

  const bandMat = toon(palette, { css: "--bonsai-band" });
  const band = new Mesh(new TorusGeometry(1.7, 0.092, 14, 72), bandMat);
  band.rotation.x = Math.PI / 2;
  band.position.y = 0.925;
  group.add(band);

  // A painted pinstripe low on the bowl and a glazed foot ring.
  for (const [radius, y, tube] of [
    [1.49, 0.33, 0.026],
    [1.03, 0.045, 0.05],
  ]) {
    const stripe = new Mesh(new TorusGeometry(radius, tube, 8, 72), bandMat);
    stripe.rotation.x = Math.PI / 2;
    stripe.position.y = y;
    stripe.userData[NO_OUTLINE] = true;
    group.add(stripe);
  }

  const soilProfile: Vector2[] = [];
  // Rim to centre: a lathe winds its faces to the left of the profile's
  // direction, so this order is what makes the mound face up.
  for (let i = 8; i >= 0; i--) {
    const r = (i / 8) * SOIL_EDGE;
    soilProfile.push(new Vector2(r, soilHeight(r)));
  }
  const soil = new Mesh(
    new LatheGeometry(soilProfile, 56),
    toon(palette, { css: "--bonsai-soil" }),
  );
  soil.userData[NO_OUTLINE] = true;
  group.add(soil);

  const rand = seeded(7);
  const onSoil = (angle: number, r: number, lift = 0) =>
    v3(Math.sin(angle) * r, soilHeight(r) + lift, Math.cos(angle) * r);

  // Top dressing: a scatter of gravel so the soil is not one flat colour.
  const gravel = new InstancedMesh(
    ball(0.034, 0.4),
    toon(palette, { css: "--bonsai-soil", tweak: shift(0, -0.02, 0.13) }),
    90,
  );
  const m = new Matrix4();
  const q = new Quaternion();
  for (let i = 0; i < gravel.count; i++) {
    const size = 0.6 + rand() * 0.9;
    m.compose(
      onSoil(rand() * Math.PI * 2, 0.3 + Math.sqrt(rand()) * 1.1, 0.004),
      q,
      v3(size, size * 0.45, size * (0.7 + rand() * 0.5)),
    );
    gravel.setMatrixAt(i, m);
  }
  gravel.userData[NO_OUTLINE] = true;
  group.add(gravel);

  // Moss grows in cushions: each one is a few overlapping lobes.
  const moss: BufferGeometry[] = [];
  const mossDeep: BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) {
    const angle = rand() * Math.PI * 2;
    // Kept clear of the trunk so the roots stay visible.
    const r = 0.66 + rand() * 0.5;
    const size = 0.17 + rand() * 0.13;
    const at = onSoil(angle, r, 0.01);
    for (let lobe = 0; lobe < 3; lobe++) {
      const offset = lobe === 0 ? 0 : size * 0.85;
      const turn = angle * 5 + lobe * 2.3;
      const deep = i % 3 === 0 || (lobe === 2 && i % 2 === 0);
      (deep ? mossDeep : moss).push(
        ball(size * (lobe === 0 ? 1 : 0.62))
          .scale(1, 0.42, 1)
          .translate(at.x + Math.sin(turn) * offset, at.y, at.z + Math.cos(turn) * offset),
      );
    }
  }
  group.add(
    merged(moss, toon(palette, { css: "--bonsai-sage" })),
    merged(mossDeep, toon(palette, { css: "--bonsai-leaf" })),
  );

  // A rock set beyond the plants' orbit, with pebbles strewn near the rim.
  const stones = [
    [2.55, 1.2, 0.19, 0.78],
    [2.78, 1.24, 0.11, 0.7],
    [0.6, 1.24, 0.11, 0.62],
    [0.92, 1.16, 0.065, 0.62],
    [3.95, 1.22, 0.09, 0.62],
    [5.35, 1.26, 0.07, 0.62],
  ].map(([angle, r, size, squash]) => {
    const at = onSoil(angle, r, size * squash * 0.45);
    return ball(size, 0.8)
      .scale(1.15, squash, 0.92)
      .rotateY(angle * 3)
      .translate(at.x, at.y, at.z);
  });
  group.add(
    merged(stones, toon(palette, { css: "--bonsai-cream", tweak: shift(0, -0.02, -0.07) })),
  );

  return group;
}

/** Storybook bonsai: surface roots, a winding trunk with a knot and a cut
 *  stub, and cloud pads of foliage. */
export function buildTree(palette: Palette, foliage: Paint): Group {
  const group = new Group();
  const bark = toon(palette, { css: "--bonsai-bark" });
  const barkDeep = toon(palette, { css: "--bonsai-bark", tweak: shift(0, 0, -0.12) });
  const y0 = soilHeight(0) - 0.06;

  const limbs: Array<[Vector3[], number, number]> = [
    [
      [
        v3(0, y0, 0),
        v3(0.2, y0 + 0.5, 0.06),
        v3(-0.14, y0 + 1.05, -0.05),
        v3(0.2, y0 + 1.6, 0.04),
        v3(0.08, y0 + 2.1, 0),
      ],
      0.26,
      0.09,
    ],
    [[v3(-0.1, y0 + 1.0, 0), v3(-0.55, y0 + 1.2, 0.14), v3(-0.92, y0 + 1.5, 0.22)], 0.12, 0.06],
    [[v3(0.2, y0 + 1.55, 0), v3(0.6, y0 + 1.7, -0.14), v3(0.88, y0 + 1.96, -0.2)], 0.1, 0.05],
    [[v3(0, y0 + 1.3, -0.05), v3(-0.1, y0 + 1.6, -0.38), v3(-0.2, y0 + 1.84, -0.55)], 0.09, 0.05],
    [[v3(0.1, y0 + 0.78, 0.05), v3(0.42, y0 + 0.98, 0.3), v3(0.6, y0 + 1.22, 0.44)], 0.08, 0.045],
  ];
  const wood = limbs.map(([points, r0, r1]) => taperedTube(points, r0, r1, 40, 16));

  // Nebari: roots that grip the soil instead of a trunk stuck in like a pole.
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.4 + (i % 2) * 0.25;
    const reach = 0.44 + (i % 3) * 0.08;
    const sx = Math.sin(a);
    const cz = Math.cos(a);
    wood.push(
      taperedTube(
        [
          v3(sx * 0.05, y0 + 0.34, cz * 0.05),
          v3(sx * 0.24, y0 + 0.14, cz * 0.24),
          v3(sx * reach, soilHeight(reach) - 0.05, cz * reach),
        ],
        0.12,
        0.045,
        14,
        10,
      ),
    );
  }

  // A pruned stub with its pale cut face, and a knot on the trunk.
  wood.push(
    taperedTube([v3(-0.02, y0 + 0.62, 0.02), v3(-0.3, y0 + 0.74, 0.12)], 0.075, 0.062, 6, 12),
  );
  group.add(merged(wood, bark));
  const cutFace = new Mesh(ball(0.058, 0.6), toon(palette, { css: "--bonsai-cream" }));
  cutFace.scale.set(0.45, 1, 1);
  cutFace.position.set(-0.3, y0 + 0.74, 0.12);
  cutFace.rotation.set(0, -0.4, 0.4);
  cutFace.userData[NO_OUTLINE] = true;
  group.add(cutFace);
  const knot = new Mesh(new TorusGeometry(0.05, 0.02, 8, 18), barkDeep);
  knot.position.set(0.19, y0 + 0.42, 0.24);
  knot.rotation.y = 0.25;
  knot.userData[NO_OUTLINE] = true;
  group.add(knot);

  const tint = (l: number) =>
    toon(palette, {
      ...foliage,
      tweak: (c) => {
        foliage.tweak?.(c);
        c.offsetHSL(0, 0.14, l);
      },
    });
  const leaf = tint(0.06);
  const glint = tint(0.14);
  const lightDir = v3(-0.3, 0.9, 0.32).normalize();

  // Each crown is one bonsai "cloud pad": a core, a ring of lobes around it,
  // smaller lobes piled on top and a flat underside, all fused into a single
  // skin so the lobes swell out of each other instead of reading as balls.
  const crowns: Array<[number, number, number, number]> = [
    [0.08, y0 + 2.3, 0, 0.6],
    [-0.98, y0 + 1.64, 0.22, 0.48],
    [0.94, y0 + 2.08, -0.2, 0.42],
    [-0.22, y0 + 1.96, -0.58, 0.36],
    [0.64, y0 + 1.34, 0.46, 0.27],
  ];
  const rand = seeded(23);
  crowns.forEach(([x, y, z, r], c) => {
    const lobes: Lobe[] = [
      { at: v3(0, 0, 0), r, squash: 0.8 },
      { at: v3(0, -r * 0.3, 0), r: r * 0.95, squash: 0.42 },
    ];
    const ring = r > 0.5 ? 7 : r > 0.3 ? 6 : 5;
    for (let i = 0; i < ring; i++) {
      const a = (i / ring) * Math.PI * 2 + c;
      lobes.push({
        at: v3(Math.sin(a) * r * 0.82, (rand() - 0.45) * r * 0.36, Math.cos(a) * r * 0.82),
        r: r * (0.44 + rand() * 0.12),
        squash: 0.86,
      });
    }
    for (let i = 0; i < 2; i++) {
      const a = c * 1.7 + i * 2.6;
      lobes.push({
        at: v3(Math.sin(a) * r * 0.34, r * 0.64, Math.cos(a) * r * 0.34),
        r: r * (0.42 - i * 0.07),
        squash: 0.84,
      });
    }
    const geometry = fusedLobes(lobes, 34 / r, r > 0.5 ? 64 : r > 0.3 ? 52 : 40);
    const pad = new Mesh(geometry, leaf);
    pad.position.set(x, y, z);
    group.add(pad);

    // Painted highlight: a smaller, lighter copy of the pad nudged toward
    // the light, so only a soft cap of it shows on the lit side.
    const cap = new Mesh(geometry, glint);
    cap.scale.setScalar(0.86);
    cap.position.copy(pad.position).addScaledVector(lightDir, r * 0.17);
    cap.userData[NO_OUTLINE] = true;
    group.add(cap);
  });

  return group;
}

type Lobe = { at: Vector3; r: number; squash: number };

/** One closed skin around a cluster of squashed spheres. Seen from the
 *  cluster's origin (which must lie inside the first lobe), the surface in
 *  each direction is a smooth maximum of where the ray leaves each lobe;
 *  `sharpness` sets how tight the crease between neighbours is, `segments`
 *  the mesh density around the equator. */
function fusedLobes(lobes: Lobe[], sharpness: number, segments: number): BufferGeometry {
  const reach = (d: Vector3) => {
    let sum = 0;
    for (const { at, r, squash } of lobes) {
      const dy = d.y / squash;
      const cy = at.y / squash;
      const a = d.x * d.x + dy * dy + d.z * d.z;
      const b = -2 * (d.x * at.x + dy * cy + d.z * at.z);
      const k = at.x * at.x + cy * cy + at.z * at.z - r * r;
      const disc = b * b - 4 * a * k;
      if (disc < 0) continue;
      const t = (-b + Math.sqrt(disc)) / (2 * a);
      if (t > 0) sum += Math.exp(sharpness * t);
    }
    return Math.log(sum) / sharpness;
  };
  const surface = (d: Vector3, out: Vector3) => out.copy(d).multiplyScalar(reach(d));

  const geometry = new SphereGeometry(1, segments, Math.round(segments * 0.66));
  const position = geometry.attributes.position;
  const normal = geometry.attributes.normal;
  const d = new Vector3();
  const side = new Vector3();
  const up = new Vector3();
  const p0 = new Vector3();
  const p1 = new Vector3();
  const p2 = new Vector3();
  const probe = new Vector3();
  for (let i = 0; i < position.count; i++) {
    d.fromBufferAttribute(position, i).normalize();
    // Normals come from the surface itself (two nearby samples), so the
    // sphere's UV seam and poles leave no visible line.
    side.set(-d.z, 0, d.x);
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    side.normalize();
    up.crossVectors(d, side);
    surface(d, p0);
    surface(probe.copy(d).addScaledVector(side, 0.012).normalize(), p1);
    surface(probe.copy(d).addScaledVector(up, 0.012).normalize(), p2);
    p1.sub(p0);
    p2.sub(p0);
    probe.crossVectors(p1, p2).normalize();
    if (probe.dot(d) < 0) probe.negate();
    position.setXYZ(i, p0.x, p0.y, p0.z);
    normal.setXYZ(i, probe.x, probe.y, probe.z);
  }
  geometry.computeBoundingSphere();
  return geometry;
}

/** Height of the tree's crown above the ground — used to anchor its label. */
export const TREE_TOP = soilHeight(0) + 2.74;

export type PlantKind = "plant" | "kinoko" | "flower";

/** One orbiting plant. Origin at its base; `height` is its unscaled top. */
export function buildPlant(
  palette: Palette,
  kind: PlantKind,
  paint: Paint,
  seed: number,
): { group: Group; height: number } {
  const group = new Group();
  // The data palette is tuned for flat 2D glyphs; lift it a little so the
  // rounded toon shapes read as candy-bright rather than dusty.
  const vivid: Paint = {
    ...paint,
    tweak: (c) => {
      paint.tweak?.(c);
      c.offsetHSL(0, 0.14, 0.03);
    },
  };
  const main = toon(palette, vivid);

  if (kind === "kinoko") {
    const cream = toon(palette, { css: "--bonsai-cream" });
    const stalk = new Mesh(new CapsuleGeometry(0.1, 0.2, 6, 14), cream);
    stalk.position.y = 0.19;
    // A dome that tucks under at the rim — more bun than umbrella.
    const cap = new Mesh(new SphereGeometry(0.3, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.62), main);
    cap.scale.y = 0.86;
    cap.position.y = 0.36;
    group.add(stalk, cap);
    const rand = seeded(seed);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + rand();
      const tilt = 0.3 + rand() * 0.75;
      const spot = new Mesh(ball(0.045 + rand() * 0.025, 0.6), cream);
      spot.position.set(
        Math.sin(a) * Math.sin(tilt) * 0.29,
        0.36 + Math.cos(tilt) * 0.29 * 0.86,
        Math.cos(a) * Math.sin(tilt) * 0.29,
      );
      spot.userData[NO_OUTLINE] = true;
      group.add(spot);
    }
    return { group, height: 0.64 };
  }

  if (kind === "flower") {
    const stem = toon(palette, { css: "--bonsai-leaf", tweak: shift(0, 0, 0.08) });
    const stalk = new Mesh(new CapsuleGeometry(0.03, 0.44, 4, 8), stem);
    stalk.position.y = 0.25;
    group.add(stalk);
    const head = new Group();
    head.position.y = 0.58;
    head.rotation.set(-0.5, seed, 0);
    const petals = Array.from({ length: 5 }, (_, i) => {
      const a = (i / 5) * Math.PI * 2;
      return ball(0.085, 0.7)
        .scale(1, 1, 0.55)
        .translate(Math.cos(a) * 0.105, Math.sin(a) * 0.105, 0);
    });
    head.add(merged(petals, main));
    const eye = new Mesh(ball(0.065, 0.7), toon(palette, { css: "--bonsai-mustard" }));
    eye.position.z = 0.04;
    eye.userData[NO_OUTLINE] = true;
    head.add(eye);
    group.add(head);
    for (const side of [-1, 1]) {
      const leaf = new Mesh(ball(0.1, 0.7), stem);
      leaf.scale.set(1, 0.34, 0.55);
      leaf.position.set(side * 0.1, 0.17 + side * 0.04, 0);
      leaf.rotation.z = side * 0.6;
      group.add(leaf);
    }
    return { group, height: 0.78 };
  }

  // "plant": a plump sprout with leaves spiralling up the stem.
  const stalk = new Mesh(new CapsuleGeometry(0.06, 0.56, 6, 12), main);
  stalk.position.y = 0.34;
  group.add(stalk);
  for (let i = 0; i < 5; i++) {
    const holder = new Group();
    holder.position.y = 0.16 + i * 0.12;
    holder.rotation.y = i * 2.4 + seed;
    const leaf = new Mesh(ball(0.16 - i * 0.012, 0.8), main);
    leaf.scale.set(1, 0.36, 0.6);
    leaf.position.x = 0.16;
    leaf.rotation.z = 0.6;
    holder.add(leaf);
    group.add(holder);
  }
  const bud = new Mesh(ball(0.1, 0.8), main);
  bud.position.y = 0.72;
  group.add(bud);
  return { group, height: 0.84 };
}
