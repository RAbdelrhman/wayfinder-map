import { setTrustedHtml } from './trustedHtml.js';
import { autoMapKey, autoStartTickets, AUTO_MAP_TIERS, parseAutoMapSetting, turnedOff, turnedOn } from '../autoMap.js';
import type { AutoMapSetting, AutoMapTier } from '../autoMap.js';
import type { AutoMapNotice } from '../autoMapStore.js';
import type { AutoMapView } from '../autoMapService.js';
import type { MapEvent } from '../mapWatch.js';
import { normalizeRepo } from '../repoRoutes.js';
import type { TicketType } from '../types.js';
import * as icons from './icons.js';
import { icon } from './icons.js';
import { escapeHtml } from './markdown.js';
import { TIER_LABEL } from './models.js';

/* The auto map (#164) on the page. The server keeps each map's setting and runs the trigger (#182), so it starts tickets with no page open; this side reads and changes the settings there. */

/** Where this browser kept the settings before the server held them. They are imported once, then removed. */
export const LEGACY_AUTO_MAP_KEY = 'wayfinder-map:auto-maps:v1';

export const AUTO_MAP_HINT = 'Starts tickets as they become next. Grilling and prototype threads start, then wait for your choices.';

export const AUTO_TIER_LABEL: Record<AutoMapTier, string> = { auto: 'Auto', ...TIER_LABEL };

type Remover = Pick<Storage, 'getItem' | 'removeItem'>;

/** A usage limit stopped the map and Resume after limits will start it again: when, and whether the limit said so. */
export type AutoMapWaitView = NonNullable<AutoMapView['maps'][number]['wait']>;

/** A map the server turned the auto map off on, and why. */
export type AutoMapStop = AutoMapView['maps'][number];

export interface AutoMapClientDeps {
  /** One call to the server's auto map routes: a GET without a body, a POST with one. Null when it did not answer. */
  request: (path: string, body?: unknown) => Promise<AutoMapView | null>;
  now?: () => Date;
  /** The server's notices for the inbox, which it raised while no page was there. The inbox ignores one it already has. */
  notices: (notices: readonly AutoMapNotice[]) => void;
  /** The server turned these maps off on a usage limit since the last answer. */
  turnedOff: (stops: readonly AutoMapStop[]) => void;
  /** The limit is gone: these maps were waiting for it, or trying one ticket, at the last answer and run as usual now. */
  resumed: (maps: ReadonlyArray<{ repo: string; mapNumber: number }>) => void;
  /** Every map that runs as usual in this answer, so a notice that a limit stopped it is out of date. */
  running: (maps: ReadonlyArray<{ repo: string; mapNumber: number }>) => void;
  /** The settings changed, so the menu, the map name and the cards repaint. */
  changed: () => void;
}

/** The page's view of the auto map settings the server keeps. Changes show at once and are sent in the background. */
export class AutoMapClient {
  private settings = new Map<string, AutoMapSetting>();
  private waits = new Map<string, AutoMapWaitView>();
  private trying = new Set<string>();
  private readonly now: () => Date;

  constructor(private readonly deps: AutoMapClientDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /** A map's auto map setting. Off, with Auto as the tier, until someone sets it up. */
  setting(repo: string, mapNumber: number): AutoMapSetting {
    return this.settings.get(autoMapKey(repo, mapNumber)) ?? parseAutoMapSetting(undefined);
  }

  /** What a map's auto map waits for, or null when no usage limit has it waiting. */
  wait(repo: string, mapNumber: number): AutoMapWaitView | null {
    return this.waits.get(autoMapKey(repo, mapNumber)) ?? null;
  }

  /** True when the server's auto map starts the ticket this event reports, so the page need not announce it. */
  covers(event: MapEvent): boolean {
    return event.type === 'ticket-next' && autoStartTickets([event], this.setting(event.repo, event.mapNumber)).length > 0;
  }

  /** Read the settings, and the notices and stops that came up since. */
  async refresh(): Promise<void> {
    const view = await this.deps.request('/api/auto-map').catch(() => null);
    if (view !== null) this.adopt(view);
  }

  /** Turn it on, now or after the setup dialog. Only events after this moment start anything. */
  enable(repo: string, mapNumber: number, tier?: AutoMapTier, resumeAfterLimits?: boolean): AutoMapSetting {
    const next = turnedOn(this.setting(repo, mapNumber), this.now(), tier, resumeAfterLimits);
    this.settings.set(autoMapKey(repo, mapNumber), next);
    this.waits.delete(autoMapKey(repo, mapNumber));
    this.send(repo, mapNumber, { op: 'enable', ...(tier === undefined ? {} : { tier }), ...(resumeAfterLimits === undefined ? {} : { resumeAfterLimits }) });
    return next;
  }

  /** Turn it off, which also ends a wait for a usage limit. */
  disable(repo: string, mapNumber: number): AutoMapSetting {
    const next = turnedOff(this.setting(repo, mapNumber));
    this.settings.set(autoMapKey(repo, mapNumber), next);
    this.waits.delete(autoMapKey(repo, mapNumber));
    this.send(repo, mapNumber, { op: 'disable' });
    return next;
  }

  /** Change the tier without turning the map on or off. */
  setTier(repo: string, mapNumber: number, tier: AutoMapTier): AutoMapSetting {
    const next = { ...this.setting(repo, mapNumber), tier };
    this.settings.set(autoMapKey(repo, mapNumber), next);
    this.send(repo, mapNumber, { op: 'tier', tier });
    return next;
  }

  /** The Resume after limits switch. Off ends a wait, which leaves the auto map off. */
  setResumeAfterLimits(repo: string, mapNumber: number, on: boolean): AutoMapSetting {
    const next = { ...this.setting(repo, mapNumber), resumeAfterLimits: on };
    this.settings.set(autoMapKey(repo, mapNumber), next);
    if (!on) this.waits.delete(autoMapKey(repo, mapNumber));
    this.send(repo, mapNumber, { op: 'after-limits', on });
    return next;
  }

  /** Resume a waiting map now. It shows as running only once the server says it is. */
  resume(repo: string, mapNumber: number): void {
    this.send(repo, mapNumber, { op: 'resume' });
  }

  /** Send up the settings this browser kept before the server held them. The server keeps its own where it has one. */
  async importLegacy(storage: Remover): Promise<void> {
    let saved: unknown;
    try {
      saved = JSON.parse(storage.getItem(LEGACY_AUTO_MAP_KEY) ?? 'null');
    } catch {
      saved = null;
    }
    if (typeof saved === 'object' && saved !== null && !Array.isArray(saved)) {
      for (const [key, value] of Object.entries(saved)) {
        const split = key.lastIndexOf('#');
        const repo = normalizeRepo(key.slice(0, Math.max(0, split)));
        const mapNumber = Number(key.slice(split + 1));
        if (repo === null || !Number.isSafeInteger(mapNumber) || mapNumber <= 0) continue;
        const view = await this.deps.request('/api/auto-map/map', { repo, map: mapNumber, op: 'import', setting: parseAutoMapSetting(value) }).catch(() => null);
        // Keep the browser's copy if the server did not answer, so the next load tries again.
        if (view === null) return;
        this.adopt(view);
      }
    }
    storage.removeItem(LEGACY_AUTO_MAP_KEY);
  }

  private send(repo: string, mapNumber: number, change: Record<string, unknown>): void {
    void this.deps
      .request('/api/auto-map/map', { repo, map: mapNumber, ...change })
      .then((view) => {
        if (view !== null) this.adopt(view);
      })
      .catch(() => undefined);
  }

  private adopt(view: AutoMapView): void {
    const before = this.settings;
    const waited = this.waits;
    const tried = this.trying;
    this.settings = new Map(view.maps.map((map) => [autoMapKey(map.repo, map.mapNumber), parseAutoMapSetting(map)]));
    this.waits = new Map(view.maps.flatMap((map) => (map.wait === null ? [] : [[autoMapKey(map.repo, map.mapNumber), map.wait] as const])));
    this.trying = new Set(view.maps.flatMap((map) => (map.trying ? [autoMapKey(map.repo, map.mapNumber)] : [])));
    const running = view.maps.filter((map) => map.enabled && !map.trying);
    const resumed = running.filter((map) => waited.has(autoMapKey(map.repo, map.mapNumber)) || tried.has(autoMapKey(map.repo, map.mapNumber)));
    const stops = view.maps.filter((map) => !map.enabled && map.stop !== null && map.wait === null && before.get(autoMapKey(map.repo, map.mapNumber))?.enabled === true);
    this.deps.notices(view.notices);
    if (running.length > 0) this.deps.running(running);
    if (stops.length > 0) this.deps.turnedOff(stops);
    if (JSON.stringify([...before, ...waited]) !== JSON.stringify([...this.settings, ...this.waits])) this.deps.changed();
    if (resumed.length > 0) this.deps.resumed(resumed);
  }
}

/* ---------- markup ---------- */

const HITL: ReadonlySet<TicketType | null> = new Set<TicketType | null>(['grilling', 'prototype']);

/** What a next card says while its map's auto map is on, or null when it won't start by itself. */
export function autoCardNote(ticketState: string, ticketType: TicketType | null, setting: AutoMapSetting): string | null {
  if (!setting.enabled || ticketState !== 'frontier') return null;
  return HITL.has(ticketType) ? 'auto map starts this, then waits for you' : 'auto map will start this';
}

/** When a waiting map resumes or next checks: `label` stands alone ("4:00 PM"), `phrase` fits a sentence ("at 4:00 PM"). */
export function waitTime(wait: Pick<AutoMapWaitView, 'at'>, now: Date): { label: string; phrase: string } {
  const at = new Date(wait.at);
  const time = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (at.toDateString() === now.toDateString()) return { label: time, phrase: `at ${time}` };
  const day = at.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return { label: `${day}, ${time}`, phrase: `on ${day} at ${time}` };
}

/** What a next card says while its map waits for a usage limit. Null for a ticket the user started by hand, which resuming leaves alone. */
export function waitCardNote(ticketState: string, ticketNumber: number, wait: AutoMapWaitView, now: Date): string | null {
  if (ticketState !== 'frontier' || wait.byHand.includes(ticketNumber)) return null;
  return wait.known ? `auto map starts this ${waitTime(wait, now).phrase}` : 'waits for the usage limit';
}

export function autoCardMetaHtml(note: string, waiting = false): string {
  return `<span class="c-automark-meta${waiting ? ' is-waiting' : ''}">${icon(waiting ? icons.CLOCK : icons.BOLT)}${escapeHtml(note)}</span>`;
}

/** The blue mark beside the map name while the auto map is on, or the amber one with a time while it waits for a usage limit. */
export function autoMapMarkHtml(enabled: boolean, wait: AutoMapWaitView | null = null, now = new Date()): string {
  if (wait !== null) return `<span class="c-automark is-waiting" title="A usage limit stopped auto map. It starts again by itself.">${icon(icons.CLOCK)}auto<span class="c-automark-when">· ${escapeHtml(`${wait.known ? 'resumes' : 'next check'} ${waitTime(wait, now).label}`)}</span></span>`;
  return enabled ? `<span class="c-automark" title="${escapeHtml(AUTO_MAP_HINT)}">${icon(icons.BOLT)}auto</span>` : '';
}

export interface AutoMapMenuState {
  enabled: boolean;
  setUp: boolean;
  tier: AutoMapTier;
  resumeAfterLimits: boolean;
  wait: AutoMapWaitView | null;
}

/** The Resume after limits switch and its one line, in the menu and in the dialog. */
function afterLimitsHtml(on: boolean, attribute: string): string {
  return `<button type="button" class="st-switch" role="switch" aria-checked="${String(on)}" ${attribute}><span class="st-knob" aria-hidden="true"></span><span>Resume after limits</span></button><p class="c-menu-note">Starts again by itself when the limit resets.</p>`;
}

/** The map-name menu's toggle, its one-line state and, once set up, the settings link. */
export function autoMapMenuHtml(state: AutoMapMenuState): string {
  const hint = state.setUp ? `${AUTO_MAP_HINT} Tier: ${AUTO_TIER_LABEL[state.tier]}.` : 'The first time, you choose how it runs.';
  return `<div class="menu-sep"></div><button type="button" class="st-switch" role="switch" aria-checked="${String(state.enabled || state.wait !== null)}" data-nav-auto-map><span class="st-knob" aria-hidden="true"></span><span>Auto map</span></button><p class="c-menu-note">${escapeHtml(hint)}</p>${state.setUp ? `<div class="c-after-limits">${afterLimitsHtml(state.resumeAfterLimits, 'data-nav-after-limits')}</div><button type="button" class="linkish c-setlink" data-nav-auto-settings>Auto map settings…</button>` : ''}`;
}

const TIER_HINT_COPY: Record<AutoMapTier, string> = {
  auto: 'Wayfinder rates each ticket and picks its tier and model.',
  simple: 'Every ticket it starts runs on the model you set for Simple.',
  mid: 'Every ticket it starts runs on the model you set for Mid.',
  hard: 'Every ticket it starts runs on the model you set for Hard.',
};

export function autoMapTierHint(tier: AutoMapTier): string {
  return TIER_HINT_COPY[tier];
}

/** The setup dialog's body: what the auto map does, one Tier choice, and the turn-on button. */
export function autoMapSetupHtml(mapNumber: number, setUp: boolean, tier: AutoMapTier, cap: number, resumeAfterLimits = false): string {
  const seg = AUTO_MAP_TIERS.map(
    (candidate) => `<button type="button" class="seg${candidate === tier ? ' is-on' : ''}" aria-pressed="${String(candidate === tier)}" data-am-tier="${candidate}">${AUTO_TIER_LABEL[candidate]}</button>`,
  ).join('');
  return `<div class="dialog-head"><div><h2 id="am-title">${setUp ? 'Auto map settings' : 'Turn on auto map'} · #${String(mapNumber)}</h2><p class="hint">Wayfinder starts tickets on this map by itself, without a click.</p></div><button type="button" class="detail-close" data-am-close aria-label="Close">×</button></div>
    <ul class="am-list">
      <li>${icon(icons.PLAY)}<span><b>Task and research tickets</b> start in T3 Code as soon as they become next.</span></li>
      <li>${icon(icons.PERSON)}<span><b>Grilling and prototype tickets</b> start too, then stop at the first question or design choice and wait for you. You get a “needs you” notification, and nothing goes on without your answer.</span></li>
      <li>${icon(icons.QUEUE)}<span>They count toward the <b>${String(cap)} running on this machine</b>. Over that, they queue.</span></li>
      <li>${icon(icons.ALERT)}<span>It stops on a <b>usage limit</b>. Turn on Resume after limits to have it start again by itself. It keeps going while Wayfinder runs, even with no window open.</span></li>
    </ul>
    <div class="am-after-limits">${afterLimitsHtml(resumeAfterLimits, 'data-am-after-limits')}</div>
    <div class="st-autoctl"><span class="st-lbl" id="am-tier-lbl">Tier</span><div class="segmented" role="group" aria-labelledby="am-tier-lbl">${seg}</div><span class="st-hint">${escapeHtml(autoMapTierHint(tier))}</span></div>
    <div class="start-foot"><span class="start-count"></span><button type="button" class="ghost" data-am-close>Cancel</button><button type="button" class="primary" data-am-on>${setUp ? 'Save' : `${icon(icons.BOLT)}Turn on auto map`}</button></div>`;
}

/* ---------- dialog ---------- */

export interface AutoMapDialogOptions {
  autoMaps: AutoMapClient;
  /** The map on screen, or null while the page loads. */
  context: () => { repo: string; mapNumber: number } | null;
  cap: () => number;
  /** The setting changed, so the menu, the map name and the cards repaint. */
  onChange: () => void;
}

export interface AutoMapDialog {
  /** The menu toggle: off to on opens the setup dialog the first time, then flips directly. */
  toggle(): void;
  /** Auto map settings…: the same dialog, to change the tier. */
  open(): void;
}

export function mountAutoMapDialog(options: AutoMapDialogOptions): AutoMapDialog {
  const dialog = document.createElement('dialog');
  dialog.className = 'dialog am-dialog';
  dialog.setAttribute('aria-labelledby', 'am-title');
  document.body.append(dialog);
  let tier: AutoMapTier = 'auto';
  let resumeAfterLimits = false;

  const draw = (): void => {
    const context = options.context();
    if (context === null) return;
    const setting = options.autoMaps.setting(context.repo, context.mapNumber);
    setTrustedHtml(dialog, autoMapSetupHtml(context.mapNumber, setting.setUp, tier, options.cap(), resumeAfterLimits));
  };

  const open = (): void => {
    const context = options.context();
    if (context === null) return;
    ({ tier, resumeAfterLimits } = options.autoMaps.setting(context.repo, context.mapNumber));
    draw();
    if (!dialog.open) dialog.showModal();
  };

  const confirm = (): void => {
    const context = options.context();
    if (context === null) return;
    const setting = options.autoMaps.setting(context.repo, context.mapNumber);
    // Saving the settings of a map that is off, or waiting for a usage limit, leaves it so.
    if (setting.setUp && !setting.enabled) {
      if (tier !== setting.tier) options.autoMaps.setTier(context.repo, context.mapNumber, tier);
      if (resumeAfterLimits !== setting.resumeAfterLimits) options.autoMaps.setResumeAfterLimits(context.repo, context.mapNumber, resumeAfterLimits);
    } else {
      options.autoMaps.enable(context.repo, context.mapNumber, tier, resumeAfterLimits);
    }
    dialog.close();
    options.onChange();
  };

  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) {
      dialog.close();
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    if (target === null) return;
    if (target.closest('[data-am-close]') !== null) {
      dialog.close();
      return;
    }
    if (target.closest('[data-am-on]') !== null) {
      confirm();
      return;
    }
    if (target.closest('[data-am-after-limits]') !== null) {
      resumeAfterLimits = !resumeAfterLimits;
      draw();
      dialog.querySelector<HTMLElement>('[data-am-after-limits]')?.focus();
      return;
    }
    const picked = AUTO_MAP_TIERS.find((candidate) => candidate === target.closest<HTMLElement>('[data-am-tier]')?.dataset['amTier']);
    if (picked !== undefined) {
      tier = picked;
      draw();
    }
  });

  return {
    open,
    toggle() {
      const context = options.context();
      if (context === null) return;
      const setting = options.autoMaps.setting(context.repo, context.mapNumber);
      if (setting.enabled || options.autoMaps.wait(context.repo, context.mapNumber) !== null) {
        options.autoMaps.disable(context.repo, context.mapNumber);
        options.onChange();
      } else if (setting.setUp) {
        options.autoMaps.enable(context.repo, context.mapNumber);
        options.onChange();
      } else {
        open();
      }
    },
  };
}
