import { entries, get, total } from './bag';
import { BUILDINGS, CONFIG } from './config';
import { goodName, labShortages, researchBlocker, siteState, storageFullOf } from './game';
import { labOf, RESEARCH } from './research';
import { connected } from './path';
import { isStorage } from './rules';
import type { Building, GameState } from './state';

// The short labels that pop up over buildings when something holds them up.

export interface Issue {
  /** A couple of words for the label, e.g. "Needs food". */
  text: string;
  /**
   * The building is waiting on the colony: a colonist, a carrier or goods. These often sort themselves
   * out, so their label only shows once the wait has gone on for CONFIG.alertDelaySec.
   * Anything else (no road, paused) is the player's to fix and shows straight away.
   */
  wait: boolean;
}

const STORAGE_FULL = 'Storage full';

/**
 * What's holding a building up right now, or null if nothing is. A hold-up that a colonist is already
 * on the way to sort out doesn't count: a carrier walking over to collect, or goods being brought in.
 * The Command Hub's power warning is handled by the HUD.
 *
 * Full storage is the colony's problem, not one building's, so "Storage full" only shows over the
 * Command Hub and the depots, and only while it's holding a workplace up. The workplaces stuck behind
 * it get no label of their own; the goods list shows which goods are full, in red.
 */
export function buildingIssue(s: GameState, b: Building): Issue | null {
  const issue = ownIssue(s, b);
  if (issue?.text === STORAGE_FULL) return null;
  if (!issue && isStorage(b) && s.buildings.some((o) => ownIssue(s, o)?.text === STORAGE_FULL)) return { text: STORAGE_FULL, wait: true };
  return issue;
}

/** What's holding this one building up, with "Storage full" over the workplace that can't hand its goods in. */
function ownIssue(s: GameState, b: Building): Issue | null {
  const d = BUILDINGS[b.type];
  if (b.site) {
    const st = siteState(s, b);
    if (st === 'needs-road') return { text: 'Needs road', wait: false };
    if (st === 'materials') return { text: 'No materials', wait: true };
    return null;
  }
  if (b.type === 'hub') return null;
  if (!connected(s, b)) return { text: 'Needs road', wait: false };
  if (!d.workers) return null;
  if (b.paused) return { text: 'Paused', wait: false };
  if (b.worker == null) return { text: 'No worker', wait: true };
  if (b.type === 'lab' && b === labOf(s)) {
    const short = labShortages(s);
    if (short.length) return { text: `Needs ${goodName(short[0])}`, wait: true };
    if (!s.research?.active.length && RESEARCH.some((r) => !researchBlocker(s, r.id))) return { text: 'Pick research', wait: true };
    return null;
  }
  if (total(b.out) >= CONFIG.outCap) {
    if (storageFullOf(s, b).length) return { text: STORAGE_FULL, wait: true };
    return total(b.outReserved) > 0 ? null : { text: 'Needs carriers', wait: true };
  }
  if (d.recipe && b.progress <= 0) {
    const short = entries(d.recipe.in).find(([g, n]) => get(b.inv, g) + get(b.incoming, g) < n);
    if (short) return { text: `Needs ${goodName(short[0])}`, wait: true };
  }
  return null;
}

/**
 * Remembers how long each building has had its current issue, so a label only pops up once the
 * building has really been stuck for a while. An issue that clears or changes starts the wait again.
 */
export class IssueWatch {
  private readonly since = new Map<number, { text: string; at: number }>();

  /** The issue to show over each building now. `now` is the game clock in ms (GameState.time). */
  update(s: GameState, now: number): Map<number, Issue> {
    const shown = new Map<number, Issue>();
    const seen = new Set<number>();
    for (const b of s.buildings) {
      const issue = buildingIssue(s, b);
      if (!issue) continue;
      seen.add(b.id);
      let w = this.since.get(b.id);
      if (!w || w.text !== issue.text) {
        w = { text: issue.text, at: now };
        this.since.set(b.id, w);
      }
      if (!issue.wait || now - w.at >= CONFIG.alertDelaySec * 1000) shown.set(b.id, issue);
    }
    for (const id of this.since.keys()) if (!seen.has(id)) this.since.delete(id);
    return shown;
  }
}
