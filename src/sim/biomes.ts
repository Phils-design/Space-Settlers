// Biomes: each planet has its own look (trees, rocks, ground, sky) over the same goods.
// This file holds what the rules need: names, and how the land is laid out.
// The colours and shapes live in src/render/biomes.ts.

import { FERRITE, ICE, LUMENITE, type Terrain } from './config';

export type BiomeId = 'glow' | 'amber' | 'frost' | 'coral' | 'spore';

/** The original look. Colonies saved before biomes existed are on it. */
export const DEFAULT_BIOME: BiomeId = 'glow';

/**
 * How the land beyond the starter ring is laid out. The ring around the Command Hub is the same
 * on every planet, so every colony gets the same start; only the wider map changes character.
 */
export interface Layout {
  /** Forests scattered beyond the starter ring, and how big they are compared with the original. */
  forests: number;
  forestSize: number;
  /** Share of a forest's tiles that hold a tree. Below the original 0.85, groves are open and scattered. */
  treeFill: number;
  /** Rock outcrops beyond the starter ring. */
  outcrops: number;
  /** Deposits beyond the starter ring, in the order they're placed. */
  deposits: Terrain[];
}

/** The original layout. Keeping it exact keeps the first colony's tested map. */
export const BASE_LAYOUT: Layout = {
  forests: 42,
  forestSize: 1,
  treeFill: 0.85,
  outcrops: 34,
  deposits: [ICE, LUMENITE, FERRITE, ICE, LUMENITE, FERRITE, LUMENITE, FERRITE],
};

export interface BiomeDef {
  id: BiomeId;
  name: string;
  /** One line for the planet picker. */
  blurb: string;
  /** What a tree is called on this planet, for the long-press panel. */
  tree: string;
  /** How goals and tips point at the trees and rocks, e.g. "near the glowing trees". */
  trees: string;
  rocks: string;
  layout: Layout;
}

export const BIOMES: Record<BiomeId, BiomeDef> = {
  glow: {
    id: 'glow',
    name: 'Glow Jungle',
    blurb: 'Teal moss and glowing lantern trees under a violet sky.',
    tree: 'Lantern tree',
    trees: 'glowing trees',
    rocks: 'grey rocks',
    layout: BASE_LAYOUT,
  },
  amber: {
    id: 'amber',
    name: 'Amber Savanna',
    blurb: 'Golden plains, flat-topped ember trees and mesas at sunset.',
    tree: 'Ember tree',
    trees: 'ember trees',
    rocks: 'sandstone rocks',
    // Open plains: more groves, but each one thinner, and more rock.
    layout: { ...BASE_LAYOUT, forests: 50, forestSize: 1, treeFill: 0.62, outcrops: 40 },
  },
  frost: {
    id: 'frost',
    name: 'Frost Spires',
    blurb: 'Frosted moss, icy spire trees and a sky full of stars.',
    tree: 'Spire tree',
    trees: 'spire trees',
    rocks: 'frosted rocks',
    // Colder: a little more ice, slightly smaller forests.
    layout: { ...BASE_LAYOUT, forests: 40, forestSize: 0.95, outcrops: 36, deposits: [...BASE_LAYOUT.deposits, ICE, ICE] },
  },
  coral: {
    id: 'coral',
    name: 'Coral Shallows',
    blurb: 'Pink sand, branching coral trees and a sea-green sky.',
    tree: 'Coral tree',
    trees: 'coral trees',
    rocks: 'white rocks',
    // Lumenite grows in the reefs.
    layout: { ...BASE_LAYOUT, outcrops: 32, deposits: [...BASE_LAYOUT.deposits, LUMENITE] },
  },
  spore: {
    id: 'spore',
    name: 'Spore Forest',
    blurb: 'Deep moss, giant glowing mushrooms and a hazy green dusk.',
    tree: 'Giant mushroom',
    trees: 'giant mushrooms',
    rocks: 'grey rocks',
    // Thick woods and fewer rocks.
    layout: { ...BASE_LAYOUT, forests: 46, forestSize: 1.08, outcrops: 30 },
  },
};

export const BIOME_IDS = Object.keys(BIOMES) as BiomeId[];

export const isBiome = (v: unknown): v is BiomeId => typeof v === 'string' && v in BIOMES;

/** The biome a colony is on. Colonies from before biomes are on the original one. */
export const biomeOf = (s: { biome?: BiomeId }): BiomeDef => BIOMES[isBiome(s.biome) ? s.biome : DEFAULT_BIOME];

/** A random biome, other than `not` when there's a choice. `r` is a random number in 0..1. */
export function randomBiome(r: number, not?: BiomeId): BiomeId {
  const pool = BIOME_IDS.filter((b) => b !== not);
  return pool[Math.min(pool.length - 1, Math.floor(r * pool.length))];
}
