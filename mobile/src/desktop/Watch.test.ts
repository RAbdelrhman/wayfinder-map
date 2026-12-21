import { expect, it, vi } from 'vitest';
import { createDesktopClient, DesktopRevoked, DesktopUnreachable } from './client';
import { parseWatch } from './Watch';

const ref = { repo: 'Owner/r', map: 217, ticket: 230 };
const pairing = { name: 'PC', address: 'http://desktop', phoneId: 'p', token: 'secret', pairedAt: 1 };
const handOff = { repo: 'owner/r', mapNumber: 217, ticketNumber: 230, threadId: 't', status: 'running' };
const projection = {
  thread: { id: 't' },
  messages: [{ role: 'assistant', text: 'Finished', createdAt: 3 }, { text: 'Started', createdAt: 1 }, { threadId: 'other', text: 'excluded' }],
  visibleTurnItems: [{ kind: 'tool', title: 'Build', createdAt: 2 }],
};
const session = { snapshotSequence: 3, projection };

it('reads only the paired ticket and orders activity alongside messages', async () => {
  const fetcher = vi.fn(async () => Response.json({ handOff, session }));
  const result = await createDesktopClient(fetcher).watch(pairing, ref);
  expect(fetcher).toHaveBeenCalledExactlyOnceWith('http://desktop/v1/watch?repo=Owner%2Fr&map=217&ticket=230',
    expect.objectContaining({ method: 'GET', cache: 'no-store', headers: expect.objectContaining({ Authorization: 'Bearer secret' }) }));
  expect(result.session).toEqual(session);
  expect(result.status).toBe('running');
  expect(result.rows.map(row => row.text)).toEqual(['Started', 'Build', 'Finished']);
});

it.each([{ repo: 'other/r' }, { mapNumber: 1 }, { ticketNumber: 1 }, { threadId: 'other' }])('rejects mismatched scope %j', change => {
  expect(parseWatch({ handOff: { ...handOff, ...change }, session }, ref)).toBeNull();
});

it.each([401, 503, 200])('distinguishes revocation from unavailable or malformed responses (%i)', async status => {
  const client = createDesktopClient(async () => Response.json({}, { status }));
  await expect(client.watch(pairing, ref)).rejects.toBeInstanceOf(status === 401 ? DesktopRevoked : DesktopUnreachable);
});
