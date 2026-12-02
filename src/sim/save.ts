import { SAVE_PATCH, SAVE_VERSION, type GameState } from './state';

export const SAVE_KEY = 'terraform-wars.save.v2';
/** Phase 0 saves can't be carried over; they are cleared on load. */
export const OLD_SAVE_KEYS = ['terraform-wars.save.v1'];

export function serialize(s: GameState): string {
  // Growing saplings don't need their decimals.
  return JSON.stringify({ ...s, trees: s.trees.map((t) => Math.round(t)) });
}

export function deserialize(raw: string | null): GameState | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as GameState;
    if (s.version !== SAVE_VERSION || !Array.isArray(s.buildings) || !Array.isArray(s.terrain) || !Array.isArray(s.trees)) return null;
    return patch(s);
  } catch {
    return null;
  }
}

/** Brings a colony saved under older rules up to date, so players keep their colony. */
export function patch(s: GameState): GameState {
  const from = s.patch ?? 0;
  // 1: each rock holds twice as much stone, so what's left in an old colony's rocks doubles too.
  if (from < 1 && Array.isArray(s.rocks)) s.rocks = s.rocks.map((n) => n * 2);
  s.patch = SAVE_PATCH;
  return s;
}
