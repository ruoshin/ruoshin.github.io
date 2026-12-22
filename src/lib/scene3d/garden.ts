import { gsap } from "gsap";
import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshToonMaterial,
  type Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  Points,
  PointsMaterial,
  Quaternion,
  Raycaster,
  RingGeometry,
  Scene,
  ShadowMaterial,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { BAG, type Bag, type BagLabel, buildBag, GRANULE_PAINTS } from "@/lib/scene3d/bag";
import { Palette } from "@/lib/scene3d/colors";
import {
  buildPlant,
  buildPot,
  buildTree,
  NO_OUTLINE,
  PLANT_MAX_RADIUS,
  type PlantKind,
  SOIL_SCATTER_RADIUS,
  seeded,
  soilHeight,
  TREE_TOP,
  toonRamp,
} from "@/lib/scene3d/models";
import {
  readEmittedCount,
  SKILLS_CUT_KEY,
  SKILLS_EMITTED_COUNT_KEY,
  SKILLS_EMPTIED_KEY,
  storeCut,
} from "@/lib/skills-storage";

export type GardenConfig = {
  tree: { id: string; role: string; company: string; color: string };
  /** Experience plants first, then decorations — also the order they sprout. */
  plants: Array<{
    id?: string;
    role?: string;
    company?: string;
    kind: PlantKind;
    angle: number;
    radius: number;
    scale: number;
    color: string;
  }>;
  bag: BagLabel;
};

type BagState = "sealed" | "cutting" | "opened" | "holding" | "tilting" | "auto" | "empty";

type Item = {
  id: string | null;
  holder: Group;
  baseScale: number;
  height: number;
  grow: number;
  growVel: number;
  growTarget: number;
  hover: number;
  hoverTarget: number;
  phase: number;
  role?: string;
  company?: string;
  proxy?: HTMLButtonElement;
  marker?: Mesh;
};

type Gesture =
  | { kind: "rotate"; pointerId: number; lastX: number; moved: number; item: Item | null }
  | { kind: "cut"; pointerId: number; startX: number; moved: number; span: number }
  | {
      kind: "bag";
      pointerId: number;
      startX: number;
      startY: number;
      dragging: boolean;
      canDrag: boolean;
      offsetX: number;
      offsetY: number;
    };

const FOV = 28;
const CAMERA_ELEVATION = 0.3;
const AUTO_SPIN = (Math.PI * 2) / 60;
const ROTATE_PER_PX = 0.008;
const CLICK_SLOP_PX = 5;
/** Depth of the vertical plane the bag is dragged on — in front of the tree. */
const POUR_Z = 1.25;
const POUR_TILT = 2.0;
const POUR_THRESHOLD = 1.25;
const CHIP_INTERVAL = 0.095;
const GRANULES_PER_SEC = 46;
const GRAVITY = 9.8;
const KEY_INTENSITY = 2.7;
const FLYING = 140;
const LANDED = 260;
const LANDED_WHEN_FULL = 170;
const SPARKS = 56;
const POLLEN = 44;

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

function softDot(): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.5, "rgba(255,255,255,0.95)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  return new CanvasTexture(canvas);
}

/** Skill chips + counter in the DOM. Works without WebGL, so the fallback
 *  path can still reveal everything. */
function createSkills() {
  const chips = Array.from(document.querySelectorAll<HTMLElement>("[data-skill-chip]"));
  const counter = document.querySelector<HTMLElement>("[data-skills-count]");
  const panel = document.querySelector<HTMLElement>("[data-skills-panel]");
  const total = chips.length;
  let emitted = 0;
  let activeRow: HTMLElement | null = null;
  let activeTimer = 0;

  function sync() {
    if (counter) counter.textContent = String(emitted);
    panel?.style.setProperty("--progress", String(total ? emitted / total : 0));
    if (panel) panel.dataset.progress = emitted === 0 ? "none" : emitted >= total ? "all" : "some";
  }
  function store() {
    try {
      if (emitted > 0) localStorage.setItem(SKILLS_EMITTED_COUNT_KEY, String(emitted));
      else localStorage.removeItem(SKILLS_EMITTED_COUNT_KEY);
      if (emitted >= total) localStorage.setItem(SKILLS_EMPTIED_KEY, "1");
      else localStorage.removeItem(SKILLS_EMPTIED_KEY);
    } catch {
      // private mode etc.
    }
  }

  return {
    total,
    get emitted() {
      return emitted;
    },
    get done() {
      return emitted >= total;
    },
    /** Mark the first `n` chips as shown, without animation. */
    restore(n: number) {
      emitted = clamp(n, 0, total);
      chips.forEach((chip, i) => {
        chip.dataset.state = i < emitted ? "settled" : "hidden";
      });
      sync();
    },
    /** Reveal the next chip, flying in from a viewport point. */
    next(origin: { x: number; y: number } | null) {
      const chip = chips[emitted];
      if (!chip) return;
      emitted++;
      chip.dataset.state = "settled";
      const row = chip.closest<HTMLElement>(".skills-row");
      if (row && row !== activeRow) {
        if (activeRow) delete activeRow.dataset.active;
        activeRow = row;
        row.dataset.active = "1";
      }
      window.clearTimeout(activeTimer);
      activeTimer = window.setTimeout(() => {
        if (activeRow) delete activeRow.dataset.active;
        activeRow = null;
      }, 500);
      if (origin) {
        const r = chip.getBoundingClientRect();
        const dx = origin.x - (r.left + r.width / 2);
        const dy = origin.y - (r.top + r.height / 2);
        chip.animate(
          [
            { transform: `translate(${dx}px, ${dy}px) scale(0.2)`, opacity: 0 },
            { opacity: 1, offset: 0.25 },
            { transform: "translate(0, 0) scale(1)", opacity: 1 },
          ],
          { duration: 680, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        );
      }
      sync();
      store();
    },
    showAll(animate: boolean) {
      let delay = 0;
      for (const chip of chips) {
        if (chip.dataset.state === "settled") continue;
        chip.dataset.state = "settled";
        if (animate) {
          chip.animate(
            [
              { transform: "translateY(10px) scale(0.6)", opacity: 0 },
              { transform: "none", opacity: 1 },
            ],
            { duration: 420, delay, easing: "cubic-bezier(0.34, 1.4, 0.5, 1)", fill: "backwards" },
          );
          delay += 22;
        }
      }
      emitted = total;
      sync();
      store();
    },
    reset() {
      emitted = 0;
      for (const chip of chips) chip.dataset.state = "hidden";
      sync();
      store();
    },
    dispose() {
      window.clearTimeout(activeTimer);
    },
  };
}

function openExperience(id: string) {
  document.dispatchEvent(new CustomEvent("experience:open", { detail: { id } }));
}

/** Mount the WebGL garden into `host`. Returns a teardown function. */
export function mountGarden(host: HTMLElement): () => void {
  const viewEl = host.querySelector<HTMLElement>("[data-scene-view]");
  const canvasEl = host.querySelector<HTMLCanvasElement>("[data-scene-canvas]");
  const configEl = host.querySelector<HTMLElement>("[data-scene-config]");
  if (!viewEl || !canvasEl || !configEl) return () => {};
  // Re-bound as non-null so the closures below keep the narrowing.
  const view: HTMLElement = viewEl;
  const canvas: HTMLCanvasElement = canvasEl;
  const config = JSON.parse(configEl.textContent ?? "{}") as GardenConfig;

  const root = document.documentElement;
  const abort = new AbortController();
  const { signal } = abort;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const skills = createSkills();

  const proxies = Array.from(host.querySelectorAll<HTMLButtonElement>("[data-scene-proxy]"));
  const bagProxy = host.querySelector<HTMLButtonElement>("[data-bag-proxy]");
  const resetBtn = host.querySelector<HTMLButtonElement>("[data-bag-reset]");
  const hintEl = host.querySelector<HTMLElement>("[data-bag-hint]");
  const tooltip = host.querySelector<HTMLElement>("[data-scene-tooltip]");
  const siteHeader = document.querySelector<HTMLElement>("[data-site-header]");
  const tooltipRole = tooltip?.querySelector<HTMLElement>("[data-tooltip-role]");
  const tooltipCompany = tooltip?.querySelector<HTMLElement>("[data-tooltip-company]");

  let alreadyCut = false;
  let alreadyEmptied = false;
  try {
    alreadyCut = localStorage.getItem(SKILLS_CUT_KEY) === "1";
    alreadyEmptied = localStorage.getItem(SKILLS_EMPTIED_KEY) === "1";
  } catch {
    // ignore
  }
  skills.restore(alreadyEmptied ? skills.total : alreadyCut ? readEmittedCount() : 0);

  for (const proxy of proxies) {
    proxy.addEventListener(
      "click",
      () => {
        const id = proxy.dataset.experienceId;
        if (id) openExperience(id);
      },
      { signal },
    );
  }

  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  } catch {
    // No WebGL: show every skill and expose the experience buttons as a list.
    host.dataset.fallback = "";
    skills.showAll(false);
    root.setAttribute("data-skills-poured", "");
    return () => {
      abort.abort();
      skills.dispose();
    };
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const scene = new Scene();
  const camera = new PerspectiveCamera(FOV, 1, 0.5, 80);
  const target = new Vector3(0.6, 1.6, 0);
  let cameraDistance = 14;

  const palette = new Palette();
  const disposables: Array<{ dispose(): void }> = [];
  const tweens: Array<gsap.core.Animation> = [];
  const track = <T extends gsap.core.Animation>(t: T): T => {
    tweens.push(t);
    return t;
  };

  // ---------- Lights ----------
  const hemi = new HemisphereLight(0xfff6e6, 0xc9a987, 2.3);
  const key = new DirectionalLight(0xfff0da, KEY_INTENSITY);
  key.position.set(-3.5, 7, 5);
  key.castShadow = true;
  // The ground shadow is blurred anyway; 1024 is a quarter of the fill.
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -5;
  key.shadow.camera.right = 5;
  key.shadow.camera.top = 5;
  key.shadow.camera.bottom = -5;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 22;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.03;
  key.shadow.radius = 5;
  const rim = new DirectionalLight(0xffd2a8, 0.7);
  rim.position.set(5, 3, -5);
  scene.add(hemi, key, rim);

  // ---------- Ground ----------
  const shadowMat = new ShadowMaterial({ opacity: 0.2 });
  const groundGeo = new PlaneGeometry(40, 40);
  const ground = new Mesh(groundGeo, shadowMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  disposables.push(shadowMat, groundGeo);

  const dot = softDot();
  disposables.push(dot);
  const contactMat = new MeshBasicMaterial({
    map: dot,
    color: 0x000000,
    transparent: true,
    opacity: 0.3,
    depthWrite: false,
  });
  const contactGeo = new CircleGeometry(2.5, 40);
  const contact = new Mesh(contactGeo, contactMat);
  contact.rotation.x = -Math.PI / 2;
  contact.position.y = 0.006;
  scene.add(contact);
  disposables.push(contactMat, contactGeo);

  // Raked-sand ripples around the pot give the floor a readable plane.
  const rippleMat = new MeshBasicMaterial({ transparent: true, opacity: 0.1, depthWrite: false });
  palette.bind(rippleMat.color, { css: "--color-fg" });
  disposables.push(rippleMat);
  for (const r of [2.3, 3.0, 3.8, 4.7]) {
    const geo = new RingGeometry(r, r + 0.014, 120);
    const ring = new Mesh(geo, rippleMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.004;
    scene.add(ring);
    disposables.push(geo);
  }

  // ---------- Turntable: pot, tree, plants ----------
  const turntable = new Group();
  scene.add(turntable);
  turntable.add(buildPot(palette));

  const items: Item[] = [];
  const hitMat = new MeshBasicMaterial({ visible: false });
  disposables.push(hitMat);
  const hitTargets: Mesh[] = [];
  const markerGeo = new ConeGeometry(0.085, 0.15, 18);
  markerGeo.rotateX(Math.PI);
  const markerMat = new MeshBasicMaterial();
  palette.bind(markerMat.color, { css: "--marker" });
  disposables.push(markerGeo, markerMat);

  function addHit(item: Item, parent: Object3D, radius: number, y0: number, y1: number) {
    const geo = new CylinderGeometry(radius, radius, y1 - y0, 8);
    const mesh = new Mesh(geo, hitMat);
    mesh.position.y = (y0 + y1) / 2;
    mesh.userData.item = item;
    parent.add(mesh);
    hitTargets.push(mesh);
    disposables.push(geo);
  }
  function addMarker(item: Item, y: number, size = 1) {
    const marker = new Mesh(markerGeo, markerMat);
    marker.position.y = y;
    marker.scale.setScalar(size);
    marker.userData.baseY = y;
    item.holder.add(marker);
    item.marker = marker;
  }
  const proxyFor = (id: string) => proxies.find((p) => p.dataset.experienceId === id);

  const treeHolder = buildTree(palette, { css: config.tree.color });
  turntable.add(treeHolder);
  const treeItem: Item = {
    id: config.tree.id,
    holder: treeHolder,
    baseScale: 1,
    height: TREE_TOP,
    grow: 1,
    growVel: 0,
    growTarget: 1,
    hover: 0,
    hoverTarget: 0,
    phase: 0,
    role: config.tree.role,
    company: config.tree.company,
    proxy: proxyFor(config.tree.id),
  };
  addHit(treeItem, treeHolder, 0.32, soilHeight(0), 2.1);
  addHit(treeItem, treeHolder, 1.25, 2.0, TREE_TOP + 0.05);
  addMarker(treeItem, TREE_TOP + 0.26, 1.3);
  items.push(treeItem);

  const orbiters: Item[] = [];
  config.plants.forEach((p, i) => {
    const { group, height } = buildPlant(palette, p.kind, { css: p.color }, i + 1);
    const angle = (p.angle * Math.PI) / 180;
    const r = (p.radius / 125) * PLANT_MAX_RADIUS;
    group.position.set(Math.sin(angle) * r, soilHeight(r) - 0.02, Math.cos(angle) * r);
    group.rotation.y = angle + i;
    group.scale.setScalar(0.0001);
    turntable.add(group);
    const item: Item = {
      id: p.id ?? null,
      holder: group,
      baseScale: p.scale * (p.id ? 1.55 : 1.05),
      height,
      grow: 0,
      growVel: 0,
      growTarget: 0,
      hover: 0,
      hoverTarget: 0,
      phase: i * 1.7,
      role: p.role,
      company: p.company,
      proxy: p.id ? proxyFor(p.id) : undefined,
    };
    if (p.id) {
      addHit(item, group, 0.36, 0, height + 0.1);
      addMarker(item, height + 0.2);
    }
    items.push(item);
    orbiters.push(item);
  });

  // ---------- Ink outlines ----------
  // Inverted hull: each mesh gets an inside-out copy pushed out along its
  // normals and painted ink, so the 3D shapes carry the same thick outline
  // as the HTML panels. Works because every model is smooth-shaded.
  const inkMat = new MeshBasicMaterial({ side: BackSide });
  palette.bind(inkMat.color, { css: "--ink-3d" });
  inkMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      "#include <begin_vertex>",
      "#include <begin_vertex>\n\ttransformed += normalize( normal ) * 0.024;",
    );
  };
  disposables.push(inkMat);
  const outlined: Mesh[] = [];
  turntable.traverse((obj) => {
    if (obj instanceof Mesh && obj.material !== hitMat && obj.material !== markerMat) {
      if (!obj.userData[NO_OUTLINE]) outlined.push(obj);
    }
  });
  for (const mesh of outlined) {
    const hull = new Mesh(mesh.geometry, inkMat);
    hull.userData.hull = true;
    mesh.add(hull);
  }

  // ---------- Fertiliser bag ----------
  const bag: Bag = buildBag(config.bag, palette, renderer.capabilities.getMaxAnisotropy());
  scene.add(bag.root);
  bag.hit.userData.bag = true;
  hitTargets.push(bag.hit);
  disposables.push(bag);
  // The label is drawn on a canvas, so its fonts must be requested by hand:
  // the Chinese face is split into subsets that only load for text in use.
  const labelText = Object.values(config.bag).join("");
  Promise.all([
    document.fonts?.ready,
    document.fonts?.load('700 40px "Fredoka"', labelText),
    document.fonts?.load('700 40px "Chiron GoRound TC"', labelText),
  ])
    .catch(() => {})
    .then(() => {
      if (!signal.aborted) bag.paintLabel();
    });

  // Where the bag stands when idle; fit() picks the pose for the layout.
  const bagRest = { x: 0, z: 0, rotY: 0 };
  const restBag = () => {
    bag.root.position.set(bagRest.x, 0, bagRest.z);
    bag.root.rotation.y = bagRest.rotY;
  };
  const stripMats = bag.stripMaterials;
  const stripHome = bag.strip.position.clone();
  const cut = { p: 0 };
  const open = { v: 0 };
  let bagState: BagState = "sealed";
  let autoPouring = false;
  let pourSide = 1;
  const dragTarget = new Vector3();

  function setBagState(next: BagState) {
    bagState = next;
    host.dataset.bagState = next;
    if (bagProxy) {
      const label = next === "sealed" ? bagProxy.dataset.labelCut : bagProxy.dataset.labelPour;
      if (label) bagProxy.setAttribute("aria-label", label);
      bagProxy.disabled = next === "empty";
    }
  }

  // ---------- Granules ----------
  const granuleGeo = new SphereGeometry(0.04, 10, 8);
  const granuleMat = new MeshToonMaterial({ gradientMap: toonRamp() });
  disposables.push(granuleGeo, granuleMat);
  const flying = new InstancedMesh(granuleGeo, granuleMat, FLYING);
  const landed = new InstancedMesh(granuleGeo, granuleMat, LANDED);
  flying.frustumCulled = false;
  landed.frustumCulled = false;
  flying.castShadow = true;
  const hidden = new Matrix4().makeScale(0, 0, 0);
  const granuleColors = GRANULE_PAINTS.map((css) => palette.bind(new Color(), { css }));
  for (let i = 0; i < FLYING; i++) {
    flying.setMatrixAt(i, hidden);
    flying.setColorAt(i, granuleColors[i % granuleColors.length]);
  }
  // Landed granules get their matrix when placed (count starts at 0).
  for (let i = 0; i < LANDED; i++) {
    landed.setColorAt(i, granuleColors[i % granuleColors.length]);
  }
  landed.count = 0;
  scene.add(flying);
  turntable.add(landed);
  disposables.push(flying, landed);

  const fly = {
    active: new Uint8Array(FLYING),
    t: new Float32Array(FLYING),
    life: new Float32Array(FLYING),
    from: new Float32Array(FLYING * 3),
    vel: new Float32Array(FLYING * 3),
    local: new Float32Array(FLYING * 3),
    cursor: 0,
  };
  let landedCursor = 0;
  const m4 = new Matrix4();
  const q = new Quaternion();
  const vA = new Vector3();
  const vB = new Vector3();
  const vScale = new Vector3();

  function placeLanded(x: number, y: number, z: number, scale: number) {
    const i = landedCursor % LANDED;
    landedCursor++;
    m4.compose(vA.set(x, y, z), q.identity(), vScale.setScalar(scale));
    landed.setMatrixAt(i, m4);
    landed.count = Math.min(LANDED, landedCursor);
    landed.instanceMatrix.needsUpdate = true;
  }

  function scatterLanded(count: number) {
    landedCursor = 0;
    landed.count = 0;
    const rand = seeded(91);
    for (let i = 0; i < count; i++) {
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(rand()) * SOIL_SCATTER_RADIUS;
      placeLanded(Math.sin(a) * r, soilHeight(r) + 0.02, Math.cos(a) * r, 0.7 + rand() * 0.6);
    }
    landed.instanceMatrix.needsUpdate = true;
  }

  function spawnGranule() {
    let i = -1;
    for (let n = 0; n < FLYING; n++) {
      const c = (fly.cursor + n) % FLYING;
      if (!fly.active[c]) {
        i = c;
        break;
      }
    }
    if (i < 0) return;
    fly.cursor = i + 1;
    bag.mouth.getWorldPosition(vA);
    vA.x += (Math.random() - 0.5) * 0.3;
    vA.z += (Math.random() - 0.5) * 0.1;
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * SOIL_SCATTER_RADIUS;
    const ly = soilHeight(r) + 0.02;
    vB.set(Math.sin(a) * r, ly, Math.cos(a) * r);
    fly.local.set([vB.x, vB.y, vB.z], i * 3);
    turntable.localToWorld(vB);
    const life = 0.4 + Math.random() * 0.22;
    fly.from.set([vA.x, vA.y, vA.z], i * 3);
    fly.vel.set(
      [(vB.x - vA.x) / life, (vB.y - vA.y) / life + 0.5 * GRAVITY * life, (vB.z - vA.z) / life],
      i * 3,
    );
    fly.t[i] = 0;
    fly.life[i] = life;
    fly.active[i] = 1;
  }

  function updateGranules(dt: number) {
    let any = false;
    for (let i = 0; i < FLYING; i++) {
      if (!fly.active[i]) continue;
      any = true;
      const t = fly.t[i] + dt;
      fly.t[i] = t;
      const o = i * 3;
      if (t >= fly.life[i]) {
        fly.active[i] = 0;
        flying.setMatrixAt(i, hidden);
        placeLanded(fly.local[o], fly.local[o + 1], fly.local[o + 2], 0.7 + (i % 5) * 0.14);
        continue;
      }
      vA.set(
        fly.from[o] + fly.vel[o] * t,
        fly.from[o + 1] + fly.vel[o + 1] * t - 0.5 * GRAVITY * t * t,
        fly.from[o + 2] + fly.vel[o + 2] * t,
      );
      m4.compose(vA, q.identity(), vScale.setScalar(1));
      flying.setMatrixAt(i, m4);
    }
    if (any) flying.instanceMatrix.needsUpdate = true;
  }

  function clearGranules() {
    fly.active.fill(0);
    for (let i = 0; i < FLYING; i++) flying.setMatrixAt(i, hidden);
    flying.instanceMatrix.needsUpdate = true;
    landedCursor = 0;
    landed.count = 0;
  }

  // ---------- Pollen + bloom sparks ----------
  const pollenGeo = new BufferGeometry();
  const pollenPos = new Float32Array(POLLEN * 3);
  const pollenSeed = new Float32Array(POLLEN);
  const prand = seeded(5);
  for (let i = 0; i < POLLEN; i++) {
    pollenPos.set([prand() * 8 - 3.6, 0.3 + prand() * 4, prand() * 4.4 - 2.2], i * 3);
    pollenSeed[i] = prand() * 10;
  }
  pollenGeo.setAttribute("position", new BufferAttribute(pollenPos, 3));
  const pollenMat = new PointsMaterial({
    map: dot,
    size: 0.17,
    transparent: true,
    depthWrite: false,
  });
  palette.bind(pollenMat.color, { css: "--bonsai-mustard" });
  const pollen = new Points(pollenGeo, pollenMat);
  pollen.frustumCulled = false;
  scene.add(pollen);
  disposables.push(pollenGeo, pollenMat);

  const sparkGeo = new BufferGeometry();
  const sparkPos = new Float32Array(SPARKS * 3).fill(-100);
  const sparkVel = new Float32Array(SPARKS * 3);
  sparkGeo.setAttribute("position", new BufferAttribute(sparkPos, 3));
  const sparkMat = new PointsMaterial({
    map: dot,
    size: 0.16,
    transparent: true,
    depthWrite: false,
    opacity: 0,
  });
  palette.bind(sparkMat.color, { css: "--bonsai-mustard" });
  const sparks = new Points(sparkGeo, sparkMat);
  sparks.frustumCulled = false;
  scene.add(sparks);
  disposables.push(sparkGeo, sparkMat);
  let sparkLife = 0;

  function bloom() {
    root.setAttribute("data-skills-poured", "");
    if (reduceMotion) return;
    for (const item of orbiters) item.growVel += 4;
    treeItem.growVel += 1.2;
    for (let i = 0; i < SPARKS; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 1.2;
      sparkPos.set([Math.sin(a) * r, 0.9, Math.cos(a) * r], i * 3);
      sparkVel.set(
        [Math.sin(a) * (0.5 + Math.random() * 1.6), 2.2 + Math.random() * 3.2, Math.cos(a) * 1.4],
        i * 3,
      );
    }
    sparkLife = 1.8;
  }

  scene.traverse((obj) => {
    if (
      obj instanceof Mesh &&
      obj.material !== hitMat &&
      obj !== ground &&
      obj !== contact &&
      !obj.userData.hull
    ) {
      if (obj.geometry instanceof RingGeometry) return;
      // Flat receivers (the soil) would only shadow themselves.
      obj.castShadow = !obj.userData[NO_OUTLINE];
      obj.receiveShadow = true;
    }
  });
  bag.hit.castShadow = false;
  // Hundreds of pinhead shadows cost a shadow-pass draw and read as noise.
  landed.castShadow = false;

  // ---------- Layout ----------
  let viewW = 1;
  let viewH = 1;
  let compact = false;
  function isBagResting() {
    return bagState === "sealed" || bagState === "opened" || bagState === "empty";
  }
  function fit() {
    const vr = view.getBoundingClientRect();
    const sr = host.getBoundingClientRect();
    viewW = Math.max(1, vr.width);
    viewH = Math.max(1, vr.height);
    renderer.setSize(viewW, viewH, false);
    const safeW = Math.max(1, sr.width);
    const safeH = Math.max(1, sr.height);
    compact = safeW / safeH < 1.05 || safeW < 560;
    // World-space box the camera must keep inside the safe area.
    const frame = compact
      ? { w: 4.6, h: 5.4, cx: 0.32, cy: 1.25 }
      : { w: 5.9, h: 5.5, cx: 0.62, cy: 1.2 };
    const pxPerUnit = Math.min(safeW / frame.w, safeH / frame.h);
    cameraDistance = viewH / (2 * Math.tan((FOV * Math.PI) / 360) * pxPerUnit);
    target.set(frame.cx, frame.cy, 0);
    camera.aspect = viewW / viewH;
    const ox = sr.left - vr.left + safeW / 2 - viewW / 2;
    const oy = sr.top - vr.top + safeH / 2 - viewH / 2;
    camera.setViewOffset(viewW, viewH, -ox, -oy, viewW, viewH);
    camera.updateProjectionMatrix();
    Object.assign(
      bagRest,
      compact ? { x: 1.5, z: 1.85, rotY: 0.18 } : { x: 2.6, z: 0.75, rotY: -0.3 },
    );
    if (isBagResting() && !gsap.isTweening(bag.root.position)) restBag();
  }
  const resizeObserver = new ResizeObserver(fit);
  resizeObserver.observe(view);
  resizeObserver.observe(host);
  fit();

  // ---------- Garden progress ----------
  function syncGrowth(instant = false) {
    const shown = skills.done
      ? orbiters.length
      : Math.floor((skills.emitted / Math.max(1, skills.total)) * orbiters.length);
    orbiters.forEach((item, i) => {
      item.growTarget = i < shown ? 1 : 0;
      if (instant || reduceMotion) {
        item.grow = item.growTarget;
        item.growVel = 0;
      }
      if (item.proxy) item.proxy.disabled = item.growTarget === 0;
    });
  }

  function soilOrigin() {
    vA.set(0, 1, 0).project(camera);
    const r = canvas.getBoundingClientRect();
    return { x: r.left + (vA.x * 0.5 + 0.5) * r.width, y: r.top + (-vA.y * 0.5 + 0.5) * r.height };
  }

  function emitChip() {
    if (skills.done) return;
    skills.next(reduceMotion ? null : soilOrigin());
    syncGrowth();
    if (skills.done) bloom();
  }

  function killBagTweens() {
    gsap.killTweensOf([
      bag.root.position,
      bag.root.rotation,
      bag.tilt.rotation,
      bag.strip.position,
      bag.strip.rotation,
      cut,
      open,
      ...stripMats,
    ]);
  }

  function showOpened() {
    cut.p = 1;
    open.v = 1;
    bag.setCut(1);
    bag.setOpen(1);
    bag.strip.visible = false;
  }

  function returnToRest(then: BagState) {
    autoPouring = false;
    bag.setEmpty(then === "empty");
    if (reduceMotion) {
      restBag();
      bag.tilt.rotation.z = 0;
      setBagState(then);
      return;
    }
    setBagState("auto");
    track(
      gsap
        .timeline({ onComplete: () => setBagState(then) })
        .to(bag.tilt.rotation, { z: 0, duration: 0.35, ease: "power2.out" })
        .to(
          bag.root.position,
          { x: bagRest.x, y: 0, z: bagRest.z, duration: 0.6, ease: "bounce.out" },
          0.1,
        )
        .to(bag.root.rotation, { y: bagRest.rotY, duration: 0.5 }, 0.1),
    );
  }

  function completeCut() {
    if (bagState !== "sealed") return;
    setBagState("cutting");
    storeCut(true);
    if (reduceMotion) {
      showOpened();
      setBagState("opened");
      return;
    }
    track(
      gsap
        .timeline({
          onComplete: () => {
            showOpened();
            setBagState("opened");
          },
        })
        .to(cut, {
          p: 1,
          duration: 0.05 + 0.22 * (1 - cut.p),
          ease: "none",
          onUpdate: () => bag.setCut(cut.p),
        })
        .to(bag.strip.position, { x: "+=0.7", y: "+=1.1", duration: 0.75, ease: "power2.out" })
        .to(bag.strip.rotation, { z: -2.6, x: 1.4, duration: 0.75, ease: "power1.out" }, "<")
        .to(stripMats, { opacity: 0, duration: 0.3 }, "-=0.3")
        .to(
          open,
          { v: 1, duration: 0.5, ease: "back.out(2.2)", onUpdate: () => bag.setOpen(open.v) },
          "-=0.6",
        ),
    );
  }

  function autoPour() {
    if (bagState !== "opened") return;
    if (reduceMotion) {
      pourEverything(false);
      return;
    }
    killBagTweens();
    setBagState("auto");
    pourSide = 1;
    track(
      gsap
        .timeline({
          onComplete: () => {
            autoPouring = true;
          },
        })
        .to(bag.root.position, { x: 1.5, y: 1.0, z: POUR_Z, duration: 0.6, ease: "power2.inOut" })
        .to(bag.root.rotation, { y: 0, duration: 0.6 }, 0)
        .to(bag.tilt.rotation, { z: POUR_TILT, duration: 0.4, ease: "power2.in" }),
    );
  }

  /** Skip the interaction: everything poured, everything grown. */
  function pourEverything(animateChips: boolean) {
    killBagTweens();
    storeCut(true);
    showOpened();
    skills.showAll(animateChips);
    scatterLanded(LANDED_WHEN_FULL);
    syncGrowth();
    returnToRest("empty");
    bloom();
  }

  function resetGarden() {
    killBagTweens();
    autoPouring = false;
    gesture = null;
    skills.reset();
    clearGranules();
    syncGrowth();
    storeCut(false);
    root.removeAttribute("data-skills-poured");
    cut.p = 0;
    open.v = 0;
    bag.strip.visible = true;
    bag.strip.position.copy(stripHome);
    bag.strip.rotation.set(0, 0, 0);
    for (const m of stripMats) m.opacity = 1;
    bag.setOpen(0);
    bag.setCut(0);
    bag.setEmpty(false);
    bag.tilt.rotation.z = 0;
    restBag();
    setBagState("sealed");
    if (!reduceMotion) {
      track(gsap.from(bag.root.position, { y: 1.6, duration: 0.7, ease: "bounce.out" }));
    }
  }

  // Restore persisted progress.
  if (skills.done) {
    showOpened();
    bag.setEmpty(true);
    setBagState("empty");
    scatterLanded(LANDED_WHEN_FULL);
  } else if (alreadyCut) {
    showOpened();
    setBagState("opened");
    scatterLanded(Math.round((skills.emitted / Math.max(1, skills.total)) * LANDED_WHEN_FULL));
  } else {
    setBagState("sealed");
  }
  syncGrowth(true);

  bagProxy?.addEventListener(
    "click",
    () => {
      if (bagState === "sealed") completeCut();
      else if (bagState === "opened") autoPour();
    },
    { signal },
  );
  resetBtn?.addEventListener("click", resetGarden, { signal });

  // ---------- Pointer ----------
  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const dragPlane = new Plane(new Vector3(0, 0, 1), -POUR_Z);
  let gesture: Gesture | null = null;
  let hovered: Item | null = null;
  let focused: Item | null = null;
  let bagHovered = false;
  let spin = 0;
  let spinVel = 0;
  const spinning = !reduceMotion;
  const parallax = { x: 0, y: 0, tx: 0, ty: 0 };

  function setRay(e: PointerEvent) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
  }
  function pick(e: PointerEvent): { item: Item | null; bag: boolean } {
    setRay(e);
    const hit = raycaster.intersectObjects(hitTargets, false)[0];
    if (!hit) return { item: null, bag: false };
    if (hit.object.userData.bag) return { item: null, bag: true };
    const item = hit.object.userData.item as Item;
    return { item: item.growTarget > 0 ? item : null, bag: false };
  }
  function planePoint(e: PointerEvent): Vector3 | null {
    setRay(e);
    return raycaster.ray.intersectPlane(dragPlane, vB);
  }
  function updateCursor() {
    let cursor = "grab";
    if (gesture?.kind === "rotate" && gesture.moved > CLICK_SLOP_PX) cursor = "grabbing";
    else if (gesture?.kind === "bag" && gesture.dragging) cursor = "grabbing";
    else if (gesture?.kind === "cut") cursor = "ew-resize";
    else if (hovered) cursor = "pointer";
    else if (bagHovered) {
      cursor = bagState === "sealed" ? "ew-resize" : bagState === "opened" ? "grab" : "default";
    }
    canvas.style.cursor = cursor;
  }

  canvas.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button !== 0 || gesture) return;
      const hit = pick(e);
      if (hit.bag && bagState === "sealed") {
        // Width of the bag on screen — the cut must travel most of it.
        const span = (BAG.W * viewH) / (2 * Math.tan((FOV * Math.PI) / 360) * cameraDistance);
        gesture = {
          kind: "cut",
          pointerId: e.pointerId,
          startX: e.clientX,
          moved: 0,
          span: Math.max(48, span * 0.75),
        };
      } else if (hit.bag && bagState === "opened") {
        const p = planePoint(e);
        gesture = {
          kind: "bag",
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          dragging: false,
          // Touch scrolls the page vertically, so there it's tap-to-pour.
          canDrag: e.pointerType !== "touch" && p !== null,
          offsetX: p ? bag.root.position.x - p.x : 0,
          offsetY: p ? bag.root.position.y - p.y : 0,
        };
      } else {
        gesture = {
          kind: "rotate",
          pointerId: e.pointerId,
          lastX: e.clientX,
          moved: 0,
          item: hit.item,
        };
      }
      canvas.setPointerCapture(e.pointerId);
      updateCursor();
    },
    { signal },
  );

  canvas.addEventListener(
    "pointermove",
    (e) => {
      if (!gesture) {
        if (e.pointerType === "touch") return;
        const hit = pick(e);
        hovered = hit.item;
        bagHovered = hit.bag;
        updateCursor();
        return;
      }
      if (e.pointerId !== gesture.pointerId) return;
      if (gesture.kind === "rotate") {
        const dx = e.clientX - gesture.lastX;
        gesture.lastX = e.clientX;
        gesture.moved += Math.abs(dx);
        if (gesture.moved > CLICK_SLOP_PX) {
          spin += dx * ROTATE_PER_PX;
          spinVel = dx * ROTATE_PER_PX * 60;
          hovered = null;
        }
      } else if (gesture.kind === "cut") {
        const dx = e.clientX - gesture.startX;
        gesture.moved = Math.max(gesture.moved, Math.abs(dx));
        cut.p = clamp(dx / gesture.span, 0, 1);
        bag.setCut(cut.p);
        if (cut.p >= 1) {
          gesture = null;
          completeCut();
        }
      } else {
        const dist = Math.hypot(e.clientX - gesture.startX, e.clientY - gesture.startY);
        if (!gesture.dragging && gesture.canDrag && dist > CLICK_SLOP_PX) {
          gesture.dragging = true;
          killBagTweens();
          setBagState("holding");
        }
        if (gesture.dragging) {
          const p = planePoint(e);
          if (p) dragTarget.set(p.x + gesture.offsetX, p.y + gesture.offsetY, POUR_Z);
        }
      }
      updateCursor();
    },
    { signal },
  );

  function endGesture(e: PointerEvent, cancelled: boolean) {
    if (!gesture || e.pointerId !== gesture.pointerId) return;
    const g = gesture;
    gesture = null;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    if (g.kind === "rotate") {
      if (!cancelled && g.moved <= CLICK_SLOP_PX && g.item?.id) openExperience(g.item.id);
    } else if (g.kind === "cut") {
      if (bagState === "sealed") {
        if (!cancelled && g.moved <= CLICK_SLOP_PX) completeCut();
        else {
          track(gsap.to(cut, { p: 0, duration: 0.25, onUpdate: () => bag.setCut(cut.p) }));
        }
      }
    } else if (g.dragging) {
      returnToRest(skills.done ? "empty" : "opened");
    } else if (!cancelled) {
      autoPour();
    }
    updateCursor();
  }
  canvas.addEventListener("pointerup", (e) => endGesture(e, false), { signal });
  canvas.addEventListener("pointercancel", (e) => endGesture(e, true), { signal });
  canvas.addEventListener(
    "pointerleave",
    () => {
      if (gesture) return;
      hovered = null;
      bagHovered = false;
    },
    { signal },
  );

  window.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerType === "touch") return;
      parallax.tx = (e.clientX / window.innerWidth) * 2 - 1;
      parallax.ty = (e.clientY / window.innerHeight) * 2 - 1;
    },
    { signal, passive: true },
  );

  for (const item of items) {
    if (!item.proxy) continue;
    item.proxy.addEventListener(
      "focus",
      () => {
        if (item.proxy?.matches(":focus-visible")) focused = item;
      },
      { signal },
    );
    item.proxy.addEventListener(
      "blur",
      () => {
        if (focused === item) focused = null;
      },
      { signal },
    );
  }

  // ---------- Frame loop ----------
  const screen = { x: 0, y: 0 };
  function project(obj: Object3D, x: number, y: number, z: number) {
    vA.set(x, y, z);
    obj.localToWorld(vA).project(camera);
    screen.x = (vA.x * 0.5 + 0.5) * viewW;
    screen.y = (-vA.y * 0.5 + 0.5) * viewH;
    return screen;
  }
  // Most overlay anchors stand still between frames; only touch the DOM
  // when one has actually moved.
  const placed = new WeakMap<HTMLElement, string>();
  function place(el: HTMLElement | null | undefined, x: number, y: number) {
    if (!el) return;
    const transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    if (placed.get(el) === transform) return;
    placed.set(el, transform);
    el.style.transform = transform;
  }

  let chipClock = 0;
  let granuleClock = 0;
  let tooltipFor: Item | null = null;

  function updateBag(dt: number) {
    let pouring = autoPouring;
    if (bagState === "holding" || bagState === "tilting") {
      const near = 1 - smooth(1.15, 2.5, Math.abs(dragTarget.x));
      if (Math.abs(dragTarget.x) > 0.35) pourSide = dragTarget.x > 0 ? 1 : -1;
      const ty = clamp(dragTarget.y, near * 1.0, 2.4);
      const tx = clamp(dragTarget.x, -4.2, 4.6);
      const k = 1 - Math.exp(-16 * dt);
      const pos = bag.root.position;
      pos.x += (tx - pos.x) * k;
      pos.y += (ty - pos.y) * k;
      pos.z += (POUR_Z - pos.z) * k;
      bag.root.rotation.y += (0 - bag.root.rotation.y) * k;
      const lifted = smooth(0.25, 0.8, pos.y);
      const tiltTarget = near * near * lifted * POUR_TILT * pourSide;
      bag.tilt.rotation.z += (tiltTarget - bag.tilt.rotation.z) * (1 - Math.exp(-9 * dt));
      pouring = Math.abs(bag.tilt.rotation.z) > POUR_THRESHOLD && !skills.done;
      const next: BagState = pouring ? "tilting" : "holding";
      if (next !== bagState) setBagState(next);
    }
    if (!pouring) {
      chipClock = 0;
      return;
    }
    chipClock += dt;
    granuleClock += dt;
    while (granuleClock > 1 / GRANULES_PER_SEC) {
      granuleClock -= 1 / GRANULES_PER_SEC;
      spawnGranule();
    }
    // Let the first granules reach the soil before skills start appearing.
    while (chipClock > 0.35 + CHIP_INTERVAL) {
      chipClock -= CHIP_INTERVAL;
      emitChip();
    }
    if (skills.done) {
      if (autoPouring) returnToRest("empty");
      else bag.setEmpty(true);
      autoPouring = false;
    }
  }

  function updateItems(dt: number, time: number) {
    const active = focused ?? hovered;
    for (const item of items) {
      item.hoverTarget = item === active ? 1 : 0;
      item.hover += (item.hoverTarget - item.hover) * (1 - Math.exp(-12 * dt));
      if (!reduceMotion) {
        item.growVel += ((item.growTarget - item.grow) * 150 - item.growVel * 13) * dt;
        item.grow += item.growVel * dt;
      }
      const g = Math.max(0.0001, item.grow);
      if (item === treeItem) {
        // The tree only breathes with the bloom kick; hover lifts it a touch.
        item.holder.scale.setScalar(g * (1 + item.hover * 0.03));
      } else {
        item.holder.scale.setScalar(item.baseScale * g * (1 + item.hover * 0.14));
        if (!reduceMotion) {
          item.holder.rotation.z = Math.sin(time * 1.3 + item.phase) * 0.05;
        }
      }
      if (item.marker) {
        item.marker.visible = item.growTarget > 0;
        const baseY = item.marker.userData.baseY as number;
        item.marker.position.y =
          baseY + (reduceMotion ? 0 : Math.sin(time * 2.4 + item.phase) * 0.04);
        item.marker.rotation.y = reduceMotion ? 0.6 : time * 1.6 + item.phase;
      }
    }
  }

  function updateOverlay() {
    for (const item of items) {
      if (!item.proxy) continue;
      const s = project(item.holder, 0, item === treeItem ? 2.3 : item.height * 0.5, 0);
      place(item.proxy, s.x, s.y);
    }
    const active = focused ?? hovered;
    if (tooltip) {
      if (active && active !== tooltipFor) {
        if (tooltipRole) tooltipRole.textContent = active.role ?? "";
        if (tooltipCompany) tooltipCompany.textContent = active.company ?? "";
      }
      tooltipFor = active;
      tooltip.toggleAttribute("data-show", active !== null);
      if (active) {
        const s = project(active.holder, 0, active.height + (active === treeItem ? 0.5 : 0.42), 0);
        // The label sits above its plant, but never under the floating
        // header or off the side of the window: slide it back into view.
        const frame = view.getBoundingClientRect();
        const ceiling = (siteHeader?.getBoundingClientRect().bottom ?? 0) + 8 - frame.top;
        const half = tooltip.offsetWidth / 2 + 8;
        place(
          tooltip,
          clamp(s.x, half - frame.left, window.innerWidth - half - frame.left),
          Math.max(s.y, ceiling + tooltip.offsetHeight),
        );
      }
    }
    const top = project(bag.root, 0, BAG.H + 0.28, 0);
    place(hintEl, top.x, top.y);
    const mid = project(bag.root, 0, BAG.H * 0.5, 0);
    place(bagProxy, mid.x, mid.y);
    const foot = project(bag.root, 0, -0.1, 0.3);
    place(resetBtn, foot.x, foot.y);
  }

  function updateAmbient(dt: number, time: number) {
    if (!reduceMotion) {
      for (let i = 0; i < POLLEN; i++) {
        const o = i * 3;
        pollenPos[o] += Math.sin(time * 0.4 + pollenSeed[i]) * 0.06 * dt;
        pollenPos[o + 1] += (0.07 + (i % 4) * 0.02) * dt;
        if (pollenPos[o + 1] > 4.4) pollenPos[o + 1] = 0.2;
      }
      pollenGeo.attributes.position.needsUpdate = true;
    }
    if (sparkLife > 0) {
      sparkLife -= dt;
      for (let i = 0; i < SPARKS; i++) {
        const o = i * 3;
        sparkVel[o + 1] -= 3.2 * dt;
        sparkPos[o] += sparkVel[o] * dt;
        sparkPos[o + 1] += sparkVel[o + 1] * dt;
        sparkPos[o + 2] += sparkVel[o + 2] * dt;
      }
      sparkGeo.attributes.position.needsUpdate = true;
      sparkMat.opacity = clamp(sparkLife / 0.9, 0, 1);
      key.intensity = KEY_INTENSITY * (1 + 0.35 * clamp(sparkLife / 1.8, 0, 1));
      if (sparkLife <= 0) {
        sparkMat.opacity = 0;
        key.intensity = KEY_INTENSITY;
      }
    }
  }

  let raf = 0;
  let last = 0;
  let visible = true;
  let ready = false;

  function frame(now: number) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
    last = now;
    const time = now / 1000;

    const rotating = gesture?.kind === "rotate" && gesture.moved > CLICK_SLOP_PX;
    if (!rotating) {
      // Coast on the flick, easing back to the idle spin.
      const idle = spinning ? AUTO_SPIN : 0;
      spinVel += (idle - spinVel) * (1 - Math.exp(-2.2 * dt));
      spin += spinVel * dt;
    }
    turntable.rotation.y = spin;

    // The scissors button breathes while the bag waits to be cut.
    bag.pulse(bagState === "sealed" && !reduceMotion ? (time / 3) % 1 : null);

    if (!reduceMotion) {
      parallax.x += (parallax.tx - parallax.x) * (1 - Math.exp(-3 * dt));
      parallax.y += (parallax.ty - parallax.y) * (1 - Math.exp(-3 * dt));
    }
    const yaw = -parallax.x * 0.09;
    const pitch = CAMERA_ELEVATION + parallax.y * 0.05;
    camera.position.set(
      target.x + Math.sin(yaw) * Math.cos(pitch) * cameraDistance,
      target.y + Math.sin(pitch) * cameraDistance,
      target.z + Math.cos(yaw) * Math.cos(pitch) * cameraDistance,
    );
    camera.lookAt(target);
    camera.updateMatrixWorld();

    updateBag(dt);
    updateGranules(dt);
    updateItems(dt, time);
    updateAmbient(dt, time);
    scene.updateMatrixWorld();
    updateOverlay();
    renderer.render(scene, camera);

    if (!ready) {
      ready = true;
      host.dataset.ready = "";
    }
  }

  function setRunning(run: boolean) {
    if (run && !raf) {
      last = 0;
      raf = requestAnimationFrame(frame);
    } else if (!run && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  }
  const visibility = new IntersectionObserver((entries) => {
    visible = entries[0]?.isIntersecting ?? true;
    setRunning(visible && !document.hidden);
  });
  visibility.observe(view);
  document.addEventListener("visibilitychange", () => setRunning(visible && !document.hidden), {
    signal,
  });
  setRunning(true);

  // First-visit entrance: the pot swells in, then the bag drops beside it.
  if (!reduceMotion && !root.hasAttribute("data-skills-poured") && bagState === "sealed") {
    track(
      gsap.from(turntable.scale, { x: 0.3, y: 0.3, z: 0.3, duration: 0.9, ease: "back.out(1.5)" }),
    );
    track(gsap.from(bag.root.position, { y: 4.5, duration: 0.9, delay: 0.45, ease: "bounce.out" }));
  }

  return () => {
    abort.abort();
    setRunning(false);
    for (const t of tweens) t.kill();
    killBagTweens();
    resizeObserver.disconnect();
    visibility.disconnect();
    skills.dispose();
    scene.traverse((obj) => {
      if (obj instanceof Mesh) {
        obj.geometry.dispose();
        for (const m of Array.isArray(obj.material) ? obj.material : [obj.material]) m.dispose();
      }
    });
    for (const d of disposables) d.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  };
}
