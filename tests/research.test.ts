import { describe, expect, it } from 'vitest';
import { get } from '../src/sim/bag';
import { buildingIssue } from '../src/sim/alerts';
import { OPEN, type BuildingType } from '../src/sim/config';
import {
  advance,
  buildBlocker,
  cancelResearch,
  finishResearch,
  placeBuilding,
  researchBlocker,
  researchFinishCost,
  simulate,
  speedUp,
  startResearch,
  startUpgrade,
  stats,
  togglePause,
} from '../src/sim/game';
import { carryMax, labOf, powerSpeed, RESEARCH, researched, researchOf, TIER_MINUTES, type ResearchId } from '../src/sim/research';
import { buildRoad } from '../src/sim/roads';
import { deserialize, serialize } from '../src/sim/save';
import { createGame, hub, type Building, type GameState } from '../src/sim/state';

const T0 = 1_000_000;

/** A cleared map with a road along y = 50 under the Command Hub, and no new colonists arriving. */
function blank(): GameState {
  const s = createGame(1, T0);
  s.terrain.fill(OPEN);
  s.trees.fill(0);
  s.rocks.fill(0);
  s.stock = { planks: 200, stone: 200 };
  s.crystals = 10_000;
  s.spawnTimer = -1e9;
  expect(buildRoad(s, { x: 40, y: 50 }, { x: 62, y: 50 }).ok).toBe(true);
  return s;
}

function built(s: GameState, type: BuildingType, x: number, y: number): Building {
  const r = placeBuilding(s, type, x, y);
  expect(r).toMatchObject({ ok: true });
  expect(speedUp(s, r.id!)).toEqual({ ok: true });
  return s.buildings.find((b) => b.id === r.id)!;
}

function hubTo(s: GameState, level: number) {
  while (hub(s).level < level) {
    const stock = s.stock;
    s.stock = { planks: 100, stone: 100, ore: 50, lumenite: 50 };
    expect(startUpgrade(s, hub(s).id)).toEqual({ ok: true });
    expect(speedUp(s, hub(s).id)).toEqual({ ok: true });
    s.stock = stock;
  }
}

/** Command Hub 2 with a Research Lab on the road and its scientist settled inside. */
function withLab(): { s: GameState; lab: Building } {
  const s = blank();
  hubTo(s, 2);
  const lab = built(s, 'lab', 56, 51);
  simulate(s, 15);
  expect(lab.worker).toBeDefined();
  return { s, lab };
}

const runUntil = (s: GameState, done: () => boolean, limit: number) => {
  for (let t = 0; t < limit && !done(); t += 1) simulate(s, 1);
  return done();
};

describe('research', () => {
  it('the Research Lab unlocks at Command Hub 2, and tier 1 research with it', () => {
    const s = blank();
    expect(buildBlocker(s, 'lab')).toBe('Unlocks at Command Hub level 2');
    expect(researchBlocker(s, 'tools')).toBe('Unlocks with the Research Lab at Command Hub level 2');
    hubTo(s, 2);
    expect(researchBlocker(s, 'tools')).toBe('Build a Research Lab first');
    built(s, 'lab', 56, 51);
    expect(researchBlocker(s, 'tools')).toBeNull();
  });

  it('carriers bring the goods to the Lab, then the timer runs while the scientist is inside', () => {
    const { s, lab } = withLab();
    const before = { ...s.stock };
    expect(startResearch(s, 'tools')).toEqual({ ok: true });
    expect(runUntil(s, () => researchOf(s).active[0].started, 60)).toBe(true);
    expect(get(s.stock, 'planks')).toBeCloseTo(get(before, 'planks') - 8);
    expect(get(s.stock, 'stone')).toBeCloseTo(get(before, 'stone') - 4);
    expect(get(lab.inv, 'planks')).toBe(0);
    expect(researched(s, 'tools')).toBe(false);
    // Paused, the scientist leaves and the timer stops.
    togglePause(s, lab.id);
    const left = researchOf(s).active[0].left;
    simulate(s, 30);
    expect(researchOf(s).active[0].left).toBe(left);
    togglePause(s, lab.id);
    // Tier 1 takes two minutes.
    expect(runUntil(s, () => researched(s, 'tools'), TIER_MINUTES[0] * 60 + 30)).toBe(true);
    expect(researchOf(s).active).toEqual([]);
  });

  it('needs the research before it, the right Command Hub level, and a free Lab slot', () => {
    const { s } = withLab();
    expect(researchBlocker(s, 'extraction')).toBe('Research Hand Tools first');
    s.research = { done: ['tools', 'extraction'], active: [] };
    expect(researchBlocker(s, 'smelting')).toBe('Needs Command Hub level 3');
    expect(researchBlocker(s, 'shuttle')).toBe('Raids are coming soon');
    expect(researchBlocker(s, 'survey')).toBe('Terraforming is coming soon');
    expect(startResearch(s, 'grading')).toEqual({ ok: true });
    expect(researchBlocker(s, 'solar1')).toBe('The Lab is busy. A second slot opens at Command Hub level 6');
    expect(researchBlocker(s, 'grading')).toBe('Already underway');
    expect(researchBlocker(s, 'tools')).toBe('Already researched');
  });

  it('crystals finish research at once, taking any goods not at the Lab yet from storage', () => {
    const { s } = withLab();
    const before = { ...s.stock };
    const crystals = s.crystals;
    expect(startResearch(s, 'tools')).toEqual({ ok: true });
    expect(researchFinishCost(s, 'tools')).toBe(1);
    expect(finishResearch(s, 'tools')).toEqual({ ok: true });
    expect(researched(s, 'tools')).toBe(true);
    expect(s.crystals).toBe(crystals - 1);
    // Any goods already carried in come back to storage, so the project costs exactly its price.
    simulate(s, 30);
    expect(get(s.stock, 'planks')).toBeCloseTo(get(before, 'planks') - 8);
    expect(get(s.stock, 'stone')).toBeCloseTo(get(before, 'stone') - 4);
  });

  it('costs about 100 crystals for a day left, and less per hour for longer waits', () => {
    const { s } = withLab();
    const cost = (sec: number) => {
      s.research = { done: [], active: [{ id: 'pipes', started: true, left: sec }] };
      return researchFinishCost(s, 'pipes');
    };
    expect(cost(86_400)).toBe(100);
    expect(cost(7 * 86_400)).toBe(475);
    expect(cost(3600)).toBe(8);
    // A better Lab gets through the time faster, so finishing costs less.
    labOf(s)!.level = 3;
    expect(cost(86_400)).toBe(87);
  });

  it('cancelling gives every good back, even goods still on their way', () => {
    const { s, lab } = withLab();
    const before = { ...s.stock };
    expect(startResearch(s, 'tools')).toEqual({ ok: true });
    simulate(s, 3);
    expect(cancelResearch(s, 'tools')).toEqual({ ok: true });
    simulate(s, 40);
    expect(get(s.stock, 'planks')).toBeCloseTo(get(before, 'planks'));
    expect(get(s.stock, 'stone')).toBeCloseTo(get(before, 'stone'));
    expect(get(lab.inv, 'planks') + get(lab.inv, 'stone')).toBe(0);

    expect(startResearch(s, 'tools')).toEqual({ ok: true });
    expect(runUntil(s, () => researchOf(s).active[0].started, 60)).toBe(true);
    expect(cancelResearch(s, 'tools')).toEqual({ ok: true });
    expect(get(s.stock, 'planks')).toBeCloseTo(get(before, 'planks'));
  });

  it('keeps running while the game is closed', () => {
    const { s } = withLab();
    expect(startResearch(s, 'tools')).toEqual({ ok: true });
    expect(runUntil(s, () => researchOf(s).active[0].started, 60)).toBe(true);
    // Pretend it's a long project with half an hour to go, then close the game for an hour.
    researchOf(s).active[0].left = 1800;
    advance(s, s.time + 3600_000);
    expect(researched(s, 'tools')).toBe(true);
  });

  it('survives a save, and colonies saved before research load with nothing researched', () => {
    const { s } = withLab();
    s.research = { done: ['tools'], active: [{ id: 'extraction', started: true, left: 100 }] };
    const back = deserialize(serialize(s))!;
    expect(back.research).toEqual(s.research);
    const old = JSON.parse(serialize(s));
    delete old.research;
    const loaded = deserialize(JSON.stringify(old))!;
    expect(researched(loaded, 'tools')).toBe(false);
    expect(researchBlocker(loaded, 'tools')).toBeNull();
  });

  it('every project in reach of the Command Hub today does something, or says it is coming soon', () => {
    const ids = new Set(RESEARCH.map((r) => r.id));
    for (const r of RESEARCH) for (const n of r.needs) expect(ids.has(n), `${r.id} needs ${n}`).toBe(true);
    // Each branch has at most one project per tier, and tiers 1 to 3 are full where the branch is playable.
    for (const r of RESEARCH) expect(RESEARCH.filter((o) => o.branch === r.branch && o.tier === r.tier)).toHaveLength(1);
    const reachable: ResearchId[] = ['grading', 'straps', 'racks', 'tools', 'extraction', 'smelting', 'solar1', 'batteries', 'solar2', 'habs', 'hydroponics', 'recycling'];
    expect(RESEARCH.filter((r) => r.tier <= 3 && !['terraforming', 'fleet'].includes(r.branch)).map((r) => r.id).sort()).toEqual([...reachable].sort());
  });
});

describe('research effects', () => {
  it('Load Straps lets carriers take 4 goods a trip', () => {
    const s = blank();
    expect(carryMax(s)).toBe(3);
    s.research = { done: ['straps'], active: [] };
    expect(carryMax(s)).toBe(4);
  });

  it('Depot Racks, Pressure Habs and Solar research raise storage, housing and power', () => {
    const s = blank();
    hubTo(s, 2);
    built(s, 'habitat', 52, 51);
    built(s, 'solar', 56, 51);
    const st = stats(s);
    s.research = { done: ['racks', 'habs', 'solar1'], active: [] };
    const after = stats(s);
    expect(after.storageCap).toBe(Math.floor(st.storageCap * 1.25));
    expect(after.popCap).toBe(st.popCap + 2);
    expect(after.powerGen).toBe(st.powerGen - 8 + 9);
    s.research.done.push('solar2');
    expect(stats(s).powerGen).toBe(st.powerGen - 8 + 12);
  });

  it('Batteries halve the slowdown from a power shortfall', () => {
    const s = blank();
    expect(powerSpeed(s, 0.5)).toBe(0.5);
    s.research = { done: ['batteries'], active: [] };
    expect(powerSpeed(s, 0.5)).toBe(0.75);
    expect(powerSpeed(s, 1)).toBe(1);
  });

  it('Hydroponics and Water Recycling make farms grow more food', () => {
    const grow = (done: ResearchId[]) => {
      const s = blank();
      hubTo(s, 2);
      built(s, 'solar', 52, 51);
      s.research = { done, active: [] };
      const farm = built(s, 'farm', 56, 51);
      s.stock = { water: 100 };
      simulate(s, 200);
      expect(farm.worker).toBeDefined();
      return get(s.made, 'food');
    };
    const plain = grow([]);
    const hydro = grow(['hydroponics']);
    const both = grow(['hydroponics', 'recycling']);
    expect(plain).toBeGreaterThan(0);
    expect(hydro).toBeGreaterThan(plain);
    expect(both).toBeGreaterThan(hydro * 1.3);
  });

  it('Hand Tools make stone cutters quicker', () => {
    const cut = (done: ResearchId[]) => {
      const s = blank();
      s.research = { done, active: [] };
      for (let y = 46; y < 56; y++) for (let x = 60; x < 64; x++) if (y !== 50) s.rocks[y * s.size + x] = 20;
      built(s, 'quarry', 57, 51);
      // Leave storage room for the stone.
      s.stock = {};
      simulate(s, 240);
      return get(s.made, 'stone');
    };
    expect(cut(['tools'])).toBeGreaterThan(cut([]));
  });

  it('a Lab waiting on goods nobody has says so, and an idle Lab asks for research', () => {
    const { s, lab } = withLab();
    expect(buildingIssue(s, lab)).toEqual({ text: 'Pick research', wait: true });
    s.stock = {};
    expect(startResearch(s, 'tools')).toEqual({ ok: true });
    expect(buildingIssue(s, lab)).toEqual({ text: 'Needs planks', wait: true });
  });
});
