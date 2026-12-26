import { describe, expect, it } from 'vitest';

import type { MapEvent, WatchedPullRequest } from '../mapWatch.js';
import type { HandOffStatusDto } from '../handOffTracking.js';
import type { Prototype, WayfinderMap } from '../types.js';
import { changedPrototypeNotifications, handOffTransitionNotifications, NotificationInbox, NOTIFICATIONS_KEY, mapEventNotification, notificationHref } from './notifications.js';
import type { InboxNotification } from './notifications.js';

function ciEvent(pullRequestChanges: Partial<WatchedPullRequest> = {}): Extract<MapEvent, { type: 'ci-changed' }> {
  return {
    id: 4,
    repo: 'octo/repo',
    mapNumber: 5,
    at: '2026-09-29T12:00:00.000Z',
    ticket: { number: 11, title: 'Retire API agents' },
    type: 'ci-changed',
    pullRequest: { number: 12, url: 'https://github.com/octo/repo/pull/12', state: 'open', draft: false, checks: 'failing', review: 'review_required', ...pullRequestChanges },
    from: 'pending',
    to: 'failing',
  };
}

describe('map notification events', () => {
  it('notifies for newly ready tickets and failing CI', () => {
    expect(mapEventNotification(ciEvent(), 'Roadmap')).toMatchObject({ kind: 'failingCi', ticketNumber: 11, mapTitle: 'Roadmap' });
    expect(mapEventNotification({ id: 5, repo: 'octo/repo', mapNumber: 5, at: '2026-09-29T12:00:00.000Z', ticket: { number: 13, title: 'Add CLI alerts' }, type: 'ticket-next', from: 'blocked' }, 'Roadmap')).toMatchObject({ kind: 'unblocked' });
  });

  it('only calls an open non-draft PR ready when checks pass and review is required', () => {
    const ready: Extract<MapEvent, { type: 'review-changed' }> = {
      ...ciEvent({ checks: 'passing' }),
      type: 'review-changed',
      from: null,
      to: 'review_required',
    };
    const draft: Extract<MapEvent, { type: 'review-changed' }> = { ...ready, pullRequest: { ...ready.pullRequest, draft: true } };
    const draftRemoved: Extract<MapEvent, { type: 'pr-draft-changed' }> = { ...ready, type: 'pr-draft-changed', from: true, to: false };

    expect(mapEventNotification(ready, 'Roadmap')).toMatchObject({ kind: 'reviewReady' });
    expect(mapEventNotification(draft, 'Roadmap')).toBeNull();
    expect(mapEventNotification(draftRemoved, 'Roadmap')).toMatchObject({ kind: 'reviewReady' });
  });
});

describe('notification inbox', () => {
  it('persists new items once, shows them unread, and clears the unread count', () => {
    let saved = '';
    const storage = {
      getItem: () => saved,
      setItem: (_key: string, value: string) => {
        saved = value;
      },
    };
    const inbox = new NotificationInbox(storage);
    const notice = mapEventNotification(ciEvent(), 'Roadmap');
    expect(notice).not.toBeNull();
    expect(inbox.push(notice!)).toBe(true);
    expect(inbox.push(notice!)).toBe(false);
    expect(inbox.unreadCount()).toBe(1);
    expect(new NotificationInbox(storage).list()).toHaveLength(1);
    inbox.markAllRead();
    expect(inbox.unreadCount()).toBe(0);
  });

  it('links an inbox row back to the ticket on its map', () => {
    const notification = mapEventNotification(ciEvent(), 'Roadmap');
    expect(notification).not.toBeNull();
    expect(notificationHref(notification!)).toBe('/repos/octo/repo/maps/5?view=map&ticket=11');
  });
});

describe('prototype review notifications', () => {
  it('notifies for a new prototype branch or a changed snapshot but not an unchanged read', () => {
    const map: WayfinderMap = {
      number: 5,
      title: 'Roadmap',
      url: 'https://github.com/octo/repo/issues/5',
      body: '',
      open: true,
      author: 'octo',
      visibility: 'private',
      sections: { destination: '', notes: '', decisions: '', fog: '', outOfScope: '' },
      tickets: [{ number: 11, title: 'Try the new shell', url: 'https://github.com/octo/repo/issues/11', body: '', type: 'prototype', labels: [], open: true, assignee: null, blockedBy: [], openBlockers: [], state: 'claimed', updatedAt: null }],
      outside: [],
      criticalPath: { tickets: [], remaining: 0 },
      stalled: [],
      pullRequests: [],
      settled: null,
      ticketsLoaded: true,
    };
    const base: Prototype = {
      branch: 'prototype/11-shell',
      ticketNumber: 11,
      mapNumber: 5,
      url: 'https://github.com/octo/repo/tree/prototype/11-shell',
      updatedAt: '2026-09-29T12:00:00.000Z',
      files: ['index.html'],
      openable: ['index.html'],
      preview: 'index.html',
      verdict: null,
    };

    expect(changedPrototypeNotifications('octo/repo', map, [], [base])).toMatchObject([{ kind: 'prototypeReady', ticketNumber: 11 }]);
    expect(changedPrototypeNotifications('octo/repo', map, [base], [base])).toEqual([]);
    expect(changedPrototypeNotifications('octo/repo', map, [base], [{ ...base, updatedAt: '2026-09-29T13:00:00.000Z' }])).toMatchObject([{ kind: 'prototypeReady', ticketNumber: 11 }]);
  });
});

describe('hand-off status notifications', () => {
  const now = Date.parse('2026-09-29T12:00:00.000Z');
  const handOff = (overrides: Partial<HandOffStatusDto> = {}): HandOffStatusDto => ({
    id: 'handoff-11',
    repo: 'octo/repo',
    mapNumber: 5,
    mapTitle: 'Roadmap',
    ticketNumber: 11,
    title: 'Retire API agents',
    threadId: 'thread-11',
    rung: 'thread',
    status: 'running',
    acknowledged: false,
    createdAt: new Date(now - 120_000).toISOString(),
    updatedAt: new Date(now - 120_000).toISOString(),
    lastSeenAt: null,
    stale: false,
    sequence: null,
    branch: null,
    pendingApproval: false,
    pendingUserInput: false,
    pullRequests: [],
    ...overrides,
  });

  it('notifies on waiting, failed, and prototype branch transitions, once each', () => {
    const before = handOff();
    const waiting = handOff({ status: 'waiting', pendingApproval: true, updatedAt: new Date(now).toISOString() });
    const failed = handOff({ id: 'handoff-12', ticketNumber: 12, status: 'failed', updatedAt: new Date(now).toISOString() });
    const prototype = handOff({ id: 'handoff-13', ticketNumber: 13, branch: 'prototype/13-shell', updatedAt: new Date(now).toISOString() });

    expect(handOffTransitionNotifications([before], [waiting, failed, prototype], now).map(({ kind }) => kind)).toEqual([
      'threadWaiting',
      'handOffError',
      'prototypeReady',
    ]);
    expect(handOffTransitionNotifications([waiting, failed, prototype], [waiting, failed, prototype], now)).toEqual([]);
  });

  it('treats an interrupted hand-off as an error, once', () => {
    const interrupted = handOff({ status: 'interrupted', updatedAt: new Date(now).toISOString() });
    expect(handOffTransitionNotifications([handOff()], [interrupted], now).map(({ kind }) => kind)).toEqual(['handOffError']);
    expect(handOffTransitionNotifications([interrupted], [handOff({ status: 'failed', updatedAt: new Date(now).toISOString() })], now)).toEqual([]);
    // A continued thread that hits the limit again is what its auto map is waiting out.
    expect(handOffTransitionNotifications([handOff()], [{ ...interrupted, status: 'failed', limitedAgain: true }], now)).toEqual([]);
  });
});

describe('a full inbox', () => {
  /** `index` counts minutes, so a higher one is newer. */
  function alert(index: number, changes: Partial<InboxNotification> = {}): InboxNotification {
    return {
      id: `alert-${String(index)}`, kind: 'threadWaiting', repo: 'octo/repo', mapNumber: 5, mapTitle: 'Roadmap', ticketNumber: index + 1, ticketTitle: 'Ticket',
      createdAt: new Date(Date.parse('2026-09-29T12:00:00.000Z') + index * 60_000).toISOString(), read: false, ...changes,
    };
  }

  it('marks the notice of a map a limit stopped as handled once the map runs again', () => {
    const inbox = new NotificationInbox(storageWith([alert(1, { id: 'automap:b1' }), alert(2, { id: 'automap:b2', mapNumber: 99 }), alert(3)]));
    const [first] = inbox.list().filter((item) => item.id === 'automap:b1');
    expect(inbox.resolveAutoMapStops([{ repo: first!.repo.toUpperCase(), mapNumber: first!.mapNumber }])).toBe(true);
    expect(inbox.list().filter((item) => item.resolved === true).map((item) => item.id)).toEqual(['automap:b1']);
    expect(inbox.resolveAutoMapStops([{ repo: first!.repo, mapNumber: first!.mapNumber }])).toBe(false);
  });

  function storageWith(items: InboxNotification[]) {
    const saved = new Map([[NOTIFICATIONS_KEY, JSON.stringify([...items].reverse())]]);
    return {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => { saved.set(key, value); },
      ids: () => (JSON.parse(saved.get(NOTIFICATIONS_KEY) ?? '[]') as InboxNotification[]).map((item) => item.id),
    };
  }

  it('drops resolved alerts, then ready-to-start notices, before any alert that still needs the user', () => {
    const items = Array.from({ length: 100 }, (_, index) => alert(index));
    items[50] = alert(50, { read: true });
    items[70] = alert(70, { kind: 'unblocked' });
    items[80] = alert(80, { kind: 'unblocked', read: true });
    items[90] = alert(90, { resolved: true });
    const storage = storageWith(items);
    const inbox = new NotificationInbox(storage);

    for (const [index, dropped] of [[100, 90], [101, 80], [102, 70], [103, 50], [104, 0]] as const) {
      expect(storage.ids()).toContain(`alert-${String(dropped)}`);
      expect(inbox.push(alert(index))).toBe(true);
      expect(storage.ids()).not.toContain(`alert-${String(dropped)}`);
      expect(storage.ids()).toHaveLength(100);
    }
  });

  it('does not report a ready-to-start notice as added when only alerts that need the user fit', () => {
    const storage = storageWith(Array.from({ length: 100 }, (_, index) => alert(index)));
    expect(new NotificationInbox(storage).push(alert(100, { kind: 'unblocked' }))).toBe(false);
    expect(storage.ids()).toContain('alert-0');
  });

  it('does not bring back an alert another tab resolved and dropped', () => {
    const storage = storageWith(Array.from({ length: 100 }, (_, index) => alert(index)));
    const stale = new NotificationInbox(storage);
    const other = new NotificationInbox(storage);
    other.reconcileEvent({ ...ciEvent(), type: 'ticket-closed', ticket: { number: 41, title: 'Ticket' }, at: '2026-09-30T12:00:00.000Z' } as MapEvent);
    other.push(alert(100));
    expect(storage.ids()).not.toContain('alert-40');

    stale.markRead('alert-10');
    expect(storage.ids()).not.toContain('alert-40');
    expect(storage.ids()).toContain('alert-0');
    expect(storage.ids()).toContain('alert-100');
  });
});
