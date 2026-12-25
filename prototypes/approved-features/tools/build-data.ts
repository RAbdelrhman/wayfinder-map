/*
  Builds variants/map-data.js from the app's own code, so the web frames show the real map layout,
  cards, menus and dialogs. Run from the repo root: bun prototypes/approved-features/tools/build-data.ts
*/
import { writeFileSync } from 'node:fs';
import { criticalPath } from '../../../src/criticalPath';
import { DEFAULT_LAYOUT, assignLayers, layoutTickets } from '../../../src/layout';
import { canvasNotesComment } from '../../../src/canvasNotes';
import type { CanvasMark } from '../../../src/canvasNotes';
import { autoMapMenuHtml, autoMapSetupHtml } from '../../../src/ui/autoMap';
import { miniRing, progressRing, repoIconHtml } from '../../../src/ui/chrome';
import * as icons from '../../../src/ui/icons';
import { criticalEdges, edgeKey } from '../../../src/ui/signals';

type State = 'done' | 'claimed' | 'frontier' | 'blocked';
// Map #217: titles, types and blockers read from GitHub on 2026-12-25.
const ROWS: [number, string, string, number[]][] = [
  [218, 'research', "How can the phone reach the desktop's Wayfinder and T3 Code securely?", []],
  [219, 'research', 'Which push path can deliver needs-you alerts to a phone, and what triggers it?', []],
  [220, 'research', 'What does T3 Code expose for watching a running thread from another device?', []],
  [221, 'research', 'Can prototype canvases render on a phone?', []],
  [222, 'grilling', 'Which connection, pairing and push architecture ships?', [218, 219, 220]],
  [223, 'prototype', 'Prototype the following screens: sign-in, repos, map view, ticket detail', []],
  [224, 'prototype', 'Prototype starting a ticket and watching its session', [222, 223]],
  [225, 'prototype', 'Prototype mobile notifications: inbox, alert types, settings', [222, 223]],
  [226, 'prototype', 'Prototype viewing a prototype canvas on mobile', [221, 223]],
  [227, 'task', 'Scaffold the Expo app in mobile/ with shared map code', []],
  [228, 'task', 'Sign in to GitHub on the phone', [227, 223, 316]],
  [229, 'task', 'Follow maps on the phone: repos, maps, map view, ticket detail', [228, 226, 353, 359]],
  [230, 'task', 'Desktop side: pairing and a remote endpoint for starting and watching tickets', [222, 335]],
  [231, 'task', 'Start a ticket from the phone on the paired desktop', [229, 230, 224, 235]],
  [232, 'task', 'Watch a running session on the phone', [231]],
  [233, 'task', 'Personal builds: TestFlight and Android internal testing', [229]],
  [234, 'task', 'Push notifications for needs-you alerts', [232, 233, 225]],
  [235, 'task', 'Open prototype canvases from ticket detail', [226, 229]],
  [254, 'task', "Keep the desktop's T3 Code client working on orchestration protocol 2", [230]],
  [316, 'prototype', 'Prototype the account control: who is signed in, and sign out', []],
  [335, 'prototype', 'Prototype desktop phone pairing and revocation', [224]],
  [353, 'prototype', 'Prototype how public map follows reach the phone', [223]],
  [359, 'prototype', 'Prototype unreadable followed maps on the phone', []],
  [366, 'prototype', 'Prototype typed replies with confirmation from the phone', []],
  [367, 'task', 'Send confirmed typed replies from the phone to its linked T3 thread', [366, 230, 232]],
  [373, 'prototype', 'Prototype the HTTPS Open in Wayfinder landing page', []],
  [380, 'task', 'Refine desktop phone eligibility, session errors and selected pairing feedback', [230, 231, 232, 234, 254, 367]],
];
const DONE_HALF = [218, 219, 220, 221, 222, 223, 224, 225, 226, 227, 228, 229, 316, 335, 353, 359];

function build(done: number[], claimed: number[]) {
  const tickets = ROWS.map(([number, type, title, blockedBy]) => {
    const openBlockers = blockedBy.filter((n) => !done.includes(n));
    const state: State = done.includes(number) ? 'done' : claimed.includes(number) ? 'claimed' : openBlockers.length ? 'blocked' : 'frontier';
    return { number, type, title, blockedBy, openBlockers, state, open: state !== 'done', assignee: state === 'done' || state === 'claimed' ? 'RAbdelrhman' : null };
  });
  const layers = assignLayers(tickets);
  return tickets.map((t) => ({ ...t, layer: layers.get(t.number) ?? 0 }));
}
// `half` rewinds the map to 16 of 27 done. `stuck` is the map as it stood on 2026-12-25: nothing is next.
const half = build(DONE_HALF, [230]);
const stuck = build([...DONE_HALF, 230, 235, 254, 373], [231, 233, 366]);

const layout = layoutTickets(half, DEFAULT_LAYOUT);
const critical = criticalEdges(criticalPath(half));
const map = { number: 217, title: 'A Wayfinder mobile app', tickets: half } as unknown as Parameters<typeof miniRing>[0];
const counts = { done: 0, claimed: 0, frontier: 0, blocked: 0 };
for (const t of half) counts[t.state] += 1;

// The review on page B: four notes on #366's canvas, and the comment the app would really post.
const mark = (page: string, pageTitle: string, option: string, optionName: string, note: string, element?: string): CanvasMark =>
  ({ type: element ? 'element' : 'note', page, pageTitle, option, optionName, note, ...(element ? { element, selector: 'button.m-send' } : {}) });
const notes = [
  mark('overview', 'Overview', 'R1', 'Reply bar', 'I like R1 because you can see the activity and previous messages while typing.'),
  mark('overview', 'Overview', 'R1', 'Reply bar', 'Move Send further away from Edit. I could hit the wrong one.', 'Send'),
  mark('overview', 'Overview', 'R2', 'Reply page', 'Too many screens before I can send.'),
  mark('r1', 'R1 · Reply bar', 'R1-failed', 'Not sent', 'Say in plain words why it did not send.'),
];
const comment = canvasNotesComment(
  { branch: 'prototype/366-prototype-typed-replies-with-confirmation-from-the-phone', sha: '0'.repeat(40), source: 'engine', pages: ['overview', 'r1'], options: { overview: ['R1', 'R2'], r1: ['R1-failed'] } },
  notes,
).split('\n\n<!--')[0]?.replace(/^.*@ `0+`.*$/m, '');

const data = {
  half,
  stuck,
  layout: { ...layout, edges: layout.edges.map((e) => ({ ...e, critical: critical.has(edgeKey(e.from, e.to)) })) },
  counts,
  notes,
  comment,
  icons: Object.fromEntries(Object.entries(icons).filter(([, value]) => typeof value === 'string')),
  html: {
    ring: miniRing(map),
    progress: progressRing(counts, half.length),
    repo: repoIconHtml('RAbdelrhman/wayfinder-map', 'sm').replace(/<img[^>]*>/, ''),
    menuOn: autoMapMenuHtml({ enabled: true, setUp: true, tier: 'auto' }),
    setup: autoMapSetupHtml(217, false, 'auto', 3),
  },
};
writeFileSync(new URL('../variants/map-data.js', import.meta.url), `// Generated by tools/build-data.ts from src/. Do not edit.\nwindow.MAP = ${JSON.stringify(data)};\n`);
console.log(counts, comment);
