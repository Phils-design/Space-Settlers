import { describe, expect, it } from 'vitest';
import { LOOKS } from '../src/render/biomes';
import { BIOME_IDS, BIOMES, DEFAULT_BIOME, biomeOf, randomBiome } from '../src/sim/biomes';
import { FERRITE, ICE, LUMENITE } from '../src/sim/config';
import { tileInfo } from '../src/sim/inspect';
import { deserialize, serialize } from '../src/sim/save';
import { createGame, hub, type GameState } from '../src/sim/state';

/** A short fingerprint of a map's terrain, trees and rocks. */
function fingerprint(s: GameState) {
  let h = 0x811c9dc5;
  for (const v of [...s.terrain, ...s.trees, ...s.rocks]) {
    h ^= v & 0xff;
    h = Math.imul(h, 16777619);
    h ^= (v >>> 8) & 0xff;
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

const count = (a: number[]) => a.filter((v) => v > 0).length;

describe('biomes', () => {
  it('leaves the original maps exactly as they were', () => {
    // Taken from the map generator before biomes existed. The first colony on a device uses seed 1.
    expect(fingerprint(createGame(1, 0))).toBe('2faa1d35');
    expect(fingerprint(createGame(1234, 0))).toBe('1c39a149');
    expect(createGame(1, 0).biome).toBe(DEFAULT_BIOME);
  });

  it('gives each planet its own layout from the same seed', () => {
    const maps = BIOME_IDS.map((b) => fingerprint(createGame(5, 0, b)));
    expect(new Set(maps).size).toBe(BIOME_IDS.length);
  });

  it('gives every planet the same start near the Command Hub', () => {
    for (const biome of BIOME_IDS) {
      for (const seed of [2, 77, 4242]) {
        const s = createGame(seed, 0, biome);
        const h = hub(s);
        const near = (i: number) => Math.hypot((i % s.size) + 0.5 - (h.x + 1.5), Math.floor(i / s.size) + 0.5 - (h.y + 1.5)) < 17;
        const nearby = (pred: (i: number) => boolean) => s.terrain.some((_, i) => near(i) && pred(i));
        const what = `${biome}, seed ${seed}`;
        expect(nearby((i) => s.trees[i] > 0), what).toBe(true);
        expect(nearby((i) => s.rocks[i] > 0), what).toBe(true);
        for (const t of [ICE, LUMENITE, FERRITE]) expect(nearby((i) => s.terrain[i] === t), `${what}, deposit ${t}`).toBe(true);
      }
    }
  });

  it('keeps about the same amount of wood and stone on every planet', () => {
    const totals = (biome: (typeof BIOME_IDS)[number]) => {
      let trees = 0;
      let rocks = 0;
      for (let seed = 2; seed < 22; seed++) {
        const s = createGame(seed, 0, biome);
        trees += count(s.trees);
        rocks += count(s.rocks);
      }
      return { trees, rocks };
    };
    const base = totals(DEFAULT_BIOME);
    for (const biome of BIOME_IDS) {
      const t = totals(biome);
      expect(t.trees / base.trees, `${biome} trees`).toBeGreaterThan(0.8);
      expect(t.trees / base.trees, `${biome} trees`).toBeLessThan(1.3);
      expect(t.rocks / base.rocks, `${biome} rocks`).toBeGreaterThan(0.8);
      expect(t.rocks / base.rocks, `${biome} rocks`).toBeLessThan(1.25);
    }
  });

  it('remembers the planet in the save, and puts older colonies on the original one', () => {
    const s = createGame(9, 0, 'frost');
    expect(deserialize(serialize(s))?.biome).toBe('frost');
    const old = JSON.parse(serialize(createGame(9, 0))) as GameState;
    delete old.biome;
    const loaded = deserialize(JSON.stringify(old))!;
    expect(loaded).not.toBeNull();
    expect(biomeOf(loaded).id).toBe(DEFAULT_BIOME);
  });

  it('"Surprise me" never picks the planet you are leaving', () => {
    for (const here of BIOME_IDS) {
      for (let r = 0; r < 1; r += 0.01) expect(randomBiome(r, here)).not.toBe(here);
    }
    expect(new Set(Array.from({ length: 100 }, (_, i) => randomBiome(i / 100))).size).toBe(BIOME_IDS.length);
  });

  it('names trees after the planet when you long-press one', () => {
    const s = createGame(5, 0, 'spore');
    const i = s.trees.findIndex((t) => t >= 100);
    expect(tileInfo(s, i % s.size, Math.floor(i / s.size))?.title).toBe(BIOMES.spore.tree);
    const g = createGame(5, 0);
    const j = g.trees.findIndex((t) => t >= 100);
    expect(tileInfo(g, j % g.size, Math.floor(j / g.size))?.title).toBe('Lantern tree');
  });

  it('has a look for every planet', () => {
    expect(Object.keys(LOOKS).sort()).toEqual([...BIOME_IDS].sort());
  });
});
