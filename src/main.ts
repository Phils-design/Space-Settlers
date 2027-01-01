import './style.css';
import { World } from './render/world';
import { BUILDINGS, type BuildingType } from './sim/config';
import {
  advance,
  bestSpot,
  cancelResearch,
  canPlace,
  cancelSite,
  demolish,
  devTopUp,
  finishResearch,
  hubLevel,
  placeBuilding,
  speedUp,
  startResearch,
  startUpgrade,
  togglePause,
} from './sim/game';
import { RESEARCH_BY_ID, type ResearchId } from './sim/research';
import { facing } from './sim/doors';
import { connected } from './sim/path';
import { buildRoad, connectRoad, removeRoad, snapRoadTile } from './sim/roads';
import { DEFAULT_BIOME, biomeOf, isBiome, randomBiome, type BiomeId } from './sim/biomes';
import { OLD_SAVE_KEYS, SAVE_KEY, deserialize, serialize } from './sim/save';
import { byId, createGame, hub, type GameState } from './sim/state';
import { STORE, getItem, setItem } from './feedback/client';
import { FeedbackPanel } from './ui/feedback';
import { Hud, goalStage, type UiState } from './ui/hud';

/** The very first colony on a device always gets the same, tested map. New colonies get a fresh one. */
const FIRST_SEED = 1;
const SEED_KEY = 'terraform-wars.next-seed';
/** The planet picked for the next colony. The very first colony is on the original Glow Jungle. */
const BIOME_KEY = 'terraform-wars.next-biome';
/** Whether the goods list was left open, remembered on this device. */
const GOODS_OPEN_KEY = 'terraform-wars.ui.goods-open';

/** Set while a new colony is starting, so the old colony isn't saved back on the way out. */
let resetting = false;
let saveFailed = false;
/** Set when this load started a new colony on a planet the player picked. */
let landed = false;

function load(): GameState {
  let seed = FIRST_SEED;
  let biome: BiomeId = DEFAULT_BIOME;
  try {
    for (const k of OLD_SAVE_KEYS) localStorage.removeItem(k);
    const saved = deserialize(localStorage.getItem(SAVE_KEY));
    if (saved) return saved;
    seed = Number(localStorage.getItem(SEED_KEY)) || FIRST_SEED;
    const picked = localStorage.getItem(BIOME_KEY);
    if (isBiome(picked)) {
      biome = picked;
      landed = true;
    }
    localStorage.removeItem(SEED_KEY);
    localStorage.removeItem(BIOME_KEY);
  } catch {
    /* storage blocked: start fresh */
  }
  return createGame(seed, Date.now(), biome);
}

/** Seconds played in this colony, sent with bug reports. Kept beside the save, not in it. */
function loadPlaytime(seed: number): number {
  try {
    const p = JSON.parse(getItem(STORE.playtime) || 'null') as { seed: number; sec: number } | null;
    return p && p.seed === seed && Number.isFinite(p.sec) ? p.sec : 0;
  } catch {
    return 0;
  }
}

function save(s: GameState) {
  if (resetting) return;
  setItem(STORE.playtime, JSON.stringify({ seed: s.seed, sec: Math.round(playtime) }));
  try {
    localStorage.setItem(SAVE_KEY, serialize(s));
    ui.savedAt = Date.now();
    saveFailed = false;
  } catch {
    // Storage blocked or full: keep playing, but say so once rather than losing progress silently.
    if (!saveFailed) hud.toast("Can't save on this device. Progress will be lost when you close the game");
    saveFailed = true;
  }
}

let state = load();
let playtime = loadPlaytime(state.seed);
const canvas = document.getElementById('game') as HTMLCanvasElement;
const world = new World(canvas, state);
const ui: UiState = {
  mode: { kind: 'view' },
  selected: null,
  goalsMin: window.innerWidth < 700,
  goodsOpen: getItem(GOODS_OPEN_KEY) === '1',
  settings: false,
  confirmReset: false,
  confirmDemolish: false,
};
const hudRoot = document.getElementById('hud')!;
const hud = new Hud(hudRoot, act);
const feedback = new FeedbackPanel({
  diag: () => ({ v: __APP_VERSION__, level: hubLevel(state), stage: goalStage(state), playtime: Math.round(playtime) }),
  toast: (msg) => hud.toast(msg),
  close: () => act('feedback-close'),
  changed: () => {
    ui.fbUnseen = feedback.unseen;
    ui.dev = feedback.devOn;
    hud.render(state, ui);
  },
});
hudRoot.append(feedback.el);
ui.fbUnseen = feedback.unseen;
ui.dev = feedback.devOn;
if (landed) setTimeout(() => hud.toast(`Welcome to ${biomeOf(state).name}`), 600);
// See whether earlier reports have news, once the game has settled.
setTimeout(() => void feedback.refresh(true, true), 4000);

const hubCentre = () => {
  const h = hub(state);
  return { x: h.x + 1.5, y: h.y + 1.5 };
};
if (canvas.clientHeight > canvas.clientWidth) world.camera.radius = 82;
world.focus(hubCentre().x, hubCentre().y);

/** Best spot for a new building near the middle of the screen. */
function suggestSpot(type: BuildingType) {
  const centre = world.pick(canvas.clientWidth / 2, canvas.clientHeight / 2, true).tile ?? hubCentre();
  const size = BUILDINGS[type].size;
  return bestSpot(state, type, centre) ?? { x: Math.max(0, Math.round(centre.x - size / 2)), y: Math.max(0, Math.round(centre.y - size / 2)) };
}

function select(id: number | null) {
  ui.selected = id;
  ui.confirmDemolish = false;
}

let devBusy = false;
/**
 * The developer's test top-up. The menu only shows it where a developer key is saved, and the key is
 * checked with the feedback console on every press: only the admin key adds crystals.
 */
async function devCrystals() {
  if (devBusy) return;
  devBusy = true;
  hud.toast('Checking your developer key…');
  const r = await feedback.confirmDev();
  devBusy = false;
  if (r === 'ok') {
    const added = devTopUp(state);
    save(state);
    ui.settings = false;
    hud.toast(added ? `Developer top-up: you now have ${state.crystals} crystals` : `You already have ${state.crystals} crystals`);
  } else
    hud.toast(
      r === 'refused'
        ? "The feedback console didn't accept your developer key, so no crystals were added"
        : "Couldn't reach the feedback console to check your key. Try again when you're online",
    );
  hud.render(state, ui);
}

function act(action: string, arg?: string) {
  const id = Number(arg);
  switch (action) {
    case 'build':
      ui.mode = ui.mode.kind === 'menu' ? { kind: 'view' } : { kind: 'menu' };
      select(null);
      break;
    case 'road':
      ui.mode = ui.mode.kind === 'road' ? { kind: 'view' } : { kind: 'road', anchor: null, remove: false };
      select(null);
      break;
    case 'research':
      ui.mode = ui.mode.kind === 'research' ? { kind: 'view' } : { kind: 'research' };
      select(null);
      break;
    case 'research-pick':
      ui.researchSel = arg as ResearchId;
      break;
    case 'research-start': {
      const r = startResearch(state, arg as ResearchId);
      hud.toast(r.ok ? 'Research picked. Carriers will bring the goods to the Lab' : r.reason);
      if (r.ok) save(state);
      break;
    }
    case 'research-finish': {
      const r = finishResearch(state, arg as ResearchId);
      if (!r.ok) hud.toast(r.reason);
      else save(state);
      break;
    }
    case 'research-cancel': {
      const r = cancelResearch(state, arg as ResearchId);
      hud.toast(r.ok ? 'Research cancelled. Its goods are back in storage' : r.reason);
      if (r.ok) save(state);
      break;
    }
    case 'road-remove':
      if (ui.mode.kind === 'road') ui.mode = { kind: 'road', anchor: null, remove: !ui.mode.remove };
      break;
    case 'choose': {
      const type = arg as BuildingType;
      ui.mode = { kind: 'place', type, ...suggestSpot(type) };
      break;
    }
    case 'place': {
      if (ui.mode.kind !== 'place') break;
      const r = placeBuilding(state, ui.mode.type, ui.mode.x, ui.mode.y);
      if (r.ok) {
        const b = byId(state, r.id)!;
        hud.toast(connected(state, b) ? `${BUILDINGS[ui.mode.type].name} marked out. Colonists will build it` : 'Marked out. Now give it a road to the Command Hub');
        ui.mode = { kind: 'view' };
        select(b.id);
        save(state);
      } else hud.toast(r.reason);
      break;
    }
    case 'cancel':
      ui.mode = { kind: 'view' };
      break;
    case 'upgrade': {
      const r = startUpgrade(state, id);
      hud.toast(r.ok ? 'Upgrade marked out. Colonists will bring the materials' : r.reason);
      if (r.ok) save(state);
      break;
    }
    case 'speedup': {
      const r = speedUp(state, id);
      hud.toast(r.ok ? 'Finished' : r.reason);
      if (r.ok) save(state);
      break;
    }
    case 'pause': {
      const r = togglePause(state, id);
      if (!r.ok) hud.toast(r.reason);
      else save(state);
      break;
    }
    case 'connect': {
      const r = connectRoad(state, id);
      hud.toast(r.ok ? `Road built · ${r.placed} tile${r.placed === 1 ? '' : 's'}` : r.reason);
      if (r.ok) save(state);
      break;
    }
    case 'demolish':
      ui.confirmDemolish = true;
      break;
    case 'demolish-cancel':
      ui.confirmDemolish = false;
      break;
    case 'demolish-confirm': {
      const b = byId(state, id);
      const upgrade = !!b?.site && b.level > 0;
      const r = b?.site ? cancelSite(state, id) : demolish(state, id);
      hud.toast(r.ok ? (upgrade ? 'Upgrade cancelled. Materials are back in storage' : b?.site ? 'Build cancelled' : 'Demolished') : r.reason);
      if (r.ok) {
        ui.confirmDemolish = false;
        if (!upgrade) select(null);
        save(state);
      }
      break;
    }
    case 'deselect':
      select(null);
      break;
    case 'goals':
      ui.goalsMin = !ui.goalsMin;
      break;
    case 'goods':
      ui.goodsOpen = !ui.goodsOpen;
      setItem(GOODS_OPEN_KEY, ui.goodsOpen ? '1' : '');
      break;
    case 'settings':
      ui.settings = !ui.settings;
      ui.confirmReset = false;
      feedback.hide();
      break;
    case 'feedback':
      ui.settings = false;
      feedback.show();
      break;
    case 'feedback-close':
      feedback.hide();
      break;
    case 'dev-crystals':
      void devCrystals();
      break;
    case 'reset':
      ui.confirmReset = true;
      break;
    case 'reset-cancel':
      ui.confirmReset = false;
      ui.settings = false;
      break;
    case 'reset-confirm': {
      // The planet picked, or any other planet for "Surprise me".
      const biome = isBiome(arg) ? arg : randomBiome(Math.random(), biomeOf(state).id);
      resetting = true;
      try {
        localStorage.removeItem(SAVE_KEY);
        localStorage.removeItem(STORE.playtime);
        localStorage.setItem(SEED_KEY, String(2 + Math.floor(Math.random() * 2_000_000_000)));
        localStorage.setItem(BIOME_KEY, biome);
      } catch {
        /* ignore */
      }
      location.reload();
      return;
    }
    case 'recentre':
      world.focus(hubCentre().x, hubCentre().y);
      break;
  }
  hud.render(state, ui);
}

function onTap(px: number, py: number) {
  const m = ui.mode;
  const hit = world.pick(px, py, m.kind === 'place' || m.kind === 'road');
  ui.settings = false;
  feedback.hide();
  if (m.kind === 'place') {
    if (hit.tile) {
      const size = BUILDINGS[m.type].size;
      const x = Math.min(state.size - size, Math.max(0, hit.tile.x - Math.floor((size - 1) / 2)));
      const y = Math.min(state.size - size, Math.max(0, hit.tile.y - Math.floor((size - 1) / 2)));
      ui.mode = { ...m, x, y };
    }
  } else if (m.kind === 'road') {
    if (!hit.tile) return;
    if (m.remove) {
      const r = removeRoad(state, hit.tile.x, hit.tile.y);
      if (!r.ok) hud.toast(r.reason);
      else save(state);
    } else {
      const tile = snapRoadTile(state, hit.tile, m.anchor);
      if (!tile) hud.toast("A road can't go there");
      else if (!m.anchor) ui.mode = { ...m, anchor: tile };
      else {
        const r = buildRoad(state, m.anchor, tile);
        hud.toast(r.ok ? `Road built · ${r.placed} tile${r.placed === 1 ? '' : 's'}` : r.reason);
        if (r.ok) {
          save(state);
          ui.mode = { ...m, anchor: tile };
        }
      }
    }
  } else {
    ui.mode = { kind: 'view' };
    select(hit.buildingId ?? null);
  }
  hud.render(state, ui);
}

/** Long-press: shows what a tree, rock or deposit has left to give. */
function onLongPress(px: number, py: number) {
  const hit = world.pick(px, py, true);
  if (!hit.tile) return;
  ui.inspect = { ...hit.tile, until: performance.now() + 6000 };
  ui.settings = false;
  navigator.vibrate?.(15);
  hud.render(state, ui);
}

// Taps vs. long-presses vs. camera drags: a tap is a short press that barely moves, with one finger.
const LONG_PRESS_MS = 450;
const pointers = new Map<number, { x: number; y: number; t: number; moved: boolean }>();
let multi = false;
let pressTimer = 0;
let longFired = false;
const cancelPress = () => {
  clearTimeout(pressTimer);
  pressTimer = 0;
};
canvas.addEventListener('pointerdown', (e) => {
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now(), moved: false });
  if (pointers.size > 1) multi = true;
  cancelPress();
  longFired = false;
  if (pointers.size === 1 && e.button === 0 && ui.mode.kind === 'view') {
    const r = canvas.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    pressTimer = window.setTimeout(() => {
      pressTimer = 0;
      longFired = true;
      onLongPress(px, py);
    }, LONG_PRESS_MS);
  }
});
canvas.addEventListener('pointermove', (e) => {
  const p = pointers.get(e.pointerId);
  if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) >= 10) {
    p.moved = true;
    cancelPress();
  }
});
canvas.addEventListener('pointerup', (e) => {
  const p = pointers.get(e.pointerId);
  pointers.delete(e.pointerId);
  cancelPress();
  const wasMulti = multi;
  if (pointers.size === 0) multi = false;
  if (!p || wasMulti || e.button > 0 || longFired) return;
  if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 10 && performance.now() - p.t < LONG_PRESS_MS) {
    ui.inspect = undefined;
    const r = canvas.getBoundingClientRect();
    onTap(e.clientX - r.left, e.clientY - r.top);
  }
});
canvas.addEventListener('pointercancel', (e) => {
  pointers.delete(e.pointerId);
  cancelPress();
  if (pointers.size === 0) multi = false;
});

/** Research finished so far, so the player hears when a project completes. */
let researchDone = state.research?.done.length ?? 0;
let lastHud = 0;
let lastSave = Date.now();
let lastFrame = Date.now();
world.engine.runRenderLoop(() => {
  const now = Date.now();
  if (document.visibilityState === 'visible') playtime += Math.min(1, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  advance(state, now);
  const done = state.research?.done ?? [];
  if (done.length > researchDone) hud.toast(`Research complete: ${RESEARCH_BY_ID[done[done.length - 1]].name}`);
  researchDone = done.length;
  world.sync(state);
  const m = ui.mode;
  const selected = m.kind === 'view' && ui.selected != null ? byId(state, ui.selected) ?? null : null;
  if (ui.selected != null && !byId(state, ui.selected)) select(null);
  if (m.kind === 'place') {
    world.setGhost(m.type, m.x, m.y, canPlace(state, m.type, m.x, m.y).ok, facing(state, m.x, m.y, BUILDINGS[m.type].size));
    world.setRadius(m.type, m.x, m.y, 1);
  } else {
    world.setGhost(null);
    world.setRadius(selected?.type ?? null, selected?.x, selected?.y, selected?.level);
  }
  world.setAnchor(m.kind === 'road' && !m.remove ? m.anchor : null);
  world.setSelected(selected);
  world.scene.render();
  hud.placeLabels(world);
  if (now - lastHud > 250) {
    lastHud = now;
    hud.render(state, ui);
  }
  // Autosave every few seconds as well as after every action, so little is lost if the app is killed.
  if (now - lastSave > 3000) {
    lastSave = now;
    save(state);
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') save(state);
});
window.addEventListener('pagehide', () => save(state));

// Handy for debugging from the browser console.
Object.assign(window, {
  tw: {
    get state() {
      return state;
    },
    set state(v: GameState) {
      state = v;
    },
    world,
    ui,
  },
});
