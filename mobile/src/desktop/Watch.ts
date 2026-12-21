import type { TicketRef } from './state';

type Data = Record<string, unknown>;
const object = (value: unknown): Data =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Data : {};
const string = (value: unknown) => typeof value === 'string' ? value : '';
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

export function parseWatch(body: Data, ref: TicketRef) {
  const hand = object(body.handOff);
  const threadId = string(hand.threadId);
  if (!threadId || string(hand.repo).toLowerCase() !== ref.repo.toLowerCase() ||
      hand.mapNumber !== ref.map || hand.ticketNumber !== ref.ticket) return null;

  const session = object(body.session);
  const projection = object(session.projection ?? session);
  const thread = object(projection.thread);
  if (!Object.keys(projection).length ||
      [thread.id, thread.threadId, projection.threadId, session.threadId].some(id => id != null && id !== threadId)) return null;

  const rows: { label: string; text: string; time: number }[] = [];
  function append(value: unknown, activity: boolean) {
    const entry = object(value);
    if (entry.threadId != null && entry.threadId !== threadId) return;
    const item = object(entry.item ?? entry);
    if (item.threadId != null && item.threadId !== threadId) return;
    const kind = string(item.kind ?? item.type);
    if (activity && /message/i.test(kind) && list(projection.messages).length) return;
    const text = string(value) || string(item.text) || string(item.content) ||
      list(item.content).map(part => string(object(part).text)).join('') ||
      string(item.summary) || string(item.title) || string(item.toolName) || string(item.name) || kind;
    if (!text) return;
    const at = entry.createdAt ?? item.createdAt ?? item.startedAt ?? entry.timestamp;
    rows.push({
      label: string(item.role) || (activity ? 'Activity' : 'Message'),
      text: activity && string(item.status) ? `${text} ? ${string(item.status)}` : text,
      time: typeof at === 'number' ? at : Date.parse(string(at)) || 0,
    });
  }
  for (const message of list(projection.messages ?? thread.messages)) append(message, false);
  for (const item of list(projection.visibleTurnItems ?? projection.turnItems ?? projection.activities ?? projection.activity)) append(item, true);
  rows.sort((a, b) => a.time - b.time);
  const status = string(hand.status) || string(object(thread.session).status) || string(thread.status) || string(projection.status);
  return { threadId, status: status || 'Unknown', rows, session };
}

export type WatchSnapshot = NonNullable<ReturnType<typeof parseWatch>>;
