// How each biome looks: sky, light, ground, trees, rocks and the small plants between them.
// Kept free of Babylon imports so the HUD (planet picker swatches) and tests can read it too.

import type { BiomeId } from '../sim/biomes';

type RGB = readonly [number, number, number];

/** Tree shapes. Every one is a trunk plus a canopy that comes in two colours. */
export type TreeStyle = 'puff' | 'umbrella' | 'spire' | 'coral' | 'mushroom';
/** Small plants scattered on open ground. Just for looks: they never block anything. */
export type ClutterStyle = 'bulbs' | 'grass' | 'crystals' | 'anemones' | 'shrooms';
/** Mountains on the horizon. */
export type PeakStyle = 'peaks' | 'mesas' | 'spires' | 'domes';

export interface Moon {
  /** Direction and distance from the centre of the map. */
  at: readonly [number, number, number];
  size: number;
  color: string;
  glow: string;
  ring?: boolean;
}

export interface BiomeLook {
  sky: { top: string; horizon: string; stars: number };
  fog: { color: string; density: number };
  light: { sky: string; ground: string; hemi: number; sun: string; sunPower: number; shadow: number };
  /** Strength of the glow around emissive things like canopies and building lights. */
  glow: number;
  ground: {
    /** Open ground, and the colour of the softer patches across it. */
    base: RGB;
    patch: RGB;
    /** Small flecks painted over the ground. */
    fleck: string;
    /** Deposit tiles, when they need a different tint to stand out on this ground. */
    lumenite?: RGB;
    ferrite?: RGB;
    ice?: RGB;
    /** Territory grid lines and border. */
    grid: string;
    border: string;
  };
  /** The rolling land around the play area: valleys, hilltops, and the colour mixed into the valleys. */
  land: { low: RGB; high: RGB; accent: RGB };
  peaks: { style: PeakStyle; color: string };
  tree: { style: TreeStyle; trunk: string; a: string; aGlow: string; b: string; bGlow: string; /** Share of trees in colour a. */ mix: number };
  rock: { color: string; glow: string };
  clutter: { style: ClutterStyle; a: string; aGlow: string; b: string; bGlow: string; /** Chance of a plant on an open tile. */ density: number };
  /** Giant trees beyond the edge of the map. */
  giants: { count: number; scale: number; a: string; b: string };
  moons: Moon[];
}

export const LOOKS: Record<BiomeId, BiomeLook> = {
  glow: {
    sky: { top: '#0d0824', horizon: '#3a2468', stars: 260 },
    fog: { color: '#2a1d4a', density: 0.0032 },
    light: { sky: '#b9a8ff', ground: '#1f6f6a', hemi: 0.62, sun: '#ffd9b0', sunPower: 1.2, shadow: 0.35 },
    glow: 0.6,
    ground: { base: [26, 82, 78], patch: [30, 96, 74], fleck: '#3fe6cf', grid: 'rgba(190,255,245,0.07)', border: 'rgba(83,240,224,0.9)' },
    land: { low: [20, 69, 69], high: [56, 41, 107], accent: [77, 153, 115] },
    peaks: { style: 'peaks', color: '#3b3266' },
    tree: { style: 'puff', trunk: '#2e5f68', a: '#3fe6cf', aGlow: '#128a7e', b: '#ff7ad9', bGlow: '#952f7a', mix: 0.62 },
    rock: { color: '#8f93a8', glow: '#14161f' },
    clutter: { style: 'bulbs', a: '#53f0e0', aGlow: '#2bd9c8', b: '#ff6bd6', bGlow: '#d93fb3', density: 0.22 },
    giants: { count: 90, scale: 2.6, a: '#53f0e0', b: '#ff6bd6' },
    moons: [
      { at: [-300, 220, 360], size: 70, color: '#e9d6ff', glow: '#9d86c9', ring: true },
      { at: [340, 160, 240], size: 24, color: '#ffc79a', glow: '#c48356' },
    ],
  },
  amber: {
    sky: { top: '#24306a', horizon: '#ff9a62', stars: 40 },
    fog: { color: '#c97a5c', density: 0.0026 },
    light: { sky: '#ffd6a8', ground: '#6a4a1e', hemi: 0.72, sun: '#fff0d6', sunPower: 1.35, shadow: 0.4 },
    glow: 0.35,
    ground: { base: [150, 110, 42], patch: [112, 124, 46], fleck: '#f4cf6a', grid: 'rgba(255,240,200,0.10)', border: 'rgba(83,240,224,0.95)' },
    land: { low: [128, 92, 40], high: [168, 84, 58], accent: [110, 130, 52] },
    peaks: { style: 'mesas', color: '#a8583a' },
    tree: { style: 'umbrella', trunk: '#5a3a2a', a: '#e0502c', aGlow: '#3a0c02', b: '#e8a030', bGlow: '#3a2200', mix: 0.55 },
    rock: { color: '#e2cba6', glow: '#2a2014' },
    clutter: { style: 'grass', a: '#d8b84e', aGlow: '#1a1200', b: '#8ea842', bGlow: '#0e1604', density: 0.34 },
    giants: { count: 60, scale: 3.2, a: '#ff7a3a', b: '#ffc84a' },
    moons: [
      { at: [-380, 120, 300], size: 170, color: '#ffd9a8', glow: '#a0623a', ring: true },
      { at: [300, 210, 320], size: 18, color: '#fff3dc', glow: '#c9a77a' },
    ],
  },
  frost: {
    sky: { top: '#030820', horizon: '#2c5c8e', stars: 480 },
    fog: { color: '#23466e', density: 0.0034 },
    light: { sky: '#c4e6ff', ground: '#3a5a7a', hemi: 0.72, sun: '#eaf4ff', sunPower: 1.1, shadow: 0.35 },
    glow: 0.5,
    ground: {
      base: [58, 100, 118],
      patch: [132, 166, 190],
      fleck: '#e6f6ff',
      ice: [206, 238, 255],
      grid: 'rgba(230,245,255,0.10)',
      border: 'rgba(255,181,71,0.95)',
    },
    land: { low: [96, 130, 150], high: [200, 218, 236], accent: [70, 120, 130] },
    peaks: { style: 'spires', color: '#aab8d4' },
    tree: { style: 'spire', trunk: '#3a4a5c', a: '#6fd6f6', aGlow: '#0e4058', b: '#b0a0f8', bGlow: '#2a1e5a', mix: 0.6 },
    rock: { color: '#8e9cb6', glow: '#141a26' },
    clutter: { style: 'crystals', a: '#9ff0ff', aGlow: '#3ab8d9', b: '#d6c8ff', bGlow: '#7b62d9', density: 0.2 },
    giants: { count: 80, scale: 3, a: '#7fe0ff', b: '#b8a6ff' },
    moons: [
      { at: [-260, 260, 380], size: 60, color: '#dff2ff', glow: '#7aa6c9' },
      { at: [360, 190, 220], size: 30, color: '#f4f0ff', glow: '#a99ad9', ring: true },
    ],
  },
  coral: {
    sky: { top: '#0b3456', horizon: '#86e0c8', stars: 60 },
    fog: { color: '#4f9a92', density: 0.003 },
    light: { sky: '#d0fff2', ground: '#7a3a6a', hemi: 0.72, sun: '#fff2e0', sunPower: 1.2, shadow: 0.38 },
    glow: 0.45,
    ground: {
      base: [176, 112, 136],
      patch: [214, 178, 150],
      fleck: '#fff0e0',
      lumenite: [92, 52, 150],
      grid: 'rgba(255,240,245,0.10)',
      border: 'rgba(40,230,210,0.95)',
    },
    land: { low: [150, 96, 124], high: [214, 170, 150], accent: [70, 160, 150] },
    peaks: { style: 'domes', color: '#d48a9e' },
    tree: { style: 'coral', trunk: '#eadfcc', a: '#ff6e52', aGlow: '#5a1206', b: '#ffd23f', bGlow: '#5a4000', mix: 0.55 },
    rock: { color: '#efe4d4', glow: '#2a2420' },
    clutter: { style: 'anemones', a: '#ff5fb4', aGlow: '#8a1a5a', b: '#3fe0c5', bGlow: '#0e6a5c', density: 0.26 },
    giants: { count: 70, scale: 3, a: '#ff7a5a', b: '#ffd84a' },
    moons: [
      { at: [-320, 200, 340], size: 54, color: '#ffd0e6', glow: '#c9789e' },
      { at: [320, 240, 280], size: 36, color: '#c8fff2', glow: '#5ab8a2' },
    ],
  },
  spore: {
    sky: { top: '#08140f', horizon: '#4f7a3a', stars: 120 },
    fog: { color: '#2f4a2c', density: 0.004 },
    light: { sky: '#d8ffb8', ground: '#3a1a4a', hemi: 0.62, sun: '#f2ffd6', sunPower: 1.05, shadow: 0.38 },
    glow: 0.8,
    ground: { base: [40, 70, 42], patch: [66, 50, 88], fleck: '#b8ff5a', grid: 'rgba(220,255,200,0.08)', border: 'rgba(255,190,70,0.95)' },
    land: { low: [36, 60, 40], high: [70, 52, 90], accent: [90, 120, 40] },
    peaks: { style: 'domes', color: '#3a3a2a' },
    tree: { style: 'mushroom', trunk: '#e8dcc6', a: '#ff9a2a', aGlow: '#5a2c00', b: '#b66cff', bGlow: '#4a1a8a', mix: 0.55 },
    rock: { color: '#6e7280', glow: '#10121a' },
    clutter: { style: 'shrooms', a: '#b8ff5a', aGlow: '#5a9a1a', b: '#ffcc4a', bGlow: '#9a6a0a', density: 0.2 },
    giants: { count: 80, scale: 3.4, a: '#ffae2e', b: '#b66cff' },
    moons: [{ at: [-300, 180, 360], size: 110, color: '#d8f0b0', glow: '#7a9a4a', ring: true }],
  },
};

export const lookOf = (id: BiomeId): BiomeLook => LOOKS[id];

/** Colours for a small picture of the biome: sky, ground and the two tree colours. */
export function swatch(id: BiomeId) {
  const l = LOOKS[id];
  const g = (c: RGB) => `rgb(${c.join(',')})`;
  return { sky: l.sky.horizon, top: l.sky.top, ground: g(l.ground.base), patch: g(l.ground.patch), a: l.tree.a, b: l.tree.b };
}
