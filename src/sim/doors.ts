import { BUILDING_SCALE, TILE } from '../render/scale';
import { BUILDINGS, type BuildingType } from './config';
import { occupancy } from './rules';
import type { Building, GameState, Point, Waypoint } from './state';

// Where each building's door is, and how colonists get to it without walking through walls.

/**
 * A door on a building model, in model units (TILE to a tile, before BUILDING_SCALE). `side` turns the
 * building's front (+z) to the face the door is on: 0 for the front, π/2 the right, π the back, -π/2 the left.
 * `x` and `z` are across and out along that face, as if it were the front.
 */
export interface DoorSpot {
  x: number;
  z: number;
  side: number;
}

const SIDES = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
const front = (x: number, z: number): DoorSpot[] => [{ x, z, side: 0 }];

/** Where the silos of a Storage Depot stand at each level, [x, z]. */
export function depotSilos(level: number): [number, number][] {
  if (level <= 1) return [[0, 0]];
  if (level === 2)
    return [
      [-0.9, 0],
      [0.9, 0],
    ];
  return [
    [-1, -0.6],
    [1, -0.6],
    [0, 1],
  ];
}

/** Silo radius, less a little so the door sits on the curve. */
const SILO_DOOR = 0.72;

/**
 * Where each model's doors are drawn. The models put their doors here, and colonists walk to them.
 * Storage (the Command Hub and depots) has a door on every side, so colonists can cut through it.
 */
const DOORS: Partial<Record<BuildingType, (level: number) => DoorSpot[]>> = {
  hub: () => SIDES.map((side) => ({ x: 0, z: 2.4, side })),
  habitat: (level) => (level <= 1 ? front(0, 1.655) : front(0.2, 1.2)),
  // On each side, in the silo that stands furthest out that way.
  depot: (level) =>
    SIDES.map((side) => {
      const cos = Math.cos(side);
      const sin = Math.sin(side);
      const out = depotSilos(level).map(([x, z]) => ({ x: x * cos - z * sin, z: x * sin + z * cos }));
      const silo = out.reduce((a, b) => (b.z > a.z + 1e-6 ? b : a));
      return { x: silo.x, z: silo.z + SILO_DOOR, side };
    }),
  lumber: () => front(-0.5, 0.35),
  quarry: () => front(-0.9, -0.2),
  sawmill: () => front(-1.2, 0.4),
  forester: () => front(1.0, -0.45),
  icedrill: () => front(-1.05, 1.4),
  farm: () => front(-1.05, 1.6),
  mine: () => front(-1.3, 1.45),
  extractor: () => front(1.3, 1.65),
  smelter: () => front(0.95, 0.85),
  fabricator: () => front(0.85, 0.8),
  lab: () => front(-0.7, 0.8),
};

/** The doors a building type's model has at a level. None for solar arrays and beacons. */
export const doorSpots = (type: BuildingType, level: number): DoorSpot[] => DOORS[type]?.(Math.max(1, level)) ?? [];

/**
 * Which way a building's front (where its door is) should face: the side with the most road beside it,
 * since that's where colonists come and go. Without a road it faces the Command Hub.
 * Returned as a turn about the vertical axis; models are built facing +z (south on the map).
 */
export function facing(s: GameState, x: number, y: number, n: number): number {
  const road = (tx: number, ty: number) => (tx >= 0 && ty >= 0 && tx < s.size && ty < s.size && s.roads[ty * s.size + tx] ? 1 : 0);
  // North first: on ties, the front faces the default camera.
  const sides = [
    { turn: Math.PI, dx: 0, dy: -1, roads: 0 },
    { turn: Math.PI / 2, dx: 1, dy: 0, roads: 0 },
    { turn: -Math.PI / 2, dx: -1, dy: 0, roads: 0 },
    { turn: 0, dx: 0, dy: 1, roads: 0 },
  ];
  for (let i = 0; i < n; i++) {
    sides[0].roads += road(x + i, y - 1);
    sides[1].roads += road(x + n, y + i);
    sides[2].roads += road(x - 1, y + i);
    sides[3].roads += road(x + i, y + n);
  }
  let best = sides[0];
  for (const side of sides) if (side.roads > best.roads) best = side;
  if (best.roads > 0) return best.turn;
  const h = s.buildings.find((b) => b.type === 'hub');
  if (!h) return Math.PI;
  const hx = h.x + 1.5 - (x + n / 2);
  const hy = h.y + 1.5 - (y + n / 2);
  if (Math.abs(hx) < 0.01 && Math.abs(hy) < 0.01) return Math.PI;
  if (Math.abs(hx) > Math.abs(hy)) return hx > 0 ? Math.PI / 2 : -Math.PI / 2;
  return hy > 0 ? 0 : Math.PI;
}

/** A door as colonists use it: the doorway, the spot just outside it, and the way between. */
export interface Door {
  /** In the doorway, where colonists go in and come out. */
  door: Point;
  /**
   * Just outside, half a tile out from the building: in line with the road tiles beside it. If another
   * building stands right in front of the door, it's the nearest clear spot along that side.
   */
  porch: Point;
  /**
   * Turns on the way from the porch to the door: none when the porch is straight out in front, or,
   * when it had to move along the side, in at the porch and along the front edge to the door.
   */
  approach: Point[];
}

/** How far inside its edge a colonist walks along the front of a building to a door with a wall in front. */
const SQUEEZE = 0.12;

/** A building's doors on the map, front door first. */
export function doors(s: GameState, b: Building): Door[] {
  const n = BUILDINGS[b.type].size;
  const turn = facing(s, b.x, b.y, n);
  const k = BUILDING_SCALE.xz / TILE;
  const spots = doorSpots(b.type, b.level);
  // Buildings without a drawn door are entered at the middle of their front.
  const list = spots.length ? spots.map((d) => ({ x: d.x * k, z: d.z * k, side: d.side })) : [{ x: 0, z: n / 2 - 0.1, side: 0 }];
  // A point given across (x) and out (z) from the building's centre, on a face turned `side` from the front.
  const at = (x: number, z: number, side: number): Point => {
    const cos = Math.cos(turn + side);
    const sin = Math.sin(turn + side);
    return { x: b.x + n / 2 + x * cos + z * sin, y: b.y + n / 2 - x * sin + z * cos };
  };
  const occ = occupancy(s);
  const blocked = (p: Point) => under(s, occ, p.x, p.y) !== 0;
  return list.map((d) => {
    const door = at(d.x, d.z, d.side);
    const porch = at(d.x, n / 2 + 0.5, d.side);
    if (!blocked(porch)) return { door, porch, approach: [] };
    // Another building stands right in front: come in from the nearest clear tile along that side,
    // and along the front edge to the door.
    let best: Door | undefined;
    let near = Infinity;
    for (let i = 0; i < n; i++) {
      const across = i - n / 2 + 0.5;
      const p = at(across, n / 2 + 0.5, d.side);
      if (blocked(p) || Math.abs(across - d.x) >= near) continue;
      near = Math.abs(across - d.x);
      best = { door, porch: p, approach: [at(across, n / 2 - SQUEEZE, d.side), at(d.x, n / 2 - SQUEEZE, d.side)] };
    }
    return best ?? { door, porch, approach: [] };
  });
}

/**
 * The door whose porch is nearest a point (or the front door). A door that opens straight onto
 * another building is skipped, unless every door does.
 */
export function nearestDoor(s: GameState, b: Building, p?: Point): Door {
  const occ = occupancy(s);
  const all = doors(s, b);
  const open = all.filter((d) => !under(s, occ, d.porch.x, d.porch.y));
  const list = open.length ? open : all;
  if (!p) return list[0];
  return list.reduce((a, d) => (Math.hypot(d.porch.x - p.x, d.porch.y - p.y) < Math.hypot(a.porch.x - p.x, a.porch.y - p.y) - 1e-9 ? d : a));
}

/** From a door out to its porch. */
export const stepOut = (d: Door): Point[] => [d.door, ...[...d.approach].reverse(), d.porch];
/** From a door's porch in to the doorway. */
export const stepIn = (d: Door): Point[] => [d.porch, ...d.approach, d.door];

/** Out through the door nearest `to`, then round anything in the way towards it (`to` not included). */
export function wayOut(s: GameState, b: Building, to: Point): Point[] {
  const d = nearestDoor(s, b, to);
  return [...stepOut(d), ...around(s, d.porch, to)];
}

/** From `from`, round anything in the way to the building's nearest door, and in. */
export function wayIn(s: GameState, b: Building, from: Point): Point[] {
  const d = nearestDoor(s, b, from);
  return [...around(s, from, d.porch), ...stepIn(d)];
}

/**
 * Crossing a building with doors on several sides (the Command Hub, depots) from road point `a` to road
 * point `b`: in by the door nearest `a`, out of sight across the inside, and out by the door nearest `b`.
 * If one door serves both, round the outside instead. Neither end is included.
 */
export function through(s: GameState, j: Building, a: Point, b: Point): Waypoint[] {
  const ina = nearestDoor(s, j, a);
  const outb = nearestDoor(s, j, b);
  if (Math.hypot(ina.door.x - outb.door.x, ina.door.y - outb.door.y) < 1e-6) return around(s, a, b);
  const [, ...out] = stepOut(outb);
  return [...around(s, a, ina.porch), ...stepIn(ina), { ...outb.door, indoors: true }, ...out, ...around(s, outb.porch, b)];
}

// ---------- walking round buildings ----------

/** How far a colonist keeps from a wall, in tiles. */
const CLEARANCE = 0.2;
/** Give up looking for a way round after this many tiles, and walk straight. */
const SEARCH_LIMIT = 6000;

/** The building whose footprint a point is in, or 0. */
function under(s: GameState, occ: Int32Array, x: number, y: number) {
  const tx = Math.floor(x);
  const ty = Math.floor(y);
  if (tx < 0 || ty < 0 || tx >= s.size || ty >= s.size) return 0;
  return occ[ty * s.size + tx];
}

/** Can a colonist walk straight from a to b without brushing a building (other than those in `ok`)? */
function clear(s: GameState, occ: Int32Array, a: Point, b: Point, ok: number[]): boolean {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.max(1, Math.ceil(len / 0.1));
  for (let i = 0; i <= steps; i++) {
    const x = a.x + ((b.x - a.x) * i) / steps;
    const y = a.y + ((b.y - a.y) * i) / steps;
    for (const [ox, oy] of [
      [-CLEARANCE, -CLEARANCE],
      [CLEARANCE, -CLEARANCE],
      [-CLEARANCE, CLEARANCE],
      [CLEARANCE, CLEARANCE],
    ]) {
      const id = under(s, occ, x + ox, y + oy);
      if (id && !ok.includes(id)) return false;
    }
  }
  return true;
}

/**
 * The corners of a walk from `from` to `to` that goes round buildings rather than through them
 * (neither end included; empty when the straight line is clear). Buildings either end stands in are
 * ignored, so a colonist can always get out of one, or into one.
 */
export function around(s: GameState, from: Point, to: Point): Point[] {
  const occ = occupancy(s);
  const ok = [under(s, occ, from.x, from.y), under(s, occ, to.x, to.y)].filter((id) => id !== 0);
  if (clear(s, occ, from, to, ok)) return [];
  const tiles = search(s, occ, from, to, ok);
  if (!tiles) return [];
  // Pull the path tight: from each corner, head for the furthest point still in plain sight.
  const pts: Point[] = [...tiles.map((t) => ({ x: (t % s.size) + 0.5, y: Math.floor(t / s.size) + 0.5 })), to];
  const out: Point[] = [];
  let at = from;
  let i = 0;
  while (i < pts.length - 1) {
    let j = pts.length - 1;
    while (j > i && !clear(s, occ, at, pts[j], ok)) j--;
    if (j === pts.length - 1) break;
    out.push(pts[j]);
    at = pts[j];
    i = j + 1;
  }
  return out;
}

const STEPS = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
] as const;

/** A* over the tiles, round building footprints. The tiles in between the two ends, or null. */
function search(s: GameState, occ: Int32Array, from: Point, to: Point, ok: number[]): number[] | null {
  const n = s.size;
  const inMap = (x: number, y: number) => x >= 0 && y >= 0 && x < n && y < n;
  const sx = Math.min(n - 1, Math.max(0, Math.floor(from.x)));
  const sy = Math.min(n - 1, Math.max(0, Math.floor(from.y)));
  const gx = Math.min(n - 1, Math.max(0, Math.floor(to.x)));
  const gy = Math.min(n - 1, Math.max(0, Math.floor(to.y)));
  const start = sy * n + sx;
  const goal = gy * n + gx;
  if (start === goal) return [];
  const free = (x: number, y: number) => {
    const id = occ[y * n + x];
    return !id || ok.includes(id);
  };
  const h = (x: number, y: number) => {
    const dx = Math.abs(x - gx);
    const dy = Math.abs(y - gy);
    return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
  };
  const cost = new Map<number, number>([[start, 0]]);
  const prev = new Map<number, number>();
  const heap = new Heap();
  heap.push(start, h(sx, sy));
  let seen = 0;
  while (heap.size) {
    const cur = heap.pop();
    if (cur === goal) {
      const tiles: number[] = [];
      for (let t = prev.get(goal)!; t !== start; t = prev.get(t)!) tiles.push(t);
      return tiles.reverse();
    }
    if (++seen > SEARCH_LIMIT) return null;
    const cx = cur % n;
    const cy = (cur - cx) / n;
    const base = cost.get(cur)!;
    for (const [dx, dy, step] of STEPS) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!inMap(nx, ny) || !free(nx, ny)) continue;
      // No cutting a building's corner.
      if (dx && dy && (!free(cx + dx, cy) || !free(cx, cy + dy))) continue;
      const ni = ny * n + nx;
      const c = base + step;
      if (c >= (cost.get(ni) ?? Infinity)) continue;
      cost.set(ni, c);
      prev.set(ni, cur);
      heap.push(ni, c + h(nx, ny));
    }
  }
  return null;
}

/** A small binary min-heap of tiles by score. */
class Heap {
  private items: number[] = [];
  private scores: number[] = [];

  get size() {
    return this.items.length;
  }

  push(item: number, score: number) {
    const { items, scores } = this;
    let i = items.length;
    items.push(item);
    scores.push(score);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (scores[p] <= score) break;
      items[i] = items[p];
      scores[i] = scores[p];
      i = p;
    }
    items[i] = item;
    scores[i] = score;
  }

  pop(): number {
    const { items, scores } = this;
    const top = items[0];
    const item = items.pop()!;
    const score = scores.pop()!;
    if (items.length) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= items.length) break;
        const r = l + 1;
        const c = r < items.length && scores[r] < scores[l] ? r : l;
        if (scores[c] >= score) break;
        items[i] = items[c];
        scores[i] = scores[c];
        i = c;
      }
      items[i] = item;
      scores[i] = score;
    }
    return top;
  }
}
