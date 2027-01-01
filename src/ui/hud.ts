import { entries, get, total } from '../sim/bag';
import { BUILDABLE, BUILDINGS, CONFIG, GOOD_INFO, GOODS, type Bag, type BuildingType, type Good } from '../sim/config';
import {
  buildBlocker,
  buildingStatus,
  canPlace,
  canUpgrade,
  countOf,
  depositName,
  hubLevel,
  lv,
  maxCountOf,
  researchBlocker,
  researchFinishBlocker,
  researchFinishCost,
  researchLeft,
  siteState,
  speedUpBlocker,
  speedUpCost,
  stats,
} from '../sim/game';
import {
  activeResearch,
  BRANCHES,
  comingSoon,
  deliveredFor,
  extraHousing,
  hubNeeded,
  labOf,
  labSpeed,
  powerGenFactor,
  recipeOut,
  RESEARCH,
  RESEARCH_BY_ID,
  researchCost,
  researched,
  researchSec,
  storageFactor,
  workSpeed,
  type ResearchId,
} from '../sim/research';
import { IssueWatch } from '../sim/alerts';
import { swatch } from '../render/biomes';
import { BUILDING_SCALE } from '../render/scale';
import { BIOME_IDS, BIOMES, biomeOf, type BiomeId } from '../sim/biomes';
import { tileInfo } from '../sim/inspect';
import { treesNear } from '../sim/jobs';
import { connected } from '../sim/path';
import { byId, colonistById, type Building, type GameState } from '../sim/state';
import { CARD_ART, GOOD_ICON, ICON } from './icons';

export type Mode =
  | { kind: 'view' }
  | { kind: 'menu' }
  | { kind: 'place'; type: BuildingType; x: number; y: number }
  | { kind: 'road'; anchor: { x: number; y: number } | null; remove: boolean }
  | { kind: 'research' };

export interface UiState {
  mode: Mode;
  selected: number | null;
  goalsMin: boolean;
  /** The goods list under the storage chip is open. */
  goodsOpen: boolean;
  /** The project picked in the research tree, to show its card. */
  researchSel?: ResearchId;
  settings: boolean;
  confirmReset: boolean;
  confirmDemolish: boolean;
  /** Tile shown in the long-press inspector, and when it closes (ms since page load). */
  inspect?: { x: number; y: number; until: number };
  /** When the colony was last saved (epoch ms). */
  savedAt?: number;
  /** Bug reports and ideas with news the player hasn't read yet. */
  fbUnseen?: number;
  /** A developer key is saved on this device, so the menu shows the developer's crystal top-up. */
  dev?: boolean;
}

export interface Projector {
  project(tx: number, ty: number, height: number): { x: number; y: number; visible: boolean };
}

export function fmtTime(sec: number) {
  sec = Math.max(0, Math.ceil(sec));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m ${String(sec % 60).padStart(2, '0')}s`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${String(m % 60).padStart(2, '0')}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

const n = (v: number) => Math.floor(v).toLocaleString('en-US');
const goodName = (g: Good) => GOOD_INFO[g].name.toLowerCase();

/** A row of goods with icons, e.g. a cost. `have` greys out what isn't in storage yet. */
function goodsRow(bag: Bag, have?: Bag) {
  return entries(bag)
    .map(([g, v]) => `<span class="g${have && get(have, g) < v ? ' short' : ''}" title="${GOOD_INFO[g].name}">${GOOD_ICON[g]}${v}</span>`)
    .join('');
}

/**
 * Updates `el` to match `html`, reusing the elements already there. Swapping in fresh elements
 * on every refresh would jump scrolled lists back to the top and drop taps that land mid-refresh.
 * Elements with a different `data-key` are swapped, not reused.
 */
function morph(el: Node, html: string) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  patchChildren(el, tpl.content);
}

function patchChildren(to: Node, from: Node) {
  const want = Array.from(from.childNodes);
  want.forEach((next, i) => {
    const cur = to.childNodes[i];
    if (!cur) to.appendChild(next);
    else if (!sameKind(cur, next)) to.replaceChild(next, cur);
    else if (cur instanceof Element) {
      patchAttributes(cur, next as Element);
      patchChildren(cur, next);
    } else if (cur.nodeValue !== next.nodeValue) cur.nodeValue = next.nodeValue;
  });
  while (to.childNodes.length > want.length) to.lastChild!.remove();
}

function sameKind(a: Node, b: Node) {
  if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName) return false;
  return !(a instanceof Element) || a.getAttribute('data-key') === (b as Element).getAttribute('data-key');
}

function patchAttributes(to: Element, from: Element) {
  for (const { name } of Array.from(to.attributes)) if (!from.hasAttribute(name)) to.removeAttribute(name);
  for (const { name, value } of Array.from(from.attributes)) if (to.getAttribute(name) !== value) to.setAttribute(name, value);
}

/** The goals checklist, in order, each with whether it's done. */
export function goalList(s: GameState): [string, boolean][] {
  const has = (t: BuildingType, level = 1) => s.buildings.some((b) => b.type === t && b.level >= level);
  const lvl = hubLevel(s);
  const picked = [...(s.research?.done ?? []), ...(s.research?.active ?? []).map((a) => a.id)];
  return [
    [`Place a Lumber Camp near the ${biomeOf(s).trees}`, s.buildings.some((b) => b.type === 'lumber')],
    ['Link it to the Command Hub with a road', s.buildings.some((b) => b.type === 'lumber' && connected(s, b))],
    [`Build a Quarry next to the ${biomeOf(s).rocks}`, has('quarry')],
    ['Build a Sawmill and make 10 planks', (s.made.planks ?? 0) >= 10],
    ['Build a Habitat so more colonists arrive', has('habitat')],
    ['Upgrade the Command Hub to level 2', lvl >= 2],
    ['Build a Research Lab', has('lab')],
    ['Research Hand Tools: tap Research, then Hand Tools', researched(s, 'tools')],
    ['Build a Solar Array for more power', has('solar')],
    ['Build an Ice Drill and a Hydroponics Farm', has('icedrill') && has('farm')],
    ['Research Extraction, and tap Finish now to spend a crystal instead of waiting', researched(s, 'extraction')],
    ['Build an Ore Mine on the rust-red ground', has('mine')],
    ['Build a Lumenite Extractor on the violet crystals', has('extractor')],
    ['Upgrade the Command Hub to level 3', lvl >= 3],
    ['Start your first tier 3 research', picked.some((id) => RESEARCH_BY_ID[id].tier >= 3)],
  ];
}

/** The goals walk a new player through the first Command Hub levels and research, then step aside. */
export const showGoals = (s: GameState) => goalList(s).some(([, done]) => !done);

/** The goal the player is on, 1-based (one past the last when all are done). */
export function goalStage(s: GameState): number {
  const goals = goalList(s);
  const first = goals.findIndex(([, d]) => !d);
  return (first === -1 ? goals.length : first) + 1;
}

interface LabelInfo {
  id: number;
  tx: number;
  ty: number;
  h: number;
  html: string;
}

export class Hud {
  private readonly top = document.createElement('div');
  private readonly goodsEl = document.createElement('div');
  private readonly goals = document.createElement('section');
  private readonly bottom = document.createElement('div');
  private readonly labelLayer = document.createElement('div');
  private readonly menu = document.createElement('section');
  private readonly toastEl = document.createElement('div');
  private readonly cache = new WeakMap<HTMLElement, string>();
  private readonly labelEls = new Map<number, HTMLDivElement>();
  private readonly issues = new IssueWatch();
  private labelInfo: LabelInfo[] = [];
  private toastTimer = 0;

  constructor(root: HTMLElement, onAction: (action: string, arg?: string) => void) {
    this.top.className = 'top';
    this.goodsEl.className = 'goods';
    // Tapping the open list folds it away again.
    this.goodsEl.dataset.action = 'goods';
    this.goals.className = 'goals';
    this.bottom.className = 'bottom';
    this.labelLayer.className = 'labels';
    this.menu.className = 'menu';
    this.toastEl.className = 'toast';
    this.toastEl.style.opacity = '0';
    this.toastEl.setAttribute('role', 'status');
    root.append(this.labelLayer, this.top, this.goodsEl, this.goals, this.bottom, this.menu, this.toastEl);
    root.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
      if (!btn || (btn as HTMLButtonElement).disabled) return;
      onAction(btn.dataset.action!, btn.dataset.arg);
    });
  }

  private set(el: HTMLElement, html: string) {
    if (this.cache.get(el) === html) return;
    this.cache.set(el, html);
    morph(el, html);
  }

  toast(msg: string) {
    this.toastEl.textContent = msg;
    this.toastEl.style.opacity = '1';
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => (this.toastEl.style.opacity = '0'), 2400);
  }

  render(s: GameState, ui: UiState) {
    const st = stats(s);
    const lowPower = st.powerUse > st.powerGen;
    const anyFull = GOODS.some((g) => get(s.stock, g) >= st.storageCap);
    this.set(
      this.top,
      `<div class="res">
        <span class="chip" title="Free colonists / all colonists">${ICON.people}${st.free}<small>/${st.colonists}</small></span>
        <span class="chip${lowPower ? ' warn' : ''}" title="Power made / used">${ICON.power}${st.powerGen}<small>/${st.powerUse}</small></span>
        <button class="chip tap${ui.goodsOpen ? ' on' : ''}${anyFull ? ' full' : ''}" data-action="goods" aria-expanded="${ui.goodsOpen}" aria-label="Goods in storage">${ICON.box}${n(st.storageCap)}<i class="chev">${ui.goodsOpen ? '▴' : '▾'}</i></button>
        <span class="chip" title="Quantum Crystals">${ICON.crystal}${s.crystals}</span>
        ${this.researchChip(s)}
      </div>
      <button class="iconbtn" data-action="recentre" aria-label="Recentre camera">${ICON.target}</button>
      <button class="iconbtn${ui.fbUnseen ? ' dot' : ''}" data-action="settings" aria-label="Menu">${ICON.menu}</button>`,
    );
    this.goodsEl.hidden = !ui.goodsOpen;
    if (ui.goodsOpen) this.set(this.goodsEl, this.goodsList(s, st.storageCap));
    this.goodsEl.style.top = `${this.top.getBoundingClientRect().bottom + 5}px`;
    this.goals.hidden = !showGoals(s);
    if (!this.goals.hidden) {
      this.renderGoals(s, ui);
      this.goals.style.top = `${(ui.goodsOpen ? this.goodsEl : this.top).getBoundingClientRect().bottom + 6}px`;
    }
    this.renderBottom(s, ui);
    this.menu.hidden = !ui.settings;
    this.set(
      this.menu,
      ui.confirmReset
        ? `<h2>Start a new colony?</h2><p>Your current colony will be deleted. This can't be undone. Pick a planet to land on:</p>
           <div class="planets">${BIOME_IDS.map((id) => planetButton(id, id === biomeOf(s).id)).join('')}
             <button class="planet" data-action="reset-confirm" data-arg="any"><i class="sw any">?</i><span><b>Surprise me</b><small>Any planet but this one</small></span></button></div>
           <div class="actions"><button class="btn ghost" data-action="reset-cancel">Keep playing</button></div>`
        : `<h2>Terraform Wars</h2>
           <p class="here"><i class="sw" style="${swatchStyle(biomeOf(s).id)}"></i><span>Planet <b>${biomeOf(s).name}</b></span></p>
           <p>Prototype build. Your colony saves on this device automatically${ui.savedAt ? `, last saved ${fmtTime((Date.now() - ui.savedAt) / 1000)} ago` : ''}.</p>
           <p>Drag with one finger to move around the map. Twist two fingers to turn, slide them up or down to tilt, and pinch to zoom. With a mouse, right-drag turns and the wheel zooms. Long-press a tree, rock or deposit to see what's left in it.</p>
           <button class="btn ghost wide${ui.fbUnseen ? ' dot' : ''}" data-action="feedback">Report a bug or idea${ui.fbUnseen ? ` · ${ui.fbUnseen} new` : ''}</button>
           ${ui.dev ? `<button class="btn violet wide" data-action="dev-crystals">${ICON.crystal} Developer: top up to ${CONFIG.devCrystals} crystals</button>` : ''}
           <div class="actions"><button class="btn ghost" data-action="settings">Close</button><button class="btn ghost" data-action="reset">New colony</button></div>
           <p class="version">Version ${__APP_VERSION__}</p>`,
    );
    this.collectLabels(s, ui);
  }

  /** Goods in storage, opened from the storage chip. Only goods the colony can use yet are listed, so it grows with the colony. */
  private goodsList(s: GameState, cap: number) {
    const known = new Set<Good>();
    const lvl = hubLevel(s);
    for (const d of Object.values(BUILDINGS)) {
      if (d.unlock > lvl) continue;
      for (const bag of [d.recipe?.in, d.recipe?.out, d.levels[0].cost]) for (const [g] of entries(bag ?? {})) known.add(g);
      if (d.gather) known.add(d.gather.good);
    }
    for (const [g] of entries(s.stock)) known.add(g);
    const rows = GOODS.filter((g) => known.has(g))
      .map((g) => {
        const v = get(s.stock, g);
        return `<span class="good${v >= cap ? ' full' : ''}${v < 1 ? ' none' : ''}">${GOOD_ICON[g]}<span class="nm">${GOOD_INFO[g].name}</span><b>${n(v)}</b></span>`;
      })
      .join('');
    return `<div class="list">${rows}</div><p class="cap">Storage holds ${n(cap)} of each good</p>`;
  }

  /** Only called while the goals are shown, so there's always a goal left: the last one hides them. */
  private renderGoals(s: GameState, ui: UiState) {
    const goals = goalList(s);
    const first = Math.max(0, goals.findIndex(([, d]) => !d));
    // Older finished goals fold into one line so the current one stays in view.
    const from = Math.max(0, first - 1);
    this.goals.classList.toggle('min', ui.goalsMin);
    this.set(
      this.goals,
      `<header><h2>Goal ${first + 1} of ${goals.length}</h2><button data-action="goals">${ui.goalsMin ? 'All goals' : 'Hide'}</button></header>
       <p class="current">${goals[first][0]}</p>
       ${from ? `<p class="earlier">${from} earlier goal${from === 1 ? '' : 's'} done</p>` : ''}
       <ol>${goals
         .slice(from)
         .map(([t, d], k) => `<li class="${d ? 'done' : from + k === first ? 'now' : ''}">${t}</li>`)
         .join('')}</ol>`,
    );
  }

  private renderBottom(s: GameState, ui: UiState) {
    const m = ui.mode;
    const toolbar = `<div class="toolbar">
      <button class="tool${m.kind === 'menu' ? ' on' : ''}" data-action="build">${ICON.build}Build</button>
      <button class="tool${m.kind === 'road' ? ' on' : ''}" data-action="road">${ICON.road}Roads</button>
      <button class="tool${m.kind === 'research' ? ' on' : ''}" data-action="research">${ICON.flask}Research</button>
    </div>`;
    let html = '';
    if (m.kind === 'menu') html = this.buildSheet(s) + toolbar;
    else if (m.kind === 'research') html = this.researchSheet(s, ui) + toolbar;
    else if (m.kind === 'place') html = this.placeBar(s, m);
    else if (m.kind === 'road') html = this.roadBar(m);
    else {
      const b = ui.selected != null ? byId(s, ui.selected) : undefined;
      html = b ? this.panel(s, b, ui) + toolbar : toolbar;
    }
    this.set(this.bottom, html);
  }

  private buildSheet(s: GameState) {
    const st = stats(s);
    const cards = BUILDABLE.map((t) => {
      const d = BUILDINGS[t];
      const blocked = buildBlocker(s, t);
      const locked = d.unlock > hubLevel(s);
      const count = countOf(s, t);
      const max = maxCountOf(s, t);
      return `<button class="card${locked ? ' locked' : ''}" data-action="choose" data-arg="${t}" ${blocked ? 'disabled' : ''}>
        <span class="art">${CARD_ART[t]}</span><b>${d.name}</b>
        <small>${locked ? `${ICON.lock} Command Hub ${d.unlock}` : blocked ? blocked : d.blurb}</small>
        <span class="cost">${goodsRow(d.levels[0].cost, s.stock)}<span class="count">${locked ? '' : `${count}/${max}`}</span></span></button>`;
    }).join('');
    return `<div class="sheet" data-key="sheet"><header><h2>Build</h2><span>${st.free} of ${st.colonists} colonists free</span></header>
      <p class="hint">Colonists carry the materials and build it. Nothing is spent until they do.</p>
      <div class="cards">${cards}</div></div>`;
  }

  private placeBar(s: GameState, m: Extract<Mode, { kind: 'place' }>) {
    const d = BUILDINGS[m.type];
    const check = canPlace(s, m.type, m.x, m.y);
    const hint =
      d.deposit != null
        ? `Place it on ${depositName(d.deposit)}.`
        : d.gather
          ? `Place it near ${d.gather.node === 'tree' ? biomeOf(s).trees : biomeOf(s).rocks}. The ring shows how far the worker walks.`
          : d.plant
            ? 'Place it near your Lumber Camps. The ring shows where it plants.'
            : 'Tap the ground to move it.';
    return `<div class="bar"><p><b>${d.name}</b> <span class="cost inline">${goodsRow(d.levels[0].cost, s.stock)}</span> · ${fmtTime(d.levels[0].work)} of building<br>${
      check.ok ? hint : `<span class="bad">${check.reason}.</span> ${hint}`
    }</p>
      <button class="btn ghost" data-action="cancel">Cancel</button><button class="btn" data-action="place" ${check.ok ? '' : 'disabled'}>Place</button></div>`;
  }

  private roadBar(m: Extract<Mode, { kind: 'road' }>) {
    const text = m.remove
      ? 'Tap a road tile to remove it.'
      : m.anchor
        ? 'Now tap where it should end. It finds its own way around trees and rocks.'
        : 'Tap where the road starts. Tap a building to start right next to it.';
    return `<div class="bar"><p><b>Roads</b> · free<br>${text}</p>
      <button class="btn ghost" data-action="road-remove">${m.remove ? 'Lay roads' : 'Remove roads'}</button><button class="btn" data-action="cancel">Done</button></div>`;
  }

  /** What a building's worker is up to, in a few words. */
  private workerLine(s: GameState, b: Building) {
    const d = BUILDINGS[b.type];
    if (b.paused) return 'Paused. The worker has gone to help elsewhere.';
    if (b.worker == null) return 'No worker yet. Some colonists are always kept free to build and carry, about one for every two workers. Build a Habitat for more.';
    const c = colonistById(s, b.worker);
    const job = c?.job;
    if (!job || job.kind !== 'work') return 'Worker on the way';
    const tree = d.gather?.node === 'tree';
    switch (job.stage) {
      case 'go':
        return 'Worker on the way';
      case 'inside':
        return d.gather || d.plant ? 'Worker resting inside' : b.progress > 0 ? 'Worker at work' : 'Worker inside';
      case 'out':
        return d.plant ? 'Walking out to plant a sapling' : tree ? 'Walking out to a tree' : 'Walking out to the rocks';
      case 'harvest':
        return d.plant ? 'Planting a sapling' : tree ? 'Felling a tree' : 'Cutting stone';
      case 'back':
        return c?.carry ? `Carrying ${goodName(c.carry.good)} back` : 'Walking back';
      case 'yard':
        return 'Worker resting at the door';
    }
  }

  private panel(s: GameState, b: Building, ui: UiState) {
    const d = BUILDINGS[b.type];
    const st = stats(s);
    const L = Math.max(1, b.level);
    const head = `<header><h2>${d.name}<span>${b.level ? `Lv ${b.level}` : 'Under construction'}</span></h2><button data-action="deselect" aria-label="Close">×</button></header>`;
    const warnList = buildingStatus(s, b);
    const warns = warnList.length ? `<div class="warns">${warnList.map((w) => `<div>${w}</div>`).join('')}</div>` : '';
    const needsRoad = b.type !== 'hub' && !connected(s, b);
    const roadBtn = needsRoad ? `<button class="btn teal" data-action="connect" data-arg="${b.id}">${ICON.link} Build road to Hub</button>` : '';

    if (ui.confirmDemolish) {
      const upgrading = !!b.site && b.level > 0;
      const ask = upgrading
        ? `Cancel this upgrade? The ${d.name} stays at level ${b.level}, and materials already delivered go back to storage.`
        : b.site
          ? 'Cancel this build? Materials already delivered go back to storage.'
          : `Demolish this ${d.name}? Nothing is refunded, but goods waiting inside go back to storage.`;
      return `<div class="panel" data-key="panel-${b.id}">${head}<p class="blurb">${ask}</p><div class="actions"><button class="btn ghost" data-action="demolish-cancel">${
        b.site ? 'Keep building' : 'Keep it'
      }</button><button class="btn danger" data-action="demolish-confirm" data-arg="${b.id}">${
        upgrading ? 'Cancel upgrade' : b.site ? 'Cancel build' : 'Demolish'
      }</button></div></div>`;
    }

    if (b.site) {
      const site = b.site;
      const p = Math.min(100, (site.work / Math.max(1, site.total)) * 100);
      const state = siteState(s, b);
      const label = {
        building: 'Builder at work',
        waiting: 'Builder waiting for materials',
        'needs-road': 'Needs a road',
        materials: 'Waiting for materials',
        delivering: 'Materials on the way',
        'no-colonist': 'Waiting for a free colonist',
      }[state];
      const mats = entries(site.need)
        .map(([g, need]) => {
          const have = get(site.have, g);
          const coming = get(site.incoming, g);
          return `<span class="mat${have >= need ? ' ok' : ''}">${GOOD_ICON[g]}${have}/${need}${coming ? `<small> +${coming} coming</small>` : ''}</span>`;
        })
        .join('');
      const blocked = speedUpBlocker(s, b);
      return `<div class="panel" data-key="panel-${b.id}">${head}
        <div class="timer"><div class="row"><span>${b.level ? `Upgrading to level ${site.toLevel}` : 'Building'} · ${label}</span><b>${fmtTime(site.total - site.work)}</b></div><div class="progress"><i style="width:${p.toFixed(1)}%"></i></div></div>
        ${mats ? `<div class="mats">${mats}</div>` : ''}
        ${warns}
        <div class="actions">${roadBtn}<button class="btn violet" data-action="speedup" data-arg="${b.id}" ${blocked ? 'disabled' : ''}>${ICON.crystal} Finish now · ${speedUpCost(b)}</button>
        <button class="btn ghost" data-action="demolish" data-arg="${b.id}">${b.level ? 'Cancel upgrade' : 'Cancel build'}</button></div>
        ${blocked && blocked !== 'Nothing to finish' ? `<p class="hint">${blocked}.</p>` : ''}</div>`;
    }

    const facts: string[] = [];
    if (d.population) facts.push(`<span>Colonists <b>+${lv(d.population, L) + extraHousing(s, b.type)}</b></span>`);
    if (d.storage) facts.push(`<span>Holds <b>${n(lv(d.storage, L) * storageFactor(s))}</b> of each good</span>`);
    if (d.powerGen) facts.push(`<span>Power <b>+${Math.round(lv(d.powerGen, L) * powerGenFactor(s, b.type))}</b></span>`);
    if (d.powerUse) facts.push(`<span>Power use <b>${lv(d.powerUse, L)}</b></span>`);
    if (d.territory) facts.push(`<span>Claims land <b>${lv(d.territory, L)} tiles</b> out</span>`);
    let work = '';
    if (d.workers) {
      const lines: string[] = [`<div class="worker">${ICON.people}<span>${this.workerLine(s, b)}</span></div>`];
      if (d.recipe) {
        const sec = lv(d.recipe.sec, L) / workSpeed(s, b.type) / (d.powerUse ? Math.max(0.01, st.powerRatio) : 1);
        const ins = entries(d.recipe.in).length ? goodsRow(d.recipe.in) : '<span class="g">nothing</span>';
        lines.push(`<div class="recipe">${ins}<span class="arrow">→</span>${goodsRow(recipeOut(s, b.type, d.recipe.out))}<small>every ${sec < 10 ? sec.toFixed(1) : Math.round(sec)}s</small></div>`);
        lines.push(`<div class="progress thin"><i style="width:${(b.progress * 100).toFixed(0)}%"></i></div>`);
        const inv = entries(d.recipe.in).length ? `<span>In stock ${goodsRow(Object.fromEntries(entries(d.recipe.in).map(([g]) => [g, get(b.inv, g)])))}</span>` : '';
        lines.push(`<div class="facts">${inv}<span>Ready ${total(b.out) ? goodsRow(b.out) : '<b>0</b>'}</span></div>`);
      }
      if (d.gather) {
        const left = (() => {
          const r = lv(d.gather.radius, L);
          let count = 0;
          const cx = b.x + d.size / 2;
          const cy = b.y + d.size / 2;
          for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
            for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
              if (x < 0 || y < 0 || x >= s.size || y >= s.size || Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > r) continue;
              const i = y * s.size + x;
              count += d.gather.node === 'tree' ? (s.trees[i] >= 100 ? 1 : 0) : s.rocks[i];
            }
          }
          return count;
        })();
        lines.push(
          `<div class="facts"><span>${d.gather.node === 'tree' ? 'Grown trees' : 'Stone'} in reach <b>${left}</b></span><span>Ready ${total(b.out) ? goodsRow(b.out) : '<b>0</b>'}</span></div>`,
        );
      }
      if (d.plant) lines.push(`<div class="facts"><span>Trees nearby <b>${treesNear(s, b, lv(d.plant.radius, L))}/${d.plant.maxTrees}</b></span></div>`);
      if (b.type === 'lab') lines.push(this.labLines(s, b));
      work = lines.join('');
    }
    let action = '';
    const btns: string[] = [];
    if (roadBtn) btns.push(roadBtn);
    if (b.level < d.levels.length) {
      const u = canUpgrade(s, b);
      btns.push(
        `<button class="btn" data-action="upgrade" data-arg="${b.id}" ${u.ok ? '' : 'disabled'}>${ICON.up} Level ${b.level + 1} <span class="cost inline">${goodsRow(d.levels[b.level].cost, s.stock)}</span></button>`,
      );
      if (!u.ok) action += `<p class="hint">${u.reason}.</p>`;
    }
    if (d.workers) btns.push(`<button class="btn ghost" data-action="pause" data-arg="${b.id}">${b.paused ? `${ICON.play} Resume` : `${ICON.pause} Pause`}</button>`);
    if (b.type !== 'hub') btns.push(`<button class="btn ghost icon" data-action="demolish" data-arg="${b.id}" aria-label="Demolish">${ICON.trash}</button>`);
    if (b.type === 'hub') action += `<p class="hint">Each level unlocks new buildings, lets you have more of them, and pushes your border out.</p>`;
    if (b.level >= d.levels.length) action += `<p class="hint">Max level for this prototype.</p>`;
    return `<div class="panel" data-key="panel-${b.id}">${head}
      <p class="blurb">${d.blurb}</p>
      ${facts.length ? `<div class="facts">${facts.join('')}</div>` : ''}
      ${work}
      ${warns}
      <div class="actions">${btns.join('')}</div>${action}</div>`;
  }

  // ---------- research ----------

  /** A chip in the top bar with the time left on the running research, which opens the tree. */
  private researchChip(s: GameState) {
    const a = s.research?.active.find((x) => x.started);
    if (!a) return '';
    return `<button class="chip tap" data-action="research" aria-label="Research: ${RESEARCH_BY_ID[a.id].name}">${ICON.flask}${fmtTime(researchLeft(s, a.id))}</button>`;
  }

  /** How a project stands, in a word or two, for its node in the tree. */
  private nodeState(s: GameState, id: ResearchId): { cls: string; text: string } {
    const r = RESEARCH_BY_ID[id];
    if (researched(s, id)) return { cls: 'done', text: 'Researched' };
    const a = activeResearch(s, id);
    if (a) return { cls: 'active', text: a.started ? fmtTime(researchLeft(s, id)) : 'Goods on the way' };
    if (comingSoon(r)) return { cls: 'soon', text: 'Coming soon' };
    if (hubLevel(s) < hubNeeded(r)) return { cls: 'locked', text: `${ICON.lock} Hub ${hubNeeded(r)}` };
    if (r.needs.some((x) => !researched(s, x))) return { cls: 'locked', text: 'Needs earlier research' };
    return { cls: 'ready', text: fmtTime(researchSec(r) / labSpeed(labOf(s))) };
  }

  private researchSheet(s: GameState, ui: UiState) {
    const lab = labOf(s);
    const tiers = Math.max(...RESEARCH.map((r) => r.tier));
    const done = s.research?.done.length ?? 0;
    const head = `<div class="tree-head"></div>${Array.from({ length: tiers }, (_, i) => `<div class="tree-head"><b>Tier ${i + 1}</b><small>Hub ${Math.max(i + 1, BUILDINGS.lab.unlock)}</small></div>`).join('')}`;
    const rows = BRANCHES.map((br) => {
      const cells = Array.from({ length: tiers }, (_, i) => {
        const r = RESEARCH.find((x) => x.branch === br.id && x.tier === i + 1);
        if (!r) return '<div class="node empty"></div>';
        const st = this.nodeState(s, r.id);
        return `<button class="node ${st.cls}${ui.researchSel === r.id ? ' sel' : ''}" data-action="research-pick" data-arg="${r.id}"><b>${r.name}</b><small>${st.text}</small></button>`;
      }).join('');
      return `<div class="branch"><b>${br.name}</b>${br.soon ? '<small>Coming soon</small>' : ''}</div>${cells}`;
    }).join('');
    const intro = !lab
      ? `<p class="hint">${hubLevel(s) < BUILDINGS.lab.unlock ? `Research starts with the Research Lab, which unlocks at Command Hub level ${BUILDINGS.lab.unlock}.` : 'Build a Research Lab to start research. You can pick a project now and carriers will bring its goods once the Lab is up.'}</p>`
      : `<p class="hint">Pick a project. Carriers bring its goods to the Lab, then the scientist works on it, even while the game is closed.</p>`;
    const sel = ui.researchSel ?? s.research?.active[0]?.id;
    return `<div class="sheet research" data-key="research"><header><h2>Research</h2><span>${done} of ${RESEARCH.length} researched</span></header>
      ${intro}
      <div class="tree-wrap"><div class="tree" style="grid-template-columns: 86px repeat(${tiers}, 112px)">${head}${rows}</div></div>
      <p class="hint">Tiers 7 to 20 arrive with later Command Hub levels.</p>
      ${sel ? this.researchCard(s, sel) : ''}</div>`;
  }

  /** The card for one project: what it does, what it costs, and what you can do with it now. */
  private researchCard(s: GameState, id: ResearchId) {
    const r = RESEARCH_BY_ID[id];
    const cost = researchCost(r);
    const a = activeResearch(s, id);
    const branch = BRANCHES.find((b) => b.id === r.branch)!.name;
    const lines: string[] = [`<header><b>${r.name}</b><span>${branch} · Tier ${r.tier}</span></header>`, `<p class="blurb">${r.blurb}</p>`];
    if (r.needs.length) lines.push(`<p class="hint">Needs ${r.needs.map((x) => `${RESEARCH_BY_ID[x].name}${researched(s, x) ? ' ✓' : ''}`).join(' and ')}</p>`);
    if (researched(s, id)) {
      lines.push('<p class="hint ok">Researched.</p>');
    } else if (a) {
      if (a.started) {
        const total = researchSec(r);
        const p = Math.min(100, ((total - a.left) / total) * 100);
        lines.push(
          `<div class="timer"><div class="row"><span>Researching</span><b>${fmtTime(researchLeft(s, id))}</b></div><div class="progress"><i style="width:${p.toFixed(1)}%"></i></div></div>`,
        );
      } else {
        const have = deliveredFor(s).get(id) ?? {};
        const lab = labOf(s);
        const mats = entries(cost)
          .map(([g, need]) => {
            const got = get(have, g);
            const coming = lab ? get(lab.incoming, g) : 0;
            return `<span class="mat${got >= need ? ' ok' : ''}">${GOOD_ICON[g]}${got}/${need}${coming && got < need ? `<small> +${coming} coming</small>` : ''}</span>`;
          })
          .join('');
        lines.push(`<p class="hint">Carriers are bringing the goods. The ${fmtTime(researchLeft(s, id))} timer starts once they're all at the Lab.</p><div class="mats">${mats}</div>`);
      }
      const blocked = researchFinishBlocker(s, id);
      lines.push(
        `<div class="actions"><button class="btn violet" data-action="research-finish" data-arg="${id}" ${blocked ? 'disabled' : ''}>${ICON.crystal} Finish now · ${researchFinishCost(s, id)}</button><button class="btn ghost" data-action="research-cancel" data-arg="${id}">Cancel</button></div>`,
      );
      if (blocked) lines.push(`<p class="hint">${blocked}.</p>`);
    } else {
      const blocked = researchBlocker(s, id);
      lines.push(`<div class="facts"><span>Goods <span class="cost inline">${goodsRow(cost, s.stock)}</span></span><span>Time <b>${fmtTime(researchLeft(s, id))}</b></span></div>`);
      lines.push(`<div class="actions"><button class="btn" data-action="research-start" data-arg="${id}" ${blocked ? 'disabled' : ''}>${ICON.flask} Research</button></div>`);
      if (blocked) lines.push(`<p class="hint">${blocked}.</p>`);
    }
    return `<div class="rcard" data-key="rcard-${id}">${lines.join('')}</div>`;
  }

  /** The Lab's panel: what it's working on, and a way into the tree. */
  private labLines(s: GameState, b: Building) {
    const a = s.research?.active[0];
    const speed = labSpeed(b);
    const what = a
      ? `<div class="facts"><span>Researching <b>${RESEARCH_BY_ID[a.id].name}</b></span><span>${a.started ? `Time left <b>${fmtTime(researchLeft(s, a.id))}</b>` : 'Goods on the way'}</span></div>`
      : '<div class="facts"><span>No research underway</span></div>';
    return `${what}${speed > 1 ? `<div class="facts"><span>Research speed <b>+${Math.round((speed - 1) * 100)}%</b></span></div>` : ''}
      <div class="actions"><button class="btn violet" data-action="research">${ICON.flask} Open research</button></div>`;
  }

  // ---------- labels over buildings ----------

  private collectLabels(s: GameState, ui: UiState) {
    const out: LabelInfo[] = [];
    const st = stats(s);
    // Hold-ups only get a label once they've lasted a while, and not while help is on the way.
    const issues = this.issues.update(s, s.time);
    if (ui.inspect && performance.now() < ui.inspect.until) {
      const { x, y } = ui.inspect;
      const info = tileInfo(s, x, y);
      out.push({
        id: -1,
        tx: x + 0.5,
        ty: y + 0.5,
        h: 2.2,
        html: `<div class="inspect"><b>${info?.title ?? 'Open ground'}</b>${(info?.lines ?? ['Nothing to gather here']).map((l) => `<span>${l}</span>`).join('')}</div>`,
      });
    }
    for (const b of s.buildings) {
      const d = BUILDINGS[b.type];
      const c = { tx: b.x + d.size / 2, ty: b.y + d.size / 2, h: (3.4 + d.size) * BUILDING_SCALE.y };
      const warn = issues.get(b.id)?.text ?? '';
      if (b.site) {
        const p = Math.min(100, (b.site.work / Math.max(1, b.site.total)) * 100);
        const st = siteState(s, b);
        out.push({
          id: b.id,
          ...c,
          html: warn
            ? `<span class="pill warn">${warn}</span>`
            : `<span class="pill">${st === 'building' ? ICON.hammer : ICON.wait}${p.toFixed(0)}%</span><span class="mini"><i style="width:${p.toFixed(0)}%"></i></span>`,
        });
        continue;
      }
      if (b.type === 'hub') {
        if (st.powerUse > st.powerGen) out.push({ id: b.id, ...c, html: `<span class="pill warn">${ICON.power}Needs power</span>` });
        continue;
      }
      if (warn) out.push({ id: b.id, ...c, html: `<span class="pill warn">${warn}</span>` });
      else if (b.type === 'lab' && b === labOf(s)) {
        const a = s.research?.active[0];
        if (a) out.push({ id: b.id, ...c, html: `<span class="pill">${ICON.flask}${a.started ? fmtTime(researchLeft(s, a.id)) : 'Goods on the way'}</span>` });
      }
    }
    this.labelInfo = out;
  }

  /** Called every frame so labels follow the camera smoothly. */
  placeLabels(world: Projector) {
    const seen = new Set<number>();
    for (const l of this.labelInfo) {
      seen.add(l.id);
      let el = this.labelEls.get(l.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'label';
        this.labelLayer.append(el);
        this.labelEls.set(l.id, el);
      }
      this.set(el, l.html);
      const p = world.project(l.tx, l.ty, l.h);
      el.hidden = !p.visible;
      el.style.left = `${p.x}px`;
      el.style.top = `${p.y}px`;
    }
    for (const [id, el] of this.labelEls) {
      if (!seen.has(id)) {
        el.remove();
        this.labelEls.delete(id);
      }
    }
  }
}

/** A small picture of a planet: its sky over its ground, with two of its trees. */
function swatchStyle(id: BiomeId) {
  const c = swatch(id);
  return `background:radial-gradient(circle at 30% 64%,${c.a} 0 15%,transparent 16%),radial-gradient(circle at 70% 58%,${c.b} 0 12%,transparent 13%),linear-gradient(${c.top},${c.sky} 50%,${c.patch} 51%,${c.ground})`;
}

function planetButton(id: BiomeId, here: boolean) {
  const b = BIOMES[id];
  return `<button class="planet" data-action="reset-confirm" data-arg="${id}"><i class="sw" style="${swatchStyle(id)}"></i><span><b>${b.name}${here ? ' <em>this planet</em>' : ''}</b><small>${b.blurb}</small></span></button>`;
}
