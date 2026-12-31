import { describe, expect, it } from 'vitest';
import { CONFIG, OPEN, type BuildingType } from '../src/sim/config';
import { buildingIssue, IssueWatch } from '../src/sim/alerts';
import { buildingStatus, placeBuilding, simulate, speedUp, startUpgrade } from '../src/sim/game';
import { buildRoad } from '../src/sim/roads';
import { createGame, hub, type Building, type GameState } from '../src/sim/state';
import { goalList, showGoals } from '../src/ui/hud';

const T0 = 1_000_000;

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
  expect(r.ok).toBe(true);
  expect(speedUp(s, r.id!)).toEqual({ ok: true });
  return s.buildings.find((b) => b.id === r.id)!;
}

/** A staffed sawmill with its worker settled inside and nothing else going on. */
function staffedMill(s: GameState) {
  const mill = built(s, 'sawmill', 56, 51);
  s.stock = {};
  simulate(s, 20);
  expect(mill.worker).toBeDefined();
  for (const c of s.colonists) if (c.job?.kind === 'haul') c.job = undefined;
  mill.incoming = {};
  mill.outReserved = {};
  return mill;
}

describe('building labels', () => {
  it("don't say a building needs carriers while one is on the way to collect", () => {
    const s = blank();
    const mill = staffedMill(s);
    mill.out = { planks: CONFIG.outCap };
    expect(buildingIssue(s, mill)).toEqual({ text: 'Needs carriers', wait: true });
    expect(buildingStatus(s, mill).join()).toContain('waiting for carriers');
    mill.outReserved = { planks: CONFIG.carryMax };
    expect(buildingIssue(s, mill)).toBeNull();
    expect(buildingStatus(s, mill).join()).not.toContain('carriers');
  });

  it("don't say a building needs goods that are already being carried in", () => {
    const s = blank();
    const mill = staffedMill(s);
    mill.inv = {};
    expect(buildingIssue(s, mill)).toEqual({ text: 'Needs timber', wait: true });
    expect(buildingStatus(s, mill).join()).toContain('Waiting for timber');
    mill.incoming = { timber: CONFIG.carryMax };
    expect(buildingIssue(s, mill)).toBeNull();
    expect(buildingStatus(s, mill).join()).not.toContain('Waiting for timber');
  });

  it('only pop up once a building has been waiting 20 seconds', () => {
    const s = blank();
    const mill = staffedMill(s);
    mill.inv = {};
    const watch = new IssueWatch();
    const at = (sec: number) => watch.update(s, T0 + sec * 1000).get(mill.id)?.text;
    expect(at(0)).toBeUndefined();
    expect(at(CONFIG.alertDelaySec - 1)).toBeUndefined();
    expect(at(CONFIG.alertDelaySec)).toBe('Needs timber');
    // Timber arrives, then runs out again: the wait starts over.
    mill.inv = { timber: 3 };
    expect(at(CONFIG.alertDelaySec + 5)).toBeUndefined();
    mill.inv = {};
    expect(at(CONFIG.alertDelaySec + 6)).toBeUndefined();
    expect(at(2 * CONFIG.alertDelaySec + 6)).toBe('Needs timber');
  });

  it("show straight away when it's the player's to fix", () => {
    const s = blank();
    const mill = staffedMill(s);
    mill.paused = true;
    const watch = new IssueWatch();
    expect(watch.update(s, T0).get(mill.id)?.text).toBe('Paused');
    s.stock = { planks: 50, stone: 50 };
    const far = built(s, 'solar', 40, 40);
    expect(watch.update(s, T0).get(far.id)?.text).toBe('Needs road');
  });
});

describe('goals', () => {
  it('walk a new player through Command Hub 3 and their first research, then step aside', () => {
    const s = blank();
    expect(showGoals(s)).toBe(true);
    expect(goalList(s)[goalList(s).length - 1][0]).toBe('Start your first tier 3 research');
    for (let level = 2; level <= 3; level++) {
      s.stock = { planks: 100, stone: 100, ore: 50, lumenite: 50 };
      startUpgrade(s, hub(s).id);
      speedUp(s, hub(s).id);
      // Reaching Command Hub 3 no longer ends the goals: the research ones are still to do.
      expect(showGoals(s)).toBe(true);
    }
    const research = (text: string) => goalList(s).find(([t]) => t.startsWith(text))![1];
    s.stock = { planks: 100, stone: 100 };
    built(s, 'lab', 56, 51);
    expect(research('Build a Research Lab')).toBe(true);
    expect(research('Research Hand Tools')).toBe(false);
    s.research = { done: ['tools', 'extraction'], active: [{ id: 'smelting', started: false, left: 360 }] };
    expect(research('Research Hand Tools')).toBe(true);
    expect(research('Research Extraction')).toBe(true);
    expect(research('Start your first tier 3 research')).toBe(true);
    // Once every goal is done, the checklist steps aside.
    expect(showGoals(s)).toBe(goalList(s).some(([, done]) => !done));
  });
});
