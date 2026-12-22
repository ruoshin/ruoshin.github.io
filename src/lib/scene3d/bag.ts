import {
  BackSide,
  BoxGeometry,
  type BufferGeometry,
  CanvasTexture,
  Color,
  Group,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshToonMaterial,
  Object3D,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
} from "three";
import type { Palette } from "@/lib/scene3d/colors";
import { toonRamp } from "@/lib/scene3d/models";

/** Bag dimensions in world units. The seal strip is everything above CUT. */
export const BAG = { W: 0.98, H: 1.4, D: 0.52, CUT: 1.2 } as const;

/** The bag is printed in the site's two hues, read from the same CSS
 *  tokens as everything else (canvas fills accept their oklch() values). */
const BAG_TOKENS = {
  pouch: "--bonsai-band",
  ink: "--ink-3d",
  paper: "--panel",
  band: "--color-bg",
} as const;
let C: Record<keyof typeof BAG_TOKENS, string> = { ...BAG_TOKENS };

/** Granule colours, shared by the heap in the bag and the pour physics. */
export const GRANULE_PAINTS = ["--panel", "--color-bg", "--bonsai-band", "--pop-3"];

export type BagLabel = {
  /** Big wordmark, e.g. "SKILLS". */
  title: string;
  /** Localised product name under the wordmark. */
  sub: string;
  /** Net-contents line, e.g. "NET 42 SKILLS". */
  net: string;
  /** Small caps line above the label panel. */
  kicker: string;
};

export type Bag = {
  /** Positioned in the world; origin at the bag's base centre. */
  root: Group;
  /** Rotates about the bag's centre — tilt this to pour. */
  tilt: Group;
  /** Invisible raycast target covering the whole bag. */
  hit: Mesh;
  /** Marks the mouth; granules spawn at its world position. */
  mouth: Object3D;
  /** The tear-off seal strip, pivoting at its uncut (right) end. */
  strip: Mesh;
  /** Every material on the strip, so it can be faded out as one. */
  stripMaterials: Material[];
  /** 0 = sealed, 1 = scissors all the way across. */
  setCut(progress: number): void;
  /** 0 = pinched shut, 1 = mouth gaping open. */
  setOpen(amount: number): void;
  setEmpty(empty: boolean): void;
  /** Breathing pulse on the scissors button; 0..1 phase, or null to rest. */
  pulse(phase: number | null): void;
  /** Repaint the label (call again once web fonts have loaded). */
  paintLabel(): void;
  dispose(): void;
};

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Turn a plain box into a stand-up pouch: gusseted base, pillow belly,
 *  top pinched flat into a seal (or gaping when `open`). */
function shapePouch(geometry: BufferGeometry, base: Float32Array, open: number) {
  const pos = geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = base[i * 3];
    const y = base[i * 3 + 1];
    const z = base[i * 3 + 2];
    const v = y / BAG.H;
    const u = x / (BAG.W / 2);
    const pinch = smooth(0.36, 0.9, v);
    const belly = v < 0.36 ? mix(0.82, 1.1, smooth(0, 0.36, v)) : 1.1;
    const depth = belly * mix(mix(1, 0.045, pinch), mix(1, 0.6, pinch), open);
    const lens = 0.3 + 0.7 * Math.sqrt(Math.max(0, 1 - u * u * 0.96));
    const width = mix(0.92, 1, smooth(0, 0.3, v)) * mix(1, 1.04 - 0.07 * open, pinch);
    pos.setXYZ(i, x * width, y, z * depth * lens);
  }
  pos.needsUpdate = true;
  geometry.computeVertexNormals();
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Printed pouch: one flat colour with soft side shading. */
function paintPaper(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = C.pouch;
  ctx.fillRect(0, 0, w, h);
  const shade = ctx.createLinearGradient(0, 0, w, 0);
  shade.addColorStop(0, "rgba(0,0,40,0.2)");
  shade.addColorStop(0.2, "rgba(255,255,255,0.10)");
  shade.addColorStop(0.8, "rgba(255,255,255,0)");
  shade.addColorStop(1, "rgba(0,0,40,0.22)");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, h);
}

function paintSprout(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  ctx.fillStyle = C.pouch;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = C.paper;
  ctx.fillStyle = C.paper;
  ctx.lineWidth = r * 0.11;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(cx, cy + r * 0.55);
  ctx.lineTo(cx, cy - r * 0.1);
  ctx.stroke();
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.05);
    ctx.bezierCurveTo(
      cx + side * r * 0.15,
      cy - r * 0.6,
      cx + side * r * 0.6,
      cy - r * 0.6,
      cx + side * r * 0.62,
      cy - r * 0.42,
    );
    ctx.bezierCurveTo(
      cx + side * r * 0.55,
      cy - r * 0.05,
      cx + side * r * 0.2,
      cy + r * 0.05,
      cx,
      cy - r * 0.05,
    );
    ctx.fill();
  }
}

function paintFront(canvas: HTMLCanvasElement, label: BagLabel) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  paintPaper(ctx, w, h);

  const display = '"Fredoka", "Chiron GoRound TC", "PingFang TC", "Microsoft JhengHei", sans-serif';
  const mono = '"Space Mono", ui-monospace, Menlo, monospace';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // Dashed cut guide along the very top, where the seal strip meets the body.
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = 6;
  ctx.setLineDash([20, 15]);
  ctx.beginPath();
  ctx.moveTo(26, 20);
  ctx.lineTo(w - 26, 20);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = C.ink;
  ctx.font = `700 25px ${mono}`;
  ctx.fillText(label.kicker.toUpperCase().split("").join(" "), w / 2, 104);

  // White label panel with an orange footer band.
  const px = 78;
  const py = 160;
  const pw = w - px * 2;
  const ph = 590;
  ctx.fillStyle = C.ink;
  roundRect(ctx, px + 10, py + 14, pw, ph, 34);
  ctx.fill();
  ctx.fillStyle = C.paper;
  roundRect(ctx, px, py, pw, ph, 34);
  ctx.fill();

  ctx.save();
  roundRect(ctx, px, py, pw, ph, 30);
  ctx.clip();
  ctx.fillStyle = C.band;
  ctx.fillRect(px, py + ph - 108, pw, 108);
  ctx.restore();

  ctx.strokeStyle = C.ink;
  ctx.lineWidth = 9;
  roundRect(ctx, px, py, pw, ph, 34);
  ctx.stroke();
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(px, py + ph - 108);
  ctx.lineTo(px + pw, py + ph - 108);
  ctx.stroke();

  paintSprout(ctx, w / 2, py + 108, 56);

  ctx.fillStyle = C.ink;
  let size = 132;
  ctx.font = `700 ${size}px ${display}`;
  const maxTitle = pw - 96;
  const measured = ctx.measureText(label.title).width;
  if (measured > maxTitle) {
    size = Math.floor((size * maxTitle) / measured);
    ctx.font = `700 ${size}px ${display}`;
  }
  ctx.fillText(label.title, w / 2, py + 262);

  ctx.strokeStyle = C.band;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(w / 2 - 130, py + 342);
  ctx.lineTo(w / 2 + 130, py + 342);
  ctx.stroke();

  ctx.fillStyle = C.ink;
  ctx.font = `600 50px ${display}`;
  ctx.fillText(label.sub, w / 2, py + 410);

  ctx.fillStyle = C.paper;
  ctx.font = `700 36px ${display}`;
  ctx.fillText(label.net.toUpperCase(), w / 2, py + ph - 52);

  // Barcode + blend number below the panel.
  let bx = px + 14;
  const by = py + ph + 46;
  ctx.fillStyle = C.ink;
  for (let i = 0; i < 26; i++) {
    const bw = [4, 9, 4, 6, 12, 4][i % 6];
    ctx.fillRect(bx, by, bw, 62);
    bx += bw + [6, 4, 8, 5][i % 4];
  }
  ctx.textAlign = "right";
  ctx.font = `700 25px ${mono}`;
  ctx.fillText("BLEND Nº 01", w - px - 14, by + 16);
  ctx.font = `400 21px ${mono}`;
  ctx.fillText("KEEP GROWING", w - px - 14, by + 50);
}

function paintStrip(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.fillStyle = C.band;
  ctx.fillRect(0, 0, w, h);
  // Heat-seal crimp: fine vertical ribs.
  for (let x = 0; x < w; x += 10) {
    ctx.fillStyle = "rgba(0,0,40,0.22)";
    ctx.fillRect(x, 6, 4, h - 12);
    ctx.fillStyle = "rgba(255,240,210,0.2)";
    ctx.fillRect(x + 4, 6, 2, h - 12);
  }
  // Hang hole.
  ctx.fillStyle = C.ink;
  ctx.beginPath();
  ctx.ellipse(w / 2, h * 0.42, 30, 11, 0, 0, Math.PI * 2);
  ctx.fill();
}

function paintScissors(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const s = canvas.width;
  ctx.clearRect(0, 0, s, s);
  ctx.fillStyle = C.band;
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = s * 0.06;
  ctx.beginPath();
  ctx.arc(s / 2, s / 2, s * 0.44, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // Scissors, blades pointing right (the direction of the cut).
  ctx.lineCap = "round";
  ctx.lineWidth = s * 0.055;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(s * 0.74, s / 2 + side * s * 0.13);
    ctx.lineTo(s * 0.4, s / 2 - side * s * 0.07);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(s * 0.32, s / 2 - side * s * 0.13, s * 0.085, 0, Math.PI * 2);
    ctx.stroke();
  }
}

const SCISSORS_SIZE = 0.27;

export function buildBag(label: BagLabel, palette: Palette, maxAnisotropy: number): Bag {
  C = {
    pouch: palette.css(BAG_TOKENS.pouch),
    ink: palette.css(BAG_TOKENS.ink),
    paper: palette.css(BAG_TOKENS.paper),
    band: palette.css(BAG_TOKENS.band),
  };
  const tint = (css: string) => palette.bind(new Color(), { css });
  const inkColor = tint(BAG_TOKENS.ink);
  const root = new Group();
  const tilt = new Group();
  tilt.position.y = BAG.H / 2;
  root.add(tilt);
  // Everything is modelled with y=0 at the base; `body` shifts it back down
  // so `tilt` can rotate the bag about its centre.
  const body = new Group();
  body.position.y = -BAG.H / 2;
  tilt.add(body);

  const disposables: Array<{ dispose(): void }> = [];

  const frontCanvas = document.createElement("canvas");
  frontCanvas.width = 768;
  frontCanvas.height = Math.round((768 * BAG.CUT) / BAG.W);
  const frontTexture = new CanvasTexture(frontCanvas);
  frontTexture.colorSpace = SRGBColorSpace;
  frontTexture.anisotropy = maxAnisotropy;

  const backCanvas = document.createElement("canvas");
  backCanvas.width = 256;
  backCanvas.height = 320;
  const backCtx = backCanvas.getContext("2d");
  if (backCtx) paintPaper(backCtx, 256, 320);
  const backTexture = new CanvasTexture(backCanvas);
  backTexture.colorSpace = SRGBColorSpace;

  const paper = { gradientMap: toonRamp() };
  const sideMat = new MeshToonMaterial({ ...paper, color: tint(BAG_TOKENS.pouch) });
  const frontMat = new MeshToonMaterial({ ...paper, map: frontTexture });
  const backMat = new MeshToonMaterial({ ...paper, map: backTexture });
  const insideMat = new MeshToonMaterial({ ...paper, color: inkColor });
  disposables.push(frontTexture, backTexture, sideMat, frontMat, backMat, insideMat);

  const pouchGeo = new BoxGeometry(BAG.W, BAG.CUT, BAG.D, 12, 14, 4);
  pouchGeo.translate(0, BAG.CUT / 2, 0);
  const pouchBase = Float32Array.from(pouchGeo.attributes.position.array);
  shapePouch(pouchGeo, pouchBase, 0);
  // Box material order: +x, -x, +y (mouth), -y, +z (front), -z (back).
  const pouch = new Mesh(pouchGeo, [sideMat, sideMat, insideMat, sideMat, frontMat, backMat]);
  body.add(pouch);
  const inkMat = new MeshBasicMaterial({ color: inkColor, side: BackSide });
  const stripInk = new MeshBasicMaterial({ color: inkColor, side: BackSide, transparent: true });
  disposables.push(inkMat, stripInk);
  const pouchInk = new Mesh(pouchGeo, inkMat);
  pouchInk.scale.set(1.045, 1.03, 1.14);
  pouchInk.position.y = -BAG.CUT * 0.015;
  body.add(pouchInk);
  disposables.push(pouchGeo);

  // Seal strip — pivots at its right end so the cut end can lift.
  const stripCanvas = document.createElement("canvas");
  stripCanvas.width = 512;
  stripCanvas.height = 96;
  paintStrip(stripCanvas);
  const stripTexture = new CanvasTexture(stripCanvas);
  stripTexture.colorSpace = SRGBColorSpace;
  const stripFace = new MeshToonMaterial({ ...paper, map: stripTexture, transparent: true });
  const stripEdge = new MeshToonMaterial({
    ...paper,
    color: tint(BAG_TOKENS.band),
    transparent: true,
  });
  const stripGeo = new BoxGeometry(BAG.W, BAG.H - BAG.CUT, BAG.D, 12, 2, 1);
  stripGeo.translate(0, (BAG.H + BAG.CUT) / 2, 0);
  shapePouch(stripGeo, Float32Array.from(stripGeo.attributes.position.array), 0);
  const pivotX = BAG.W / 2;
  stripGeo.translate(-pivotX, -BAG.CUT, 0);
  const strip = new Mesh(stripGeo, [
    stripEdge,
    stripEdge,
    stripEdge,
    stripEdge,
    stripFace,
    stripFace,
  ]);
  strip.position.set(pivotX, BAG.CUT, 0);
  const stripOutline = new Mesh(stripGeo, stripInk);
  stripOutline.scale.set(1.045, 1.18, 2.2);
  stripOutline.position.x = pivotX * 0.045;
  strip.add(stripOutline);
  body.add(strip);
  disposables.push(stripTexture, stripFace, stripEdge, stripGeo);

  // The slit that opens behind the scissors.
  const slitMat = new MeshBasicMaterial({ color: inkColor });
  const slitGeo = new BoxGeometry(BAG.W, 0.014, 0.07);
  slitGeo.translate(BAG.W / 2, 0, 0);
  const slit = new Mesh(slitGeo, slitMat);
  slit.position.set(-BAG.W / 2, BAG.CUT, 0);
  slit.scale.x = 0.0001;
  body.add(slit);
  disposables.push(slitMat, slitGeo);

  const scissorsCanvas = document.createElement("canvas");
  scissorsCanvas.width = 128;
  scissorsCanvas.height = 128;
  paintScissors(scissorsCanvas);
  const scissorsTexture = new CanvasTexture(scissorsCanvas);
  scissorsTexture.colorSpace = SRGBColorSpace;
  const scissorsMat = new SpriteMaterial({ map: scissorsTexture, depthTest: false });
  const scissors = new Sprite(scissorsMat);
  scissors.scale.setScalar(SCISSORS_SIZE);
  scissors.renderOrder = 5;
  scissors.position.set(-BAG.W / 2, BAG.CUT, 0.1);
  body.add(scissors);

  // A soft ring that swells out of the button and fades, in time with it.
  const haloCanvas = document.createElement("canvas");
  haloCanvas.width = 128;
  haloCanvas.height = 128;
  const haloCtx = haloCanvas.getContext("2d");
  if (haloCtx) {
    haloCtx.fillStyle = "#ffffff";
    haloCtx.beginPath();
    haloCtx.arc(64, 64, 62, 0, Math.PI * 2);
    haloCtx.fill();
  }
  const haloTexture = new CanvasTexture(haloCanvas);
  const haloMat = new SpriteMaterial({
    map: haloTexture,
    depthTest: false,
    transparent: true,
    opacity: 0,
  });
  const halo = new Sprite(haloMat);
  halo.renderOrder = 4;
  scissors.add(halo);
  disposables.push(haloTexture, haloMat);
  disposables.push(scissorsTexture, scissorsMat);

  // Granules heaped at the mouth, visible once the bag is open.
  const heap = new Group();
  const heapGeo = new SphereGeometry(0.05, 10, 8);
  const heapMats = GRANULE_PAINTS.map(
    (css) => new MeshToonMaterial({ ...paper, color: tint(css) }),
  );
  for (let i = 0; i < 13; i++) {
    const granule = new Mesh(heapGeo, heapMats[i % heapMats.length]);
    const u = (i / 12) * 2 - 1;
    granule.position.set(u * 0.33, BAG.CUT - 0.03 + ((i * 7) % 3) * 0.02, ((i % 3) - 1) * 0.07);
    granule.scale.setScalar(0.8 + ((i * 5) % 4) * 0.15);
    heap.add(granule);
  }
  heap.visible = false;
  body.add(heap);
  disposables.push(heapGeo, ...heapMats);

  const mouth = new Object3D();
  mouth.position.set(0, BAG.CUT + 0.02, 0);
  body.add(mouth);

  const hitGeo = new BoxGeometry(BAG.W * 1.15, BAG.H * 1.05, BAG.D * 1.3);
  const hitMat = new MeshBasicMaterial({ visible: false });
  const hit = new Mesh(hitGeo, hitMat);
  hit.position.y = BAG.H / 2;
  body.add(hit);
  disposables.push(hitGeo, hitMat);

  let openAmount = 0;
  let isEmpty = false;

  const bag: Bag = {
    root,
    tilt,
    hit,
    mouth,
    strip,
    stripMaterials: [stripFace, stripEdge, stripInk],
    setCut(progress) {
      const p = Math.min(1, Math.max(0, progress));
      slit.scale.x = Math.max(0.0001, p);
      slit.visible = p > 0 && openAmount < 0.5;
      scissors.position.x = -BAG.W / 2 + p * BAG.W;
      strip.rotation.z = -p * 0.16;
    },
    setOpen(amount) {
      openAmount = Math.min(1, Math.max(0, amount));
      shapePouch(pouchGeo, pouchBase, openAmount);
      scissors.visible = openAmount < 0.05;
      slit.visible = slit.visible && openAmount < 0.5;
      heap.visible = openAmount > 0.4 && !isEmpty;
    },
    pulse(phase) {
      if (phase === null) {
        scissors.scale.setScalar(SCISSORS_SIZE);
        haloMat.opacity = 0;
        return;
      }
      // Slow in, slow out — one breath per cycle.
      const breath = 0.5 - 0.5 * Math.cos(phase * Math.PI * 2);
      scissors.scale.setScalar(SCISSORS_SIZE * (1 + 0.06 * breath));
      halo.scale.setScalar(1.05 + 0.3 * breath);
      haloMat.opacity = 0.28 * (1 - breath) * Math.min(1, breath * 6);
    },
    setEmpty(empty) {
      isEmpty = empty;
      heap.visible = openAmount > 0.4 && !isEmpty;
      // A spent bag sags: thinner, a touch shorter.
      body.scale.set(1, empty ? 0.94 : 1, empty ? 0.55 : 1);
    },
    paintLabel() {
      paintFront(frontCanvas, label);
      frontTexture.needsUpdate = true;
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
  bag.paintLabel();
  return bag;
}
