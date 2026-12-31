import {
  ArcRotateCamera,
  Color3,
  Color4,
  DirectionalLight,
  DynamicTexture,
  Engine,
  GlowLayer,
  HemisphericLight,
  InstancedMesh,
  Matrix,
  Mesh,
  MeshBuilder,
  Quaternion,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  TransformNode,
  Vector3,
  VertexBuffer,
  VertexData,
} from '@babylonjs/core';
import { entries } from '../sim/bag';
import { BUILDINGS, CONFIG, FERRITE, GOOD_INFO, GOODS, ICE, LUMENITE, type BuildingType, type Good } from '../sim/config';
import { biomeOf } from '../sim/biomes';
import { rng } from '../sim/map';
import { lv, occupancy } from '../sim/rules';
import { facing } from '../sim/doors';
import { byId, type Building, type GameState } from '../sim/state';
import { territory } from '../sim/territory';
import { CameraControls } from './controls';
import { lookOf, type BiomeLook } from './biomes';
import { makeMaterials, type Materials } from './materials';
import { MODELS, colonistLook, colonistModel, colonistParts, toolModel, TOOL_GRIP, type ColonistParts, type ColonistRig, type ToolKind } from './models';
import { BUILDING_SCALE, COLONIST_SCALE, TILE } from './scale';
import { clutterShape, peakShape, pushMatrix, skyDome, treeShapes } from './scenery';

/** Ground texture pixels per tile. */
const PX = 12;

interface BuildingView {
  node: TransformNode;
  key: string;
  /** The model that grows while a new building goes up. */
  rising?: TransformNode;
  pile?: TransformNode;
  pileKey: string;
}

interface ColonistView extends ColonistRig {
  crate?: InstancedMesh;
  crateGood?: Good;
  tool?: TransformNode;
  toolKind?: ToolKind;
  lx: number;
  ly: number;
  phase: number;
}

export interface PickResult {
  tile?: { x: number; y: number };
  buildingId?: number;
}

type PropKind = 'trunk' | 'canopyA' | 'canopyB' | 'rock' | 'lumenite' | 'ferrite' | 'ice' | 'plantA' | 'plantB';
const PROP_KINDS: PropKind[] = ['trunk', 'canopyA', 'canopyB', 'rock', 'lumenite', 'ferrite', 'ice', 'plantA', 'plantB'];

/** Stone in a rock that's drawn at full size. */
const ROCK_FULL = (CONFIG.rockStone.min + CONFIG.rockStone.max) / 2 + 2;
/** A stable pseudo-random number in 0..1 for a tile, so props don't jump around between redraws. */
const hash = (i: number, salt = 0) => (((i * 2654435761 + salt * 40503) >>> 0) % 100000) / 100000;
/** Like hash, but well mixed, so different salts for the same tile don't follow each other. */
function mix(i: number, salt: number) {
  let h = Math.imul(i ^ Math.imul(salt + 1, 0x9e3779b9), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** Smooth value noise in 0..1, for soft patches on the ground. */
function noise(x: number, y: number, seed: number) {
  const corner = (cx: number, cy: number) => mix((cx & 1023) * 1031 + (cy & 1023), seed);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smooth(0, 1, x - x0);
  const fy = smooth(0, 1, y - y0);
  const top = corner(x0, y0) * (1 - fx) + corner(x0 + 1, y0) * fx;
  const bottom = corner(x0, y0 + 1) * (1 - fx) + corner(x0 + 1, y0 + 1) * fx;
  return top * (1 - fy) + bottom * fy;
}

/** Draws a building model at BUILDING_SCALE, turned to face `turn`. */
function placeModel(model: TransformNode, parent: TransformNode, turn: number) {
  model.parent = parent;
  model.scaling = new Vector3(BUILDING_SCALE.xz, BUILDING_SCALE.y, BUILDING_SCALE.xz);
  model.rotation.y = turn;
  return model;
}

function part(mesh: Mesh, parent: TransformNode, mat: Mesh['material'], y: number, x = 0, z = 0) {
  mesh.parent = parent;
  mesh.material = mat;
  mesh.position = new Vector3(x, y, z);
  return mesh;
}

export class World {
  readonly engine: Engine;
  readonly scene: Scene;
  readonly camera: ArcRotateCamera;
  private readonly m: Materials;
  private readonly shadows: ShadowGenerator;
  private readonly size: number;
  private readonly reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private readonly look: BiomeLook;
  private readonly ground: Mesh;
  private readonly groundTex: DynamicTexture;
  /** The ground's paint before territory is drawn over it. Terrain never changes, so it's painted once. */
  private groundBase?: HTMLCanvasElement;
  private readonly parts: ColonistParts;
  private readonly crates = new Map<Good, Mesh>();
  private readonly buildings = new Map<number, BuildingView>();
  private readonly colonists = new Map<number, ColonistView>();
  private readonly props: Record<PropKind | 'road', Mesh>;
  private readonly selectRing: Mesh;
  private readonly radiusRing: Mesh;
  private readonly anchor: Mesh;
  private ghost: { type: BuildingType; node: TransformNode; model: TransformNode; pad: Mesh } | null = null;
  private seen = { roads: -1, nature: -1, ground: -1 };
  private spinners: TransformNode[] = [];

  constructor(private readonly canvas: HTMLCanvasElement, state: GameState) {
    this.size = state.size;
    const look = (this.look = lookOf(biomeOf(state).id));
    this.engine = new Engine(canvas, true, { stencil: true, preserveDrawingBuffer: true }, false);
    this.engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, 2));
    const scene = (this.scene = new Scene(this.engine));
    const top = Color3.FromHexString(look.sky.top);
    scene.clearColor = new Color4(top.r, top.g, top.b, 1);
    scene.fogMode = Scene.FOGMODE_EXP2;
    scene.fogDensity = look.fog.density;
    scene.fogColor = Color3.FromHexString(look.fog.color);
    this.m = makeMaterials(scene);
    // Trees on this planet, and the forester's sprouts, take its colours.
    const tint = (mat: StandardMaterial, col: string, glow: string) => {
      mat.diffuseColor = Color3.FromHexString(col);
      mat.emissiveColor = Color3.FromHexString(glow);
    };
    tint(this.m.canopyA, look.tree.a, look.tree.aGlow);
    tint(this.m.canopyB, look.tree.b, look.tree.bGlow);
    this.m.stem.diffuseColor = Color3.FromHexString(look.tree.trunk);
    this.m.rock.diffuseColor = Color3.FromHexString(look.peaks.color);

    const cam = (this.camera = new ArcRotateCamera('cam', -Math.PI / 2.6, 0.92, 64, Vector3.Zero(), scene));
    // Close enough to see the crew at work.
    cam.lowerRadiusLimit = 8;
    cam.upperRadiusLimit = 150;
    cam.lowerBetaLimit = 0.3;
    cam.upperBetaLimit = 1.3;
    cam.wheelDeltaPercentage = 0.01;
    cam.maxZ = 1200;
    cam.attachControl(canvas, true);
    new CameraControls(scene, cam, canvas, this.reduceMotion);

    const hemi = new HemisphericLight('hemi', new Vector3(0, 1, 0), scene);
    hemi.intensity = look.light.hemi;
    hemi.diffuse = Color3.FromHexString(look.light.sky);
    hemi.groundColor = Color3.FromHexString(look.light.ground);
    const sun = new DirectionalLight('sun', new Vector3(-0.6, -1, 0.4), scene);
    sun.position = new Vector3(120, 160, -80);
    sun.intensity = look.light.sunPower;
    sun.diffuse = Color3.FromHexString(look.light.sun);
    this.shadows = new ShadowGenerator(2048, sun);
    this.shadows.useBlurExponentialShadowMap = true;
    this.shadows.blurKernel = 12;
    this.shadows.darkness = look.light.shadow;
    const glow = new GlowLayer('glow', scene, { mainTextureRatio: 0.5 });
    glow.intensity = look.glow;

    this.buildBackdrop(glow);
    const g = this.buildGround();
    this.ground = g.mesh;
    this.groundTex = g.tex;
    this.props = this.buildProps();
    this.parts = colonistParts(scene, this.m);
    for (const p of Object.values(this.parts).flat()) this.shadows.addShadowCaster(p);
    for (const good of GOODS) {
      const mat = new StandardMaterial('crate-' + good, scene);
      const col = Color3.FromHexString(GOOD_INFO[good].color);
      mat.diffuseColor = col;
      mat.emissiveColor = col.scale(0.3);
      mat.specularColor = new Color3(0.2, 0.2, 0.2);
      const crate = MeshBuilder.CreateBox('crate-' + good, { size: 0.34 }, scene);
      crate.material = mat;
      crate.isVisible = false;
      crate.isPickable = false;
      this.shadows.addShadowCaster(crate);
      this.crates.set(good, crate);
    }

    this.selectRing = MeshBuilder.CreateTorus('select', { diameter: 1, thickness: 0.06, tessellation: 48 }, scene);
    this.selectRing.material = this.m.select;
    this.selectRing.isPickable = false;
    this.selectRing.setEnabled(false);

    this.radiusRing = MeshBuilder.CreateTorus('radius', { diameter: 2, thickness: 0.03, tessellation: 96 }, scene);
    this.radiusRing.material = this.m.radius;
    this.radiusRing.isPickable = false;
    this.radiusRing.setEnabled(false);

    this.anchor = MeshBuilder.CreateBox('anchor', { width: TILE, height: 0.3, depth: TILE }, scene);
    this.anchor.material = this.m.ghostOk;
    this.anchor.isPickable = false;
    this.anchor.setEnabled(false);

    scene.onBeforeRenderObservable.add(() => this.animate());
    this.followScreenSize();
  }

  /**
   * Keeps the 3D view matched to the screen. Phones (iOS in particular) report a rotation before
   * the new size has settled, so one resize on the 'resize' event can leave the picture squashed
   * or stretched. We also watch the canvas itself and check again once the rotation has finished.
   */
  private followScreenSize() {
    let timers: number[] = [];
    // Babylon only reallocates when the size has actually changed, so calling this often is cheap.
    const fit = () => this.engine.resize();
    const settle = () => {
      // Rotation can leave the page scrolled or zoomed; put it back where the game expects it.
      window.scrollTo(0, 0);
      fit();
      timers.forEach(clearTimeout);
      timers = [100, 300, 700].map((ms) => window.setTimeout(fit, ms));
    };
    window.addEventListener('resize', settle);
    window.addEventListener('orientationchange', settle);
    window.visualViewport?.addEventListener('resize', settle);
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(fit).observe(this.canvas);
  }

  // ---------- coordinates ----------

  toWorld(tx: number, ty: number, y = 0) {
    return new Vector3((tx - this.size / 2) * TILE, y, (ty - this.size / 2) * TILE);
  }

  /** Screen position (CSS pixels) of a tile-space point, for DOM labels. */
  project(tx: number, ty: number, height: number) {
    const p = this.toWorld(tx, ty, height);
    const w = this.engine.getRenderWidth();
    const h = this.engine.getRenderHeight();
    const v = Vector3.Project(p, Matrix.Identity(), this.scene.getTransformMatrix(), this.camera.viewport.toGlobal(w, h));
    const scale = this.canvas.clientWidth / w;
    return { x: v.x * scale, y: v.y * scale, visible: v.z > 0 && v.z < 1 };
  }

  /** With groundOnly, buildings are ignored so tiles hidden behind them can still be tapped. */
  pick(px: number, py: number, groundOnly = false): PickResult {
    const hit = this.scene.pick(px, py, (mesh) => mesh === this.ground || (!groundOnly && mesh.metadata?.buildingId != null));
    if (!hit?.hit || !hit.pickedMesh || !hit.pickedPoint) return {};
    const id = hit.pickedMesh.metadata?.buildingId as number | undefined;
    if (id != null) return { buildingId: id };
    const x = Math.floor(hit.pickedPoint.x / TILE + this.size / 2);
    const y = Math.floor(hit.pickedPoint.z / TILE + this.size / 2);
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) return {};
    return { tile: { x, y } };
  }

  // ---------- scenery ----------

  private buildBackdrop(glow: GlowLayer) {
    const scene = this.scene;
    const m = this.m;
    const look = this.look;
    glow.addExcludedMesh(skyDome(scene, look));

    for (const [i, mo] of look.moons.entries()) {
      const mat = new StandardMaterial('moon' + i, scene);
      mat.diffuseColor = Color3.FromHexString(mo.color);
      mat.emissiveColor = Color3.FromHexString(mo.glow);
      mat.specularColor = new Color3(0.15, 0.15, 0.18);
      mat.fogEnabled = false;
      const at = new Vector3(...mo.at);
      const moon = MeshBuilder.CreateSphere('moon', { diameter: mo.size, segments: 24 }, scene);
      moon.position = at;
      moon.material = mat;
      moon.isPickable = false;
      if (mo.ring) {
        const ring = MeshBuilder.CreateTorus('moonRing', { diameter: mo.size * 1.77, thickness: mo.size * 0.034, tessellation: 64 }, scene);
        ring.position = at.clone();
        ring.rotation.x = 1.2;
        ring.rotation.z = 0.3;
        ring.material = mat;
        ring.isPickable = false;
      }
    }

    const r = rng(7);
    const star = MeshBuilder.CreateSphere('star', { diameter: 1.6, segments: 2 }, scene);
    star.material = m.star;
    for (let i = 0; i < look.sky.stars; i++) {
      const th = r() * Math.PI * 2;
      const ph = r() * 1.2;
      const inst = star.createInstance('s' + i);
      inst.position = new Vector3(560 * Math.cos(th) * Math.sin(ph), 560 * Math.cos(ph) + 40, 560 * Math.sin(th) * Math.sin(ph));
      inst.scaling.setAll(0.5 + r() * 1.4);
      inst.isPickable = false;
    }
    star.isVisible = false;

    // Rolling land around the play area: valleys in one colour, hilltops in another.
    const half = (this.size * TILE) / 2;
    const flat = (x: number, z: number) => Math.min(1, Math.max(0, (Math.max(Math.abs(x), Math.abs(z)) - half - 6) / 40));
    const hAt = (x: number, z: number) =>
      (Math.sin(x * 0.05) * Math.cos(z * 0.045) * 4 + Math.sin(x * 0.13 + z * 0.09) * 1.6 + Math.cos(z * 0.19 - x * 0.05) * 1) * flat(x, z) * 2.4 - 0.06;
    const g = MeshBuilder.CreateGround('land', { width: 760, height: 760, subdivisions: 140, updatable: true }, scene);
    const pos = g.getVerticesData(VertexBuffer.PositionKind)!;
    const cols: number[] = [];
    const [low, high, accent] = [look.land.low, look.land.high, look.land.accent].map((c) => c.map((v) => v / 255));
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i];
      const z = pos[i + 2];
      const y = hAt(x, z);
      pos[i + 1] = y;
      const t = Math.min(1, Math.max(0, (y + 2) / 12));
      const k = ((Math.sin(x * 0.2) * Math.cos(z * 0.18) + 1) / 2) * 0.3;
      cols.push(...[0, 1, 2].map((c) => low[c] * (1 - t) + high[c] * t + accent[c] * k * (1 - t)), 1);
    }
    g.updateVerticesData(VertexBuffer.PositionKind, pos);
    g.setVerticesData(VertexBuffer.ColorKind, cols);
    const normals: number[] = [];
    VertexData.ComputeNormals(pos, g.getIndices()!, normals);
    g.updateVerticesData(VertexBuffer.NormalKind, normals);
    const gm = new StandardMaterial('landMat', scene);
    gm.specularColor = new Color3(0.03, 0.03, 0.05);
    g.material = gm;
    g.receiveShadows = true;
    g.isPickable = false;
    g.position.y = -0.08;

    for (let i = 0; i < 30; i++) {
      const a = (i / 30) * Math.PI * 2 + r() * 0.2;
      const d = 250 + r() * 60;
      const { mesh: mt, height } = peakShape(scene, look.peaks.style, r);
      mt.position = new Vector3(Math.cos(a) * d, height / 2 - 4, Math.sin(a) * d);
      mt.rotation.y = r() * 3;
      mt.material = m.rock;
      mt.isPickable = false;
    }

    // Giant, glowing trees of the planet's kind beyond the edge of the map.
    const { trunk, canopy } = treeShapes(scene, look.tree.style);
    const giant = (col: string) => {
      const mat = new StandardMaterial('giant', scene);
      mat.diffuseColor = Color3.FromHexString(col);
      mat.emissiveColor = Color3.FromHexString(col).scale(0.75);
      mat.specularColor = new Color3(0.1, 0.1, 0.1);
      return mat;
    };
    const canopyB = canopy.clone('giantB');
    canopyB.makeGeometryUnique();
    const out = { trunk: [] as number[], a: [] as number[], b: [] as number[] };
    for (let i = 0; i < look.giants.count; i++) {
      const a = r() * Math.PI * 2;
      const d = half * 1.15 + r() * 120;
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      if (Math.abs(x) < half + 6 && Math.abs(z) < half + 6) continue;
      const sc = look.giants.scale * (0.6 + r() * 0.9);
      const at = new Vector3(x, hAt(x, z) - 0.2, z);
      const rot = Quaternion.RotationYawPitchRoll(r() * 6.28, (r() - 0.5) * 0.1, 0);
      const scale = new Vector3(sc, sc * (0.85 + r() * 0.4), sc);
      pushMatrix(out.trunk, at, scale, rot);
      pushMatrix(r() < 0.55 ? out.a : out.b, at, scale, rot);
    }
    for (const [mesh, mats, mat] of [
      [trunk, out.trunk, m.stem],
      [canopy, out.a, giant(look.giants.a)],
      [canopyB, out.b, giant(look.giants.b)],
    ] as const) {
      mesh.material = mat;
      mesh.isPickable = false;
      mesh.setEnabled(mats.length > 0);
      if (!mats.length) continue;
      mesh.thinInstanceSetBuffer('matrix', new Float32Array(mats), 16, true);
      mesh.thinInstanceRefreshBoundingInfo();
    }
  }

  private buildGround() {
    const n = this.size;
    const tex = new DynamicTexture('mapTex', { width: n * PX, height: n * PX }, this.scene, true);
    tex.anisotropicFilteringLevel = 4;
    const mesh = MeshBuilder.CreateGround('map', { width: n * TILE, height: n * TILE }, this.scene);
    mesh.position.y = 0.02;
    const mat = new StandardMaterial('mapMat', this.scene);
    mat.diffuseTexture = tex;
    mat.specularColor = new Color3(0.03, 0.03, 0.05);
    mat.emissiveColor = new Color3(0.06, 0.06, 0.09);
    mesh.material = mat;
    mesh.receiveShadows = true;
    return { mesh, tex };
  }

  /**
   * Paints the planet's ground once: soft patches of two colours, small flecks, and the deposits
   * on top with crisp edges so it's clear which tiles they cover.
   */
  private paintGroundBase(s: GameState) {
    const n = this.size;
    const g = this.look.ground;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = n * PX;
    const ctx = canvas.getContext('2d')!;
    // Patches: a smooth noise field, a pixel per tile, stretched over the whole map with smoothing.
    const small = document.createElement('canvas');
    small.width = small.height = n;
    const sctx = small.getContext('2d')!;
    const img = sctx.createImageData(n, n);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const t = smooth(0.35, 0.7, noise(x / 9, y / 9, s.seed) * 0.7 + noise(x / 3.5, y / 3.5, s.seed + 1) * 0.3);
        const v = mix(y * n + x, 3) * 8 - 4;
        const o = ((n - 1 - y) * n + x) * 4;
        for (let c = 0; c < 3; c++) img.data[o + c] = g.base[c] + (g.patch[c] - g.base[c]) * t + v;
        img.data[o + 3] = 255;
      }
    }
    sctx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(small, 0, 0, n * PX, n * PX);
    // Flecks: a few dots per tile, like moss, grass or frost.
    ctx.fillStyle = g.fleck;
    for (let i = 0; i < n * n; i++) {
      for (let k = 0; k < 3; k++) {
        if (mix(i, 90 + k) > 0.55) continue;
        ctx.globalAlpha = 0.05 + mix(i, 95 + k) * 0.12;
        const px = (i % n) * PX + Math.floor(mix(i, 100 + k) * (PX - 2));
        const py = (n - 1 - Math.floor(i / n)) * PX + Math.floor(mix(i, 110 + k) * (PX - 2));
        ctx.fillRect(px, py, 2, 2);
      }
    }
    ctx.globalAlpha = 1;
    const deposit: Record<number, readonly [number, number, number]> = {
      [LUMENITE]: g.lumenite ?? [84, 56, 138],
      [FERRITE]: g.ferrite ?? [128, 62, 36],
      [ICE]: g.ice ?? [132, 182, 204],
    };
    for (let i = 0; i < n * n; i++) {
      const c = deposit[s.terrain[i]];
      if (!c) continue;
      const v = hash(i, 3) * 12 - 6;
      ctx.fillStyle = `rgb(${c[0] + v},${c[1] + v},${c[2] + v})`;
      ctx.fillRect((i % n) * PX, (n - 1 - Math.floor(i / n)) * PX, PX, PX);
    }
    return canvas;
  }

  /** Paints terrain, territory shading and the border onto the ground. */
  private drawGround(s: GameState) {
    const n = this.size;
    const ctx = this.groundTex.getContext() as CanvasRenderingContext2D;
    const land = territory(s);
    this.groundBase ??= this.paintGroundBase(s);
    ctx.drawImage(this.groundBase, 0, 0);
    // Outside the territory the ground is shaded darker.
    ctx.fillStyle = 'rgba(0,0,0,0.48)';
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) if (!land[y * n + x]) ctx.fillRect(x * PX, (n - 1 - y) * PX, PX, PX);
    }
    // Faint grid inside the territory, and a bright border around it.
    ctx.fillStyle = this.look.ground.grid;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (!land[y * n + x]) continue;
        ctx.fillRect(x * PX, (n - 1 - y) * PX, PX, 1);
        ctx.fillRect(x * PX, (n - 1 - y) * PX, 1, PX);
      }
    }
    ctx.fillStyle = this.look.ground.border;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (!land[y * n + x]) continue;
        const px = x * PX;
        const py = (n - 1 - y) * PX;
        if (x === 0 || !land[y * n + x - 1]) ctx.fillRect(px, py, 2, PX);
        if (x === n - 1 || !land[y * n + x + 1]) ctx.fillRect(px + PX - 2, py, 2, PX);
        if (y === 0 || !land[(y - 1) * n + x]) ctx.fillRect(px, py + PX - 2, PX, 2);
        if (y === n - 1 || !land[(y + 1) * n + x]) ctx.fillRect(px, py, PX, 2);
      }
    }
    this.groundTex.update();
  }

  /** Meshes drawn many times over with thin instances: roads, trees, rocks, deposits and small plants. */
  private buildProps(): Record<PropKind | 'road', Mesh> {
    const scene = this.scene;
    const m = this.m;
    const look = this.look;
    const base = (mesh: Mesh, mat: StandardMaterial, lift: number, shadow = true) => {
      mesh.bakeTransformIntoVertices(Matrix.Translation(0, lift, 0));
      mesh.material = mat;
      mesh.isPickable = false;
      mesh.receiveShadows = true;
      mesh.setEnabled(false);
      if (shadow) this.shadows.addShadowCaster(mesh);
      return mesh;
    };
    const mat = (name: string, col: string, glow: string) => {
      const mm = new StandardMaterial(name, scene);
      mm.diffuseColor = Color3.FromHexString(col);
      mm.emissiveColor = Color3.FromHexString(glow);
      mm.specularColor = new Color3(0.15, 0.15, 0.18);
      return mm;
    };
    const tree = treeShapes(scene, look.tree.style);
    const plant = clutterShape(scene, look.clutter.style);
    // A second copy of a shape, for its second colour, with geometry of its own.
    const twin = (mesh: Mesh, name: string) => {
      const c = mesh.clone(name);
      c.makeGeometryUnique();
      return c;
    };
    return {
      road: base(MeshBuilder.CreateBox('road', { width: TILE * 0.98, height: 0.12, depth: TILE * 0.98 }, scene), m.road, 0.06, false),
      trunk: base(tree.trunk, m.stem, 0),
      canopyA: base(tree.canopy, m.canopyA, 0),
      canopyB: base(twin(tree.canopy, 'canopyB'), m.canopyB, 0),
      rock: base(MeshBuilder.CreatePolyhedron('rock', { type: 2, size: 0.62 }, scene), mat('boulder', look.rock.color, look.rock.glow), 0.3),
      lumenite: base(MeshBuilder.CreateCylinder('lum', { height: 1.6, diameterTop: 0, diameterBottom: 0.42, tessellation: 5 }, scene), m.vio, 0.75),
      ferrite: base(MeshBuilder.CreatePolyhedron('fer', { type: 1, size: 0.34 }, scene), m.rust, 0.15),
      ice: base(MeshBuilder.CreateCylinder('ice', { height: 1.1, diameterTop: 0, diameterBottom: 0.5, tessellation: 4 }, scene), m.ice, 0.5),
      // Small plants are too small for shadows to matter, and there are a lot of them.
      plantA: base(plant, mat('plantA', look.clutter.a, look.clutter.aGlow), 0, false),
      plantB: base(twin(plant, 'plantB'), mat('plantB', look.clutter.b, look.clutter.bGlow), 0, false),
    };
  }

  private setInstances(mesh: Mesh, mats: number[]) {
    const count = mats.length / 16;
    mesh.setEnabled(count > 0);
    if (count > 0) mesh.thinInstanceSetBuffer('matrix', new Float32Array(mats), 16, true);
  }

  private pushMatrix(out: number[], x: number, z: number, scale: Vector3, rot: Quaternion) {
    const mat = Matrix.Compose(scale, rot, new Vector3(x, 0, z));
    for (let i = 0; i < 16; i++) out.push(mat.m[i]);
  }

  private syncRoads(s: GameState) {
    const mats: number[] = [];
    const id = Quaternion.Identity();
    const one = Vector3.One();
    for (let i = 0; i < s.roads.length; i++) {
      if (!s.roads[i]) continue;
      const p = this.toWorld((i % s.size) + 0.5, Math.floor(i / s.size) + 0.5);
      this.pushMatrix(mats, p.x, p.z, one, id);
    }
    this.setInstances(this.props.road, mats);
  }

  private syncNature(s: GameState) {
    const occ = occupancy(s);
    const out = Object.fromEntries(PROP_KINDS.map((k) => [k, [] as number[]])) as Record<PropKind, number[]>;
    const look = this.look;
    const n = s.size;
    for (let i = 0; i < n * n; i++) {
      const tx = (i % n) + 0.5;
      const ty = Math.floor(i / n) + 0.5;
      const tree = s.trees[i];
      if (tree > 0) {
        const grown = 0.3 + 0.7 * (tree / 100);
        const sc = (0.78 + hash(i, 1) * 0.36) * grown;
        const p = this.toWorld(tx + (hash(i, 2) - 0.5) * 0.4, ty + (hash(i, 4) - 0.5) * 0.4);
        const rot = Quaternion.RotationYawPitchRoll(hash(i, 5) * 6.28, (hash(i, 6) - 0.5) * 0.12, 0);
        const scale = new Vector3(sc, sc * (0.9 + hash(i, 7) * 0.35), sc);
        this.pushMatrix(out.trunk, p.x, p.z, scale, rot);
        this.pushMatrix(hash(i, 8) < look.tree.mix ? out.canopyA : out.canopyB, p.x, p.z, scale, rot);
      }
      if (s.rocks[i] > 0) {
        // Rocks shrink as they're quarried. A rock with the average amount of stone is drawn full size.
        const sc = 0.55 + Math.min(1, s.rocks[i] / ROCK_FULL) * 0.65;
        const p = this.toWorld(tx, ty);
        this.pushMatrix(out.rock, p.x, p.z, new Vector3(sc * 1.1, sc * 0.75, sc), Quaternion.RotationYawPitchRoll(hash(i, 9) * 6, hash(i, 10), hash(i, 11)));
      }
      const t = s.terrain[i];
      if (t && !occ[i] && !s.roads[i]) {
        const kind: PropKind = t === LUMENITE ? 'lumenite' : t === FERRITE ? 'ferrite' : 'ice';
        const count = kind === 'ferrite' ? 3 : 2;
        for (let k = 0; k < count; k++) {
          if (hash(i, 20 + k) < 0.25) continue;
          const p = this.toWorld(tx + (hash(i, 30 + k) - 0.5) * 0.7, ty + (hash(i, 40 + k) - 0.5) * 0.7);
          const sc = 0.6 + hash(i, 50 + k) * 0.8;
          const rot = Quaternion.RotationYawPitchRoll(hash(i, 60 + k) * 6, (hash(i, 70 + k) - 0.5) * 0.6, (hash(i, 80 + k) - 0.5) * 0.6);
          this.pushMatrix(out[kind], p.x, p.z, new Vector3(sc, sc, sc), rot);
        }
      }
    }
    // Small plants on open ground that nothing else is using.
    for (let i = 0; i < n * n; i++) {
      if (s.terrain[i] || s.trees[i] || s.rocks[i] || s.roads[i] || occ[i] || mix(i, 120) > look.clutter.density) continue;
      const count = mix(i, 121) < 0.3 ? 2 : 1;
      for (let k = 0; k < count; k++) {
        const p = this.toWorld((i % n) + 0.15 + mix(i, 122 + k) * 0.7, Math.floor(i / n) + 0.15 + mix(i, 124 + k) * 0.7);
        const sc = 0.7 + mix(i, 126 + k) * 0.7;
        const rot = Quaternion.RotationYawPitchRoll(mix(i, 128 + k) * 6.28, 0, 0);
        this.pushMatrix(mix(i, 130 + k) < 0.55 ? out.plantA : out.plantB, p.x, p.z, new Vector3(sc, sc, sc), rot);
      }
    }
    for (const k of PROP_KINDS) this.setInstances(this.props[k], out[k]);
  }

  // ---------- per-frame sync from game state ----------

  sync(s: GameState) {
    if (this.seen.roads !== s.roadsRev) {
      this.seen.roads = s.roadsRev;
      this.syncRoads(s);
      this.seen.nature = -1;
    }
    if (this.seen.ground !== s.buildingsRev) {
      this.seen.ground = s.buildingsRev;
      this.drawGround(s);
      this.seen.nature = -1;
    }
    if (this.seen.nature !== s.natureRev) {
      this.seen.nature = s.natureRev;
      this.syncNature(s);
    }
    this.syncBuildings(s);
    this.syncColonists(s);
  }

  private syncBuildings(s: GameState) {
    const seen = new Set<number>();
    let changed = false;
    for (const b of s.buildings) {
      seen.add(b.id);
      const turn = facing(s, b.x, b.y, BUILDINGS[b.type].size);
      const key = `${b.type}:${b.level}:${b.site ? b.site.toLevel : 0}:${turn}`;
      let view = this.buildings.get(b.id);
      if (!view || view.key !== key) {
        view?.node.dispose();
        view = this.makeBuilding(b, key, turn);
        this.buildings.set(b.id, view);
        changed = true;
      }
      if (b.site) {
        const p = Math.min(1, b.site.work / Math.max(1, b.site.total));
        if (view.rising) {
          view.rising.setEnabled(p > 0.01);
          view.rising.scaling.y = Math.max(0.02, p);
        }
        const pileKey = entries(b.site.have)
          .map(([g, n]) => `${g}${n}`)
          .join(',');
        if (pileKey !== view.pileKey) {
          view.pile?.dispose();
          view.pile = this.makePile(b, view.node);
          view.pileKey = pileKey;
        }
      }
    }
    for (const [id, v] of this.buildings) {
      if (!seen.has(id)) {
        v.node.dispose();
        this.buildings.delete(id);
        changed = true;
      }
    }
    if (changed) {
      this.spinners = [];
      for (const v of this.buildings.values()) for (const d of v.node.getDescendants(false)) if (d.metadata?.spin) this.spinners.push(d as TransformNode);
    }
  }

  private makeBuilding(b: Building, key: string, turn: number): BuildingView {
    const def = BUILDINGS[b.type];
    const root = new TransformNode('b' + b.id, this.scene);
    root.position = this.toWorld(b.x + def.size / 2, b.y + def.size / 2);
    let rising: TransformNode | undefined;
    if (b.level > 0) placeModel(MODELS[b.type](this.scene, this.m, b.level), root, turn);
    if (b.site) {
      const w = def.size * TILE * 0.9;
      if (b.level === 0) {
        part(MeshBuilder.CreateBox('slab', { width: w, height: 0.2, depth: w }, this.scene), root, this.m.dark, 0.1);
        rising = new TransformNode('rising', this.scene);
        rising.parent = root;
        placeModel(MODELS[b.type](this.scene, this.m, 1), rising, turn);
        rising.setEnabled(false);
      }
      const sh = 3.2 * BUILDING_SCALE.y;
      const sc = MeshBuilder.CreateBox('scaffold', { width: w, height: sh, depth: w }, this.scene);
      sc.position.y = sh / 2;
      sc.material = this.m.scaffold;
      sc.parent = root;
      for (const [x, z] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ]) {
        part(MeshBuilder.CreateCylinder('pole', { height: sh + 0.2, diameter: 0.12, tessellation: 6 }, this.scene), root, this.m.trim, (sh + 0.2) / 2, (x * w) / 2, (z * w) / 2);
      }
    }
    for (const mesh of root.getChildMeshes(false)) {
      mesh.metadata = { ...(mesh.metadata ?? {}), buildingId: b.id };
      mesh.receiveShadows = true;
      if (mesh.name !== 'scaffold') this.shadows.addShadowCaster(mesh);
    }
    return { node: root, key, rising, pileKey: '' };
  }

  /** Crates of delivered materials stacked in a corner of a construction site. */
  private makePile(b: Building, parent: TransformNode) {
    const node = new TransformNode('pile', this.scene);
    node.parent = parent;
    const n = BUILDINGS[b.type].size;
    const corner = (n * TILE) / 2 - 0.55;
    let k = 0;
    for (const [g, count] of entries(b.site!.have)) {
      for (let i = 0; i < Math.min(count, 6) && k < 12; i++, k++) {
        const inst = this.crates.get(g)!.createInstance('pc');
        inst.parent = node;
        inst.scaling.setAll(1.3);
        inst.position = new Vector3(corner - (k % 3) * 0.48, 0.42 + Math.floor(k / 6) * 0.45, corner - (Math.floor(k / 3) % 2) * 0.48);
        inst.isPickable = false;
        inst.metadata = { buildingId: b.id };
      }
    }
    return node;
  }

  private syncColonists(s: GameState) {
    const seen = new Set<number>();
    const now = performance.now();
    for (const c of s.colonists) {
      seen.add(c.id);
      let v = this.colonists.get(c.id);
      if (!v) {
        const rig = colonistModel(this.scene, this.parts, colonistLook(c.id));
        rig.root.scaling.setAll(COLONIST_SCALE);
        v = { ...rig, lx: c.x, ly: c.y, phase: (c.id * 1.7) % 6 };
        this.colonists.set(c.id, v);
      }
      // Hidden inside a building, or crossing one between two of its doors.
      const hidden = c.inside != null || !!c.path[0]?.indoors;
      v.root.setEnabled(!hidden);
      if (hidden) {
        v.lx = c.x;
        v.ly = c.y;
        continue;
      }
      // Idle colonists spread out a little so they don't stand in one spot.
      const idle = !c.job;
      const ox = idle ? Math.cos(c.id * 2.4) * 0.3 : 0;
      const oy = idle ? Math.sin(c.id * 2.4) * 0.3 : 0;
      const dx = c.x - v.lx;
      const dy = c.y - v.ly;
      const moving = Math.hypot(dx, dy) > 0.0005;
      const job = c.job;
      const building = job?.kind === 'build' && job.stage === 'work';
      const harvesting = job?.kind === 'work' && job.stage === 'harvest';
      if (moving) v.root.rotation.y = -Math.atan2(dy, dx);
      else if (building) {
        const b = byId(s, job.site);
        if (b) {
          const n = BUILDINGS[b.type].size;
          v.root.rotation.y = -Math.atan2(b.y + n / 2 - c.y, b.x + n / 2 - c.x);
        }
      } else if (harvesting && job.node >= 0) {
        v.root.rotation.y = -Math.atan2(Math.floor(job.node / s.size) + 0.5 - c.y, (job.node % s.size) + 0.5 - c.x);
      }
      // A slow, heavy stride: they're hauling a suit and life support.
      const stride = moving && !this.reduceMotion ? Math.sin(now / 160 + v.phase) : 0;
      const carrying = !!c.carry;
      // Workers carry the tool for their job; it goes away while their hands are full.
      const kind = carrying ? undefined : toolFor(s, c);
      if (kind !== v.toolKind) {
        v.tool?.dispose();
        v.tool = undefined;
        if (kind) {
          const tool = toolModel(this.scene, this.parts, kind);
          tool.parent = v.arms[1];
          tool.position = new Vector3(0, -0.32, 0.02);
          tool.rotation.z = TOOL_GRIP[kind];
          v.tool = tool;
        }
        v.toolKind = kind;
      }
      const working = building || harvesting;
      const pose = working ? workPose(kind ?? 'hammer', this.reduceMotion ? 0.25 : ((now / 1000) / workPeriod(kind) + v.phase) % 1) : undefined;
      let bob = 0;
      if (!this.reduceMotion && moving) bob = Math.abs(stride) * 0.05;
      v.legs[0].rotation.z = pose ? 0.12 : stride * 0.55;
      v.legs[1].rotation.z = pose ? -0.12 : -stride * 0.55;
      v.root.rotation.z = pose ? -pose.lean : 0;
      if (pose) bob = -pose.dip;
      // Arms swing opposite the legs, reach forward to hold a crate, or work the tool.
      for (const [k, arm] of v.arms.entries()) {
        const sign = k === 0 ? -1 : 1;
        if (carrying) arm.rotation.z = 1.2;
        else if (pose) arm.rotation.z = k === 1 ? pose.right : pose.left;
        else arm.rotation.z = sign * stride * (kind && k === 1 ? 0.2 : 0.45);
      }
      v.root.position = this.toWorld(c.x + ox, c.y + oy, 0.1 + bob);
      const good = c.carry?.good;
      if (good !== v.crateGood) {
        v.crate?.dispose();
        v.crate = undefined;
        if (good) {
          const crate = this.crates.get(good)!.createInstance('carry');
          crate.parent = v.root;
          crate.position = new Vector3(0.36, 0.62, 0);
          crate.isPickable = false;
          v.crate = crate;
        }
        v.crateGood = good;
      }
      v.lx = c.x;
      v.ly = c.y;
    }
    for (const [id, v] of this.colonists) {
      if (!seen.has(id)) {
        v.root.dispose();
        this.colonists.delete(id);
      }
    }
  }

  private animate() {
    const dt = this.engine.getDeltaTime() / 1000;
    if (!this.reduceMotion) for (const node of this.spinners) node.rotation.y += node.metadata.spin * dt;
    const cam = this.camera;
    // Keep the camera over the map.
    const lim = (this.size * TILE) / 2;
    const t = cam.target;
    t.x = Math.max(-lim, Math.min(lim, t.x));
    t.z = Math.max(-lim, Math.min(lim, t.z));
    t.y = 0;
  }

  // ---------- overlays ----------

  /** The see-through building shown while placing one. `turn` is which way it would face (see facing()). */
  setGhost(type: BuildingType | null, x = 0, y = 0, ok = false, turn = Math.PI) {
    if (!type) {
      this.ghost?.node.dispose();
      this.ghost = null;
      return;
    }
    if (!this.ghost || this.ghost.type !== type) {
      this.ghost?.node.dispose();
      const node = new TransformNode('ghost', this.scene);
      const model = placeModel(MODELS[type](this.scene, this.m, 1), node, turn);
      model.getChildMeshes().forEach((mm) => {
        mm.visibility = 0.55;
        mm.isPickable = false;
      });
      const w = BUILDINGS[type].size * TILE;
      const pad = MeshBuilder.CreateBox('pad', { width: w, height: 0.08, depth: w }, this.scene);
      pad.parent = node;
      pad.isPickable = false;
      this.ghost = { type, node, model, pad };
    }
    this.ghost.model.rotation.y = turn;
    const n = BUILDINGS[type].size;
    this.ghost.node.position = this.toWorld(x + n / 2, y + n / 2, 0.05);
    this.ghost.pad.material = ok ? this.m.ghostOk : this.m.ghostBad;
  }

  setAnchor(tile: { x: number; y: number } | null) {
    this.anchor.setEnabled(!!tile);
    if (tile) this.anchor.position = this.toWorld(tile.x + 0.5, tile.y + 0.5, 0.1);
  }

  setSelected(b: Building | null) {
    this.selectRing.setEnabled(!!b);
    if (!b) return;
    const n = BUILDINGS[b.type].size;
    this.selectRing.position = this.toWorld(b.x + n / 2, b.y + n / 2, 0.15);
    this.selectRing.scaling.setAll(n * TILE * 0.95);
  }

  /** Shows how far a building reaches: a gatherer's or forester's work area, or the land a beacon claims. */
  setRadius(type: BuildingType | null, x = 0, y = 0, level = 1) {
    const d = type ? BUILDINGS[type] : null;
    const table = d?.gather?.radius ?? d?.plant?.radius ?? (d?.kind === 'beacon' ? d.territory : undefined);
    const r = d ? lv(table, Math.max(1, level)) : 0;
    this.radiusRing.setEnabled(r > 0);
    if (!d || r <= 0) return;
    this.radiusRing.position = this.toWorld(x + d.size / 2, y + d.size / 2, 0.2);
    this.radiusRing.scaling.setAll(r * TILE);
  }

  focus(tx: number, ty: number) {
    const p = this.toWorld(tx, ty);
    this.camera.target.x = p.x;
    this.camera.target.z = p.z;
  }
}

/** The tool a colonist carries for the job in hand, if any. */
function toolFor(s: GameState, c: GameState['colonists'][number]): ToolKind | undefined {
  const job = c.job;
  if (job?.kind === 'build') return 'hammer';
  if (job?.kind !== 'work' || job.stage === 'inside' || job.stage === 'go') return undefined;
  const b = byId(s, job.at);
  const d = b && BUILDINGS[b.type];
  if (d?.plant) return 'spade';
  if (d?.gather) return d.gather.node === 'tree' ? 'axe' : 'pick';
  return undefined;
}

/** Seconds per stroke for each tool. */
function workPeriod(kind?: ToolKind) {
  return kind === 'hammer' ? 0.5 : kind === 'spade' ? 1.1 : 0.95;
}

const ease = (x: number) => x * x * (3 - 2 * x);

/**
 * Arm angles (forward from hanging down), forward lean and crouch for one moment of a work
 * stroke, t from 0 to 1. Axes and picks wind up slowly overhead and come down hard; spades push
 * into the ground and lever back; hammers tap quickly while the other hand steadies the work.
 */
export function workPose(kind: ToolKind, t: number) {
  switch (kind) {
    case 'axe':
    case 'pick': {
      const up = t < 0.65 ? ease(t / 0.65) : t < 0.8 ? 1 - ease((t - 0.65) / 0.15) : 0;
      const right = 0.35 + up * 2.35;
      return { right, left: right - 0.15, lean: 0.25 - up * 0.35, dip: t >= 0.78 && t < 0.9 ? 0.05 : 0 };
    }
    case 'spade': {
      const push = t < 0.45 ? ease(t / 0.45) : t < 0.7 ? 1 : 1 - ease((t - 0.7) / 0.3);
      return { right: 1.3 - push * 0.55, left: 1.15 - push * 0.45, lean: 0.15 + push * 0.3, dip: push * 0.06 };
    }
    case 'hammer': {
      const up = t < 0.6 ? ease(t / 0.6) : 1 - ease((t - 0.6) / 0.4);
      return { right: 0.7 + up * 1.3, left: 0.9, lean: 0.2, dip: 0 };
    }
  }
}
