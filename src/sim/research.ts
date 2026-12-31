import { add, entries, get } from './bag';
import { BUILDINGS, CONFIG, type Bag, type BuildingType } from './config';
import { hub, type Building, type GameState } from './state';

// The research tree: what can be researched, what each project costs, and what it changes.
// A Research Lab holds one project at a time (two from Command Hub 6). Carriers bring the goods a
// project needs to the Lab, then a timer runs while the scientist is inside. The timer keeps running
// while the game is closed, and crystals can finish it early.

export type Branch = 'logistics' | 'industry' | 'energy' | 'colony' | 'terraforming' | 'fleet';

export const BRANCHES: { id: Branch; name: string; soon?: string }[] = [
  { id: 'logistics', name: 'Logistics' },
  { id: 'industry', name: 'Industry' },
  { id: 'energy', name: 'Energy' },
  { id: 'colony', name: 'Colony' },
  { id: 'terraforming', name: 'Terraforming', soon: 'Terraforming is coming soon' },
  { id: 'fleet', name: 'Fleet', soon: 'Raids are coming soon' },
];

export type ResearchId =
  | 'grading'
  | 'straps'
  | 'racks'
  | 'carts'
  | 'relays'
  | 'pipes'
  | 'tools'
  | 'extraction'
  | 'smelting'
  | 'saws'
  | 'alloy'
  | 'lithography'
  | 'solar1'
  | 'batteries'
  | 'solar2'
  | 'geothermal'
  | 'fusion'
  | 'habs'
  | 'hydroponics'
  | 'recycling'
  | 'medbay'
  | 'suit2'
  | 'arcology'
  | 'survey'
  | 'processor'
  | 'lichen'
  | 'shuttle'
  | 'rifles'
  | 'raidnav'
  | 'frigate'
  | 'walkers';

export interface ResearchDef {
  id: ResearchId;
  name: string;
  branch: Branch;
  /** Tier N needs Command Hub level N (and a Research Lab, which comes at level 2). */
  tier: number;
  /** What it does, in numbers. */
  blurb: string;
  /** Research that has to be finished first. Inside a branch, each project needs the one before it. */
  needs: ResearchId[];
}

const R = (id: ResearchId, name: string, branch: Branch, tier: number, blurb: string, needs: ResearchId[] = []): ResearchDef => ({
  id,
  name,
  branch,
  tier,
  blurb,
  needs,
});

/**
 * Tiers 1 to 6 of 20. Tiers above the Command Hub's highest level show in the tree but can't be started
 * yet; their effects get built alongside the Hub levels they belong to.
 */
export const RESEARCH: ResearchDef[] = [
  R('grading', 'Road Grading', 'logistics', 1, 'Colonists walk 15% faster on roads'),
  R('straps', 'Load Straps', 'logistics', 2, 'Carriers move 4 goods a trip instead of 3', ['grading']),
  R('racks', 'Depot Racks', 'logistics', 3, 'Storage holds 25% more of each good', ['straps']),
  R('carts', 'Hover Carts', 'logistics', 4, 'Carriers move 6 goods a trip', ['racks']),
  R('relays', 'Relay Depots', 'logistics', 5, 'One more Storage Depot allowed', ['carts']),
  R('pipes', 'Pipes and Conveyors', 'logistics', 6, 'Neighbouring buildings pass goods with no carrier', ['relays', 'batteries']),

  R('tools', 'Hand Tools', 'industry', 1, 'Woodcutters and stone cutters work 20% faster'),
  R('extraction', 'Extraction', 'industry', 2, 'Ice Drills, Ore Mines and Lumenite Extractors work 15% faster', ['tools']),
  R('smelting', 'Smelting', 'industry', 3, 'Smelters work 20% faster', ['extraction']),
  R('saws', 'Precision Saws', 'industry', 4, 'Sawmills make 5 planks from every 4 timber', ['smelting']),
  R('alloy', 'Alloy Forge', 'industry', 5, 'New building: steel and lumenite into alloy', ['saws']),
  R('lithography', 'Circuit Lithography', 'industry', 6, 'Circuit Fabs work 25% faster', ['alloy']),

  R('solar1', 'Solar I', 'energy', 1, 'Solar Arrays make 15% more power'),
  R('batteries', 'Batteries', 'energy', 2, 'A power shortfall slows buildings half as much', ['solar1']),
  R('solar2', 'Solar II', 'energy', 3, 'Solar Arrays make another 25% more power', ['batteries']),
  R('geothermal', 'Geothermal Tap', 'energy', 4, 'New building: 30 power from hot vents', ['solar2']),
  R('fusion', 'Fusion Reactor', 'energy', 6, 'New building: 120 power, burns lumenite', ['geothermal']),

  R('habs', 'Pressure Habs', 'colony', 1, 'Each Habitat houses 2 more colonists'),
  R('hydroponics', 'Hydroponics', 'colony', 2, 'Hydroponics Farms work 20% faster', ['habs']),
  R('recycling', 'Water Recycling', 'colony', 3, 'Farms make 3 food from each water instead of 2', ['hydroponics']),
  R('medbay', 'Med Bay', 'colony', 4, 'New building: workplaces nearby run 10% faster', ['recycling']),
  R('suit2', 'Suit Mk II', 'colony', 5, 'Colonists walk 15% faster everywhere', ['medbay']),
  R('arcology', 'Arcology', 'colony', 6, 'Habitats get a level 4 that houses 16', ['suit2']),

  R('survey', 'Atmosphere Survey', 'terraforming', 3, "Shows the planet's Atmosphere meter and what feeds it"),
  R('processor', 'Atmosphere Processor', 'terraforming', 4, 'New building: turns power and water into atmosphere', ['survey']),
  R('lichen', 'Lichen Seeding', 'terraforming', 6, 'Grove Keepers also plant lichen that adds atmosphere', ['processor']),

  R('shuttle', 'Shuttle Bay', 'fleet', 2, 'Build the raider shuttle and open raids'),
  R('rifles', 'Laser Rifles', 'fleet', 3, 'Troops hit 20% harder', ['shuttle']),
  R('raidnav', 'Raid Nav', 'fleet', 4, "See a town's defences before you attack", ['rifles']),
  R('frigate', 'Frigate Hulls', 'fleet', 5, 'The assault frigate, a second warship', ['raidnav', 'alloy']),
  R('walkers', 'Mech Walkers', 'fleet', 6, 'Heavy troops that break walls', ['frigate']),
];

export const RESEARCH_BY_ID = Object.fromEntries(RESEARCH.map((r) => [r.id, r])) as Record<ResearchId, ResearchDef>;

/** Minutes for one project at each tier, at a level 1 Lab. About an hour for all of tiers 1 to 3, a day at tier 12. */
export const TIER_MINUTES = [2, 4, 6, 20, 45, 90, 180, 300, 480, 720, 1080, 1440, 1800, 2160, 2880, 3600, 4320, 5760, 7200, 8640];

/** Goods for one project at each tier. They use what the colony makes at that Command Hub level. */
export const TIER_COST: Bag[] = [
  { planks: 8, stone: 4 },
  { planks: 12, stone: 8, food: 4 },
  { planks: 15, stone: 10, lumenite: 6 },
  { planks: 20, steel: 8, lumenite: 8 },
  { planks: 25, steel: 12, circuits: 6 },
  { planks: 30, steel: 16, circuits: 12 },
];

export const researchCost = (r: ResearchDef): Bag => TIER_COST[Math.min(r.tier, TIER_COST.length) - 1];
/** Seconds a project takes at a level 1 Lab. */
export const researchSec = (r: ResearchDef) => TIER_MINUTES[r.tier - 1] * 60;
/** Is this branch's research waiting on a part of the game that isn't built yet? */
export const comingSoon = (r: ResearchDef) => BRANCHES.find((b) => b.id === r.branch)?.soon;

// ---------- state ----------

/** A project in a Lab slot. Before `started`, carriers are still bringing its goods. */
export interface ActiveResearch {
  id: ResearchId;
  started: boolean;
  /** Seconds left at a level 1 Lab. A better Lab gets through them faster. */
  left: number;
}

export interface ResearchState {
  done: ResearchId[];
  active: ActiveResearch[];
}

/** The colony's research. Saves from before research have none, which means nothing researched yet. */
export function researchOf(s: GameState): ResearchState {
  if (!s.research) s.research = { done: [], active: [] };
  return s.research;
}

export const researched = (s: GameState, id: ResearchId) => !!s.research?.done.includes(id);
export const activeResearch = (s: GameState, id: ResearchId) => s.research?.active.find((a) => a.id === id);

/** The colony's Research Lab, once it's built. */
export const labOf = (s: GameState): Building | undefined => s.buildings.find((b) => b.type === 'lab' && b.level >= 1);

/** How fast the Lab works: 10% faster for each level above the first. */
export const labSpeed = (lab: Building | undefined) => 1 + CONFIG.researchLabBonus * Math.max(0, (lab?.level ?? 1) - 1);

/** Projects the Lab can hold at once. */
export const researchSlots = (s: GameState) => (hub(s).level >= CONFIG.researchSecondSlotHub ? 2 : 1);

/** The Command Hub level a project needs: its tier, but never below the level that unlocks the Lab. */
export const hubNeeded = (r: ResearchDef) => Math.max(r.tier, BUILDINGS.lab.unlock);

/**
 * Goods already at the Lab for each project still waiting to start, oldest first. The Lab keeps one
 * pile, so it's shared out in the order the projects were picked.
 */
export function deliveredFor(s: GameState): Map<ResearchId, Bag> {
  const out = new Map<ResearchId, Bag>();
  const pile: Bag = { ...(labOf(s)?.inv ?? {}) };
  for (const a of s.research?.active ?? []) {
    if (a.started) continue;
    const got: Bag = {};
    for (const [g, n] of entries(researchCost(RESEARCH_BY_ID[a.id]))) {
      const k = Math.min(n, get(pile, g));
      if (k > 0) {
        got[g] = k;
        add(pile, g, -k);
      }
    }
    out.set(a.id, got);
  }
  return out;
}

/** Goods the Lab still needs carried in, for every project that hasn't started. */
export function researchNeeds(s: GameState): Bag {
  const need: Bag = {};
  const got = deliveredFor(s);
  for (const a of s.research?.active ?? []) {
    if (a.started) continue;
    const have = got.get(a.id) ?? {};
    for (const [g, n] of entries(researchCost(RESEARCH_BY_ID[a.id]))) {
      const m = n - get(have, g);
      if (m > 0) add(need, g, m);
    }
  }
  return need;
}

/** Goods a waiting project still lacks at the Lab. */
export function missingFor(s: GameState, id: ResearchId): Bag {
  const have = deliveredFor(s).get(id) ?? {};
  const out: Bag = {};
  for (const [g, n] of entries(researchCost(RESEARCH_BY_ID[id]))) {
    const m = n - get(have, g);
    if (m > 0) out[g] = m;
  }
  return out;
}

// ---------- what research changes ----------

/** Goods a colonist carries per trip. */
export function carryMax(s: GameState): number {
  if (researched(s, 'carts')) return 6;
  if (researched(s, 'straps')) return 4;
  return CONFIG.carryMax;
}

/** Walking speed on roads, as a share of the usual speed. */
export const roadSpeedFactor = (s: GameState) => (researched(s, 'grading') ? 1.15 : 1);

/** How much faster a workplace's worker gets through a cycle or a trip. */
export function workSpeed(s: GameState, type: BuildingType): number {
  if (type === 'lumber' || type === 'quarry') return researched(s, 'tools') ? 1.2 : 1;
  if (type === 'icedrill' || type === 'mine' || type === 'extractor') return researched(s, 'extraction') ? 1.15 : 1;
  if (type === 'smelter') return researched(s, 'smelting') ? 1.2 : 1;
  if (type === 'farm') return researched(s, 'hydroponics') ? 1.2 : 1;
  return 1;
}

/** What one cycle of a recipe makes, after research. */
export function recipeOut(s: GameState, type: BuildingType, out: Bag): Bag {
  if (type === 'farm' && researched(s, 'recycling')) return { ...out, food: 3 };
  return out;
}

/** Storage room, as a share of what the buildings hold. */
export const storageFactor = (s: GameState) => (researched(s, 'racks') ? 1.25 : 1);

/** Power a building makes, as a share of its usual output. */
export function powerGenFactor(s: GameState, type: BuildingType): number {
  if (type !== 'solar') return 1;
  return (researched(s, 'solar1') ? 1.15 : 1) * (researched(s, 'solar2') ? 1.25 : 1);
}

/** Extra colonists a building houses. */
export const extraHousing = (s: GameState, type: BuildingType) => (type === 'habitat' && researched(s, 'habs') ? 2 : 0);

/** How fast powered buildings run when power is short. Batteries halve the slowdown. */
export function powerSpeed(s: GameState, ratio: number): number {
  if (ratio >= 1) return 1;
  return researched(s, 'batteries') ? 1 - (1 - ratio) / 2 : ratio;
}
