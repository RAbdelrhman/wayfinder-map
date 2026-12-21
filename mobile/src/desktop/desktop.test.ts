import { describe, expect, it, vi } from 'vitest';
import { createDesktopClient, DesktopRevoked, DesktopUnreachable, PairRefused, startReply } from './client';
import type { Pairing, PhoneCatalog, StartReply } from './client';
import { exactChoice, modelText, pickRowCopy, resolve } from './models';
import { addressLabel, normalizeAddress, normalizeCode, parsePairingPayload } from './pairing';
import { roundSummary, sendPending } from './sender';
import { desktopWrites } from './desktopWrites';
import { cancel, emptyState, enqueue, forget, parseState, settle } from './state';
import type { PendingStart } from './state';

const pairing: Pairing = { address: 'http://100.101.1.2:4479', token: 't'.repeat(43), phoneId: 'phone-1', name: 'RAMON-PC', pairedAt: 1 };
const effort = (d: string) => ({ id: 'reasoningEffort', label: 'Reasoning', options: [{ id: 'medium', label: 'Medium' }, { id: 'high', label: 'High' }], defaultValue: d });
const catalog: PhoneCatalog = {
  providers: [
    { instanceId: 'codex', name: 'Codex', ready: true, models: [{ slug: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', isDefault: true, effort: effort('high') }, { slug: 'gpt-6.1', name: 'GPT-6.1', isDefault: false, effort: effort('medium') }] },
    { instanceId: 'grok', name: 'Grok', ready: false, models: [{ slug: 'grok-5', name: 'Grok 5', isDefault: true, effort: null }] },
  ],
  tiers: { mid: { instanceId: 'codex', model: 'gpt-6.1-sol', effort: { id: 'reasoningEffort', value: 'high' } } },
};

function pending(ticket: number, createdAt: number, extra: Partial<PendingStart> = {}): PendingStart {
  return { requestId: `r-${ticket}`, repo: 'RAbdelrhman/wayfinder-map', map: 217, ticket, title: `Ticket ${ticket}`, model: { instanceId: 'codex', model: 'gpt-6.1', effort: { id: 'reasoningEffort', value: 'medium' } }, label: 'GPT-6.1 · Medium', catalogAt: 0, createdAt, ...extra };
}

describe('pairing codes', () => {
  it('reads the QR payload the desktop draws', () => {
    expect(parsePairingPayload('{"version":1,"address":"http://100.101.1.2:4479","code":"ABCD-EF23"}')).toEqual({ address: 'http://100.101.1.2:4479', code: 'ABCD-EF23' });
    expect(parsePairingPayload('{"version":2,"address":"http://100.101.1.2:4479","code":"ABCD-EF23"}')).toBeNull();
    expect(parsePairingPayload('https://example.com')).toBeNull();
    expect(parsePairingPayload('{"version":1,"address":"https://100.1.1.1","code":"ABCD-EF23"}')).toBeNull();
  });
  it('accepts a typed address and code in the forms people type them', () => {
    expect(normalizeAddress('100.101.1.2')).toBe('http://100.101.1.2:4479');
    expect(normalizeAddress(' http://100.101.1.2:4479 ')).toBe('http://100.101.1.2:4479');
    expect(normalizeAddress('ramon-pc.tail5c2e.ts.net:5000')).toBe('http://ramon-pc.tail5c2e.ts.net:5000');
    expect(normalizeAddress('http://host/path')).toBeNull();
    expect(normalizeAddress('http://example.org')).toBeNull();
    expect(normalizeAddress('100.128.1.2')).toBeNull();
    expect(normalizeAddress('100.63.1.2')).toBeNull();
    expect(normalizeAddress('pc.example.ts.net.fake.org')).toBeNull();
    expect(normalizeAddress('')).toBeNull();
    expect(normalizeCode('abcd ef23')).toBe('ABCD-EF23');
    expect(normalizeCode('abcd-ef2')).toBeNull();
    expect(addressLabel('http://100.101.1.2:4479')).toBe('100.101.1.2:4479');
  });
});

describe('desktop client', () => {
  it('keeps the deadline active while waiting for the reply body', async () => {
    const client = createDesktopClient(async () => new Response(new ReadableStream()), 20);
    await expect(client.desktopName(pairing.address)).rejects.toBeInstanceOf(DesktopUnreachable);
  });

  const respond = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

  it('identifies a pre-name endpoint desktop by the address shown in its pairing code', async () => {
    const client = createDesktopClient(respond(401, { error: 'Phone is not paired.' }));
    expect(await client.desktopName(pairing.address)).toBe('100.101.1.2');
    await expect(client.models(pairing)).rejects.toBeInstanceOf(DesktopRevoked);
  });

  it('pairs with the code and keeps the token and phone id', async () => {
    const fetcher = respond(200, { phone: { id: 'phone-1' }, token: 'tok' });
    const client = createDesktopClient(fetcher);
    expect(await client.pair('http://100.1.1.1:4479', 'ABCD-EF23', { name: 'Pixel', model: 'android 16' })).toEqual({ token: 'tok', phoneId: 'phone-1' });
    expect(fetcher).toHaveBeenCalledWith('http://100.1.1.1:4479/v1/pair', expect.objectContaining({ method: 'POST', body: JSON.stringify({ code: 'ABCD-EF23', name: 'Pixel', model: 'android 16' }) }));
  });

  it('tells a used code from an expired one, and an unreachable desktop from both', async () => {
    await expect(createDesktopClient(respond(401, { reason: 'used' })).pair('http://a:1', 'ABCD-EF23', { name: 'n', model: 'm' })).rejects.toEqual(new PairRefused('used'));
    await expect(createDesktopClient(respond(401, {})).pair('http://a:1', 'ABCD-EF23', { name: 'n', model: 'm' })).rejects.toMatchObject({ reason: 'invalid' });
    const down = vi.fn(async () => { throw new TypeError('Network request failed'); });
    await expect(createDesktopClient(down).pair('http://a:1', 'ABCD-EF23', { name: 'n', model: 'm' })).rejects.toBeInstanceOf(DesktopUnreachable);
  });

  it('reads the catalog with tier defaults, and treats a 401 as revoked', async () => {
    const fetcher = respond(200, catalog);
    expect(await createDesktopClient(fetcher).models(pairing)).toEqual(catalog);
    expect(fetcher).toHaveBeenCalledWith(`${pairing.address}/v1/models`, expect.objectContaining({ headers: expect.objectContaining({ Authorization: `Bearer ${pairing.token}` }) }));
    await expect(createDesktopClient(respond(401, {})).models(pairing)).rejects.toBeInstanceOf(DesktopRevoked);
    await expect(createDesktopClient(respond(503, {})).models(pairing)).rejects.toBeInstanceOf(DesktopUnreachable);
  });

  it('reads each start answer the contract defines', () => {
    const read = (status: number, body: Record<string, unknown>): StartReply => startReply({ status, body }, 'RAMON-PC');
    expect(read(200, { threadId: 'th', handOffId: 'h' })).toEqual({ kind: 'started', threadId: 'th', handOffId: 'h' });
    expect(read(200, {})).toMatchObject({ kind: 'unknown' });
    expect(read(200, { threadId: '  ' })).toMatchObject({ kind: 'unknown' });
    expect(read(200, { threadId: 'th', rung: 'clipboard' })).toMatchObject({ kind: 'unknown' });
    expect(read(409, { code: 'model_unavailable' })).toMatchObject({ kind: 'rejected', model: true });
    expect(read(503, { code: 'start_not_dispatched' })).toEqual({ kind: 'retry' });
    expect(read(503, { code: 'start_unknown' })).toMatchObject({ kind: 'unknown' });
    expect(read(409, { code: 'start_unknown' })).toMatchObject({ kind: 'unknown' });
    expect(read(409, { code: 'workspace_unavailable' })).toMatchObject({ kind: 'rejected' });
    expect(read(409, { error: 'Ticket is no longer ready to start.' })).toEqual({ kind: 'rejected', why: 'Ticket is no longer ready to start.' });
    expect(read(401, {})).toEqual({ kind: 'revoked' });
    expect(read(503, { error: 'Desktop operation unavailable.' })).toEqual({ kind: 'retry' });
  });

  it('keeps a start when the desktop cannot be reached', async () => {
    const down = vi.fn(async () => { throw new TypeError('Network request failed'); });
    expect(await createDesktopClient(down).start(pairing, { requestId: 'r', repo: 'o/r', map: 1, ticket: 2, model: { instanceId: 'codex', model: 'x' } }, 'RAMON-PC')).toEqual({ kind: 'retry' });
  });
});

describe('M2 model choice', () => {
  it('defaults to the desktop’s Mid tier and sends the exact effort', () => {
    const r = resolve(catalog, { tier: 'mid', pick: null }, 'RAMON-PC');
    expect(r).toMatchObject({ live: true, text: 'GPT-6.1 Sol · High', from: 'RAMON-PC’s Mid default' });
    expect(pickRowCopy(r, 'RAMON-PC')).toEqual({ value: 'GPT-6.1 Sol · High', sub: 'RAMON-PC’s Mid default' });
  });
  it('fills in a model’s default effort, since the desktop needs one', () => {
    expect(exactChoice(catalog, { instanceId: 'codex', model: 'gpt-6.1' })).toEqual({ instanceId: 'codex', model: 'gpt-6.1', effort: { id: 'reasoningEffort', value: 'medium' } });
    expect(exactChoice(catalog, { instanceId: 'grok', model: 'grok-5' })).toEqual({ instanceId: 'grok', model: 'grok-5' });
    expect(exactChoice(catalog, { instanceId: 'codex', model: 'gone' })).toBeNull();
  });
  it('says when the chosen provider is not ready', () => {
    const r = resolve(catalog, { tier: 'mid', pick: { instanceId: 'grok', model: 'grok-5' } }, 'RAMON-PC');
    expect(r.live).toBe(false);
    expect(pickRowCopy(r, 'RAMON-PC').sub).toBe('Grok isn’t ready on RAMON-PC.');
    expect(modelText(catalog, { instanceId: 'grok', model: 'grok-5' })).toBe('Grok 5');
  });
  it('says when the desktop has no tier default', () => {
    const r = resolve({ ...catalog, tiers: {} }, { tier: 'mid', pick: null }, 'RAMON-PC');
    expect(r).toMatchObject({ live: false, exact: null });
  });
});

describe('waiting starts', () => {
  it('keeps one waiting start per ticket, and Cancel removes it', () => {
    let state = enqueue(emptyState('phone-1'), pending(226, 1));
    state = enqueue(state, pending(226, 2, { requestId: 'again' }));
    expect(state.pending.map((p) => p.requestId)).toEqual(['again']);
    expect(cancel(state, { repo: 'rabdelrhman/WAYFINDER-map', map: 217, ticket: 226 }).pending).toEqual([]);
  });

  it('survives an app restart, and is dropped for another pairing', () => {
    const state = enqueue(emptyState('phone-1'), pending(226, 1));
    const raw = JSON.stringify(state);
    expect(parseState(raw, 'phone-1').pending).toEqual(state.pending);
    expect(parseState(raw, 'phone-2').pending).toEqual([]);
    expect(parseState('not json', 'phone-1')).toEqual(emptyState('phone-1'));
  });

  it('stops sending if the paired account changes in the middle of a batch', async () => {
    const state = enqueue(enqueue(emptyState('phone-1'), pending(1, 1)), pending(2, 2));
    let paired = true;
    const start = vi.fn(async (): Promise<StartReply> => {
      paired = false;
      return { kind: 'revoked' };
    });
    const result = await sendPending({ start }, pairing, state, {
      now: Date.now, sentLater: true, current: () => paired ? state : null,
    });
    expect(start).toHaveBeenCalledTimes(1);
    expect(result.revoked).toBe(false);
  });

  it('does not send an optimistic enqueue when a catalog write completes before a failing queue write', async () => {
    const saved = emptyState('phone-1');
    const optimistic = enqueue(saved, pending(1, 1));
    const durable = new Set(saved.pending.map(p => p.requestId));
    const start = vi.fn(async (): Promise<StartReply> => ({ kind: 'retry' }));
    const send = () => sendPending({ start }, pairing, optimistic, {
      now: Date.now, sentLater: true, persisted: id => durable.has(id),
    });
    await send();
    expect(start).not.toHaveBeenCalled();
    await send();
    expect(start).not.toHaveBeenCalled();
    durable.add('r-1');
    await send();
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('preserves new requests and skips cancelled ones while awaiting an earlier start', async () => {
    let state = enqueue(enqueue(emptyState('phone-1'), pending(1, 1)), pending(2, 2));
    const start = vi.fn(async (): Promise<StartReply> => {
      state = enqueue(cancel(state, pending(2, 2)), pending(3, 3));
      return { kind: 'started', threadId: 'started-1', handOffId: 'h' };
    });
    const result = await sendPending({ start }, pairing, state, {
      now: Date.now, sentLater: true, current: () => state, onProgress: next => { state = next; },
    });
    expect(start).toHaveBeenCalledTimes(1);
    expect(result.state.pending.map(entry => entry.ticket)).toEqual([3]);
  });

  it('sends oldest first, records started and turned-down tickets, and stops when the desktop goes away', async () => {
    const replies: Record<string, StartReply> = {
      'r-233': { kind: 'rejected', why: 'It was already started on the desktop.' },
      'r-226': { kind: 'started', threadId: 'thread-226', handOffId: 'h-226' },
      'r-240': { kind: 'retry' },
      'r-241': { kind: 'started', threadId: 'x', handOffId: 'y' },
    };
    const start = vi.fn(async (_p: Pairing, request: { requestId: string }) => replies[request.requestId]!);
    let state = emptyState('phone-1');
    for (const p of [pending(240, 30), pending(226, 20), pending(233, 10), pending(241, 40)]) state = enqueue(state, p);
    const out = await sendPending({ start }, pairing, state, { now: () => 99, sentLater: true });
    expect(start.mock.calls.map(([, r]) => r.requestId)).toEqual(['r-233', 'r-226', 'r-240']);
    expect(out.state.started).toEqual([expect.objectContaining({ ticket: 226, threadId: 'thread-226', sentLater: true, at: 99 })]);
    expect(out.state.turnedDown).toEqual([expect.objectContaining({ ticket: 233, why: 'It was already started on the desktop.' })]);
    expect(out.state.pending.map((p) => p.ticket)).toEqual([240, 241]);
    expect(roundSummary(out, 'RAMON-PC')).toBe('Sent #226 to RAMON-PC. #233 didn’t start.');
  });

  it('turns a start down when its exact model is gone, offering Choose a model', () => {
    const p = pending(226, 1);
    const state = settle(enqueue(emptyState('phone-1'), p), p, { kind: 'rejected', why: 'model', model: true }, { at: 5, desktop: 'RAMON-PC', sentLater: true });
    expect(state.turnedDown).toEqual([expect.objectContaining({ ticket: 226, model: true, why: 'GPT-6.1 · Medium isn’t offered on RAMON-PC any more. Nothing was started.' })]);
    expect(state.pending).toEqual([]);
  });

  it('never marks an unconfirmed start as sent', () => {
    const p = pending(226, 1);
    const state = settle(enqueue(emptyState('phone-1'), p), p, { kind: 'unknown', why: 'unsure' }, { at: 5, desktop: 'RAMON-PC', sentLater: false });
    expect(state.started).toEqual([]);
    expect(parseState(JSON.stringify(state), 'phone-1').turnedDown).toEqual([expect.objectContaining({ ticket: 226, why: 'unsure', unknown: true })]);
  });

  it('marks a waiting start in flight before dispatch and reports uncertainty separately', async () => {
    const request = pending(226, 1);
    const onDispatch = vi.fn();
    const start = vi.fn(async (): Promise<StartReply> => {
      expect(onDispatch).toHaveBeenCalledWith(request);
      return { kind: 'unknown', why: 'No confirmation' };
    });
    const result = await sendPending({ start }, pairing, enqueue(emptyState('phone-1'), request),
      { now: Date.now, sentLater: true, onDispatch });
    expect(result.turnedDown).toEqual([]);
    expect(roundSummary(result, 'PC')).toContain('Start unconfirmed');
  });

  it('discards everything on a confirmed 401', async () => {
    const start = vi.fn(async (): Promise<StartReply> => ({ kind: 'revoked' }));
    const state = enqueue(emptyState('phone-1'), pending(226, 1));
    const out = await sendPending({ start }, pairing, state, { now: () => 1, sentLater: true });
    expect(out.revoked).toBe(true);
    expect(forget(out.state, null)).toEqual(emptyState(null));
  });
});

describe('desktop writes', () => {
  it('replays overlapping enqueue B without failed A', async () => {
    let reject!: (error: Error) => void;
    const first = new Promise<void>((_, fail) => { reject = fail; });
    let view = emptyState(pairing.phoneId);
    const save = vi.fn(async (_state: typeof view) => {}).mockReturnValueOnce(first);
    const writes = desktopWrites(view, save, next => { view = next; });
    const a = writes.commit(base => enqueue(base, pending(1, 1)));
    await Promise.resolve();
    const b = writes.commit(base => enqueue(base, pending(2, 2)));
    expect(view.pending.map(p => p.ticket)).toEqual([1, 2]);
    expect(save).toHaveBeenCalledTimes(1);
    reject(new Error('disk full'));
    expect(await Promise.all([a, b])).toEqual([false, true]);
    expect(view.pending).toEqual([pending(2, 2)]);
    expect(save).toHaveBeenLastCalledWith(view);
  });

  it('keeps a confirmed start off the waiting list after settlement storage fails', async () => {
    let view = enqueue(emptyState(pairing.phoneId), pending(1, 1));
    const writes = desktopWrites(view, async () => { throw new Error('disk full'); }, next => { view = next; });
    await sendPending({ start: async () => ({ kind: 'started', threadId: 'th', handOffId: 'h' }) }, pairing, view, {
      now: Date.now, sentLater: true, onProgress: (_, apply) => writes.commit(apply, true),
    });
    expect(await writes.finished()).toBe(false);
    expect(view.pending).toEqual([]);
    expect(view.started[0]?.threadId).toBe('th');
  });
});
