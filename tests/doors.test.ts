import { describe, expect, it } from 'vitest';
import { BUILDINGS, OPEN, type BuildingType } from '../src/sim/config';
import { around, doors, doorSpots, stepIn } from '../src/sim/doors';
import { placeBuilding, simulate, speedUp, startUpgrade } from '../src/sim/game';
import { routeTo } from '../src/sim/path';
import { buildRoad, connectRoad } from '../src/sim/roads';
import { createGame, hub, type Building, type Colonist, type GameState, type Point } from '../src/sim/state';

const T0 = 1_000_000;

function blank(): GameState {
  const s = createGame(1, T0);
  s.terrain.fill(OPEN);
  s.trees.fill(0);
  s.rocks.fill(0);
  s.stock = { planks: 400, stone: 400 };
  s.crystals = 100_000;
  return s;
}

function built(s: GameState, type: BuildingType, x: number, y: number): Building {
  const r = placeBuilding(s, type, x, y);
  expect(r).toMatchObject({ ok: true });
  expect(speedUp(s, r.id!)).toEqual({ ok: true });
  return s.buildings.find((b) => b.id === r.id)!;
}

const inFootprint = (b: Building, p: Point, margin = 0.05) => {
  const n = BUILDINGS[b.type].size;
  return p.x > b.x + margin && p.x < b.x + n - margin && p.y > b.y + margin && p.y < b.y + n - margin;
};

function distToSegment(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

/** Is a colonist we can see standing inside a building anywhere other than in a doorway? */
function inWall(s: GameState, c: Colonist): Building | undefined {
  if (c.inside != null || c.path[0]?.indoors) return undefined;
  const onWayIn = (b: Building) =>
    doors(s, b).some((d) => {
      const way = stepIn(d);
      return way.slice(1).some((p, i) => distToSegment(c, way[i], p) < 0.05);
    });
  return s.buildings.find((b) => inFootprint(b, c) && !onWayIn(b));
}

describe('doors', () => {
  it('every enterable building has a door on the side facing its road', () => {
    for (const type of Object.keys(BUILDINGS) as BuildingType[]) {
      if (type === 'hub' || !doorSpots(type, 1).length) continue;
      const s = blank();
      const n = BUILDINGS[type].size;
      // A road along the north side, so the front faces north.
      expect(buildRoad(s, { x: 40, y: 50 }, { x: 62, y: 50 }).ok).toBe(true);
      const at = { x: 56, y: 51 };
      const r = placeBuilding(s, type, at.x, at.y);
      if (!r.ok) continue; // drills and mines need a deposit
      const site = s.buildings.find((o) => o.id === r.id)!;
      site.level = 1;
      site.site = undefined;
      const [front] = doors(s, site);
      expect(front.porch.y, type).toBeCloseTo(at.y - 0.5);
      expect(front.door.y, type).toBeGreaterThan(at.y);
      expect(front.door.y, type).toBeLessThan(at.y + n);
      expect(front.door.x, type).toBeGreaterThan(at.x);
      expect(front.door.x, type).toBeLessThan(at.x + n);
    }
  });

  it('the Command Hub has a door on every side', () => {
    const s = blank();
    const h = s.buildings.find((b) => b.type === 'hub')!;
    const sides = doors(s, h).map((d) => `${Math.round(d.porch.x - (h.x + 1.5))},${Math.round(d.porch.y - (h.y + 1.5))}`);
    expect(sides.sort()).toEqual(['-2,0', '0,-2', '0,2', '2,0']);
  });

  it('walks go round buildings, not through them', () => {
    const s = blank();
    const b = built(s, 'sawmill', 56, 51);
    const from = { x: 55.5, y: 52 };
    const to = { x: 58.5, y: 52 };
    const pts = [from, ...around(s, from, to), to];
    expect(pts.length).toBeGreaterThan(2);
    for (let i = 1; i < pts.length; i++) {
      for (let k = 0; k <= 20; k++) {
        const p = { x: pts[i - 1].x + ((pts[i].x - pts[i - 1].x) * k) / 20, y: pts[i - 1].y + ((pts[i].y - pts[i - 1].y) * k) / 20 };
        expect(inFootprint(b, p, 0)).toBe(false);
      }
    }
  });

  it('colonists cut through the Command Hub, in one door and out of another', () => {
    const s = blank();
    // A road off the Hub's south side, and a habitat off its west side.
    expect(buildRoad(s, { x: 48, y: 50 }, { x: 48, y: 56 }).ok).toBe(true);
    const west = built(s, 'habitat', 42, 46);
    expect(connectRoad(s, west.id).ok).toBe(true);
    // A colonist out on the south road, heading for the habitat.
    const c = s.colonists[0];
    c.inside = undefined;
    c.tile = 54 * s.size + 48;
    c.x = 48.5;
    c.y = 54.5;
    const path = routeTo(s, c, west, 'inside')!;
    const hub = s.buildings.find((b) => b.type === 'hub')!;
    const [south, , westDoor] = ['0,2', '2,0', '-2,0'].map((k) => doors(s, hub).find((d) => `${Math.round(d.porch.x - 48.5)},${Math.round(d.porch.y - 48.5)}` === k)!);
    const i = path.findIndex((p) => p.indoors);
    expect(i).toBeGreaterThan(0);
    expect(path[i - 1]).toMatchObject(south.door);
    expect(path[i]).toMatchObject(westDoor.door);
    expect(path[i + 1]).toMatchObject(westDoor.porch);
  });

  it('colonists go in and out by the doors, and never walk through a wall', () => {
    const s = blank();
    for (let level = 2; level <= 3; level++) {
      s.stock = { planks: 400, stone: 400, ore: 100, lumenite: 100 };
      expect(startUpgrade(s, hub(s).id).ok).toBe(true);
      expect(speedUp(s, hub(s).id)).toEqual({ ok: true });
    }
    // A main road south of the Command Hub, joined to its south side.
    expect(buildRoad(s, { x: 40, y: 52 }, { x: 62, y: 52 }).ok).toBe(true);
    expect(buildRoad(s, { x: 48, y: 50 }, { x: 48, y: 51 }).ok).toBe(true);
    // Building sites on roads off the Hub's other sides, so carriers cut through it.
    for (const [type, x, y] of [
      ['sawmill', 42, 46],
      ['quarry', 53, 46],
    ] as const) {
      const r = placeBuilding(s, type, x, y);
      expect(r.ok).toBe(true);
      expect(connectRoad(s, r.id!).ok).toBe(true);
    }
    built(s, 'lumber', 44, 53);
    built(s, 'forester', 47, 53);
    built(s, 'lumber', 50, 53);
    built(s, 'quarry', 53, 53);
    built(s, 'sawmill', 56, 53);
    built(s, 'depot', 58, 50);
    // Right up against the Hub's east side, so its east door opens onto a wall and can't be used.
    built(s, 'habitat', 50, 48);
    // Trees and rocks behind them, so the workers walk round.
    for (let x = 42; x < 52; x += 2) s.trees[57 * s.size + x] = 100;
    for (let x = 52; x < 56; x++) s.rocks[57 * s.size + x] = 20;
    s.natureRev++;
    let crossings = 0;
    for (let t = 0; t < 400; t += 0.25) {
      simulate(s, 0.25);
      for (const c of s.colonists) {
        const wall = inWall(s, c);
        expect(wall && `${wall.type} at ${wall.x},${wall.y} has colonist ${c.id} (${c.job?.kind}) at ${c.x.toFixed(2)},${c.y.toFixed(2)}`).toBeFalsy();
        if (c.path[0]?.indoors) crossings++;
      }
    }
    expect(crossings).toBeGreaterThan(0);
    expect(s.buildings.filter((b) => b.site)).toEqual([]);
    expect(s.made.timber ?? 0).toBeGreaterThan(0);
    expect(s.made.stone ?? 0).toBeGreaterThan(0);
  });
});
