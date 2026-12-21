// The phone's side of #230's paired-desktop contract (docs/design/phone-desktop-api.md).
import { parseWatch } from './Watch';
import type { TicketRef } from './state';
import type { ModelCatalog, ModelChoice, Tier } from '../shared';

export type Pairing = {
  address: string;
  token: string;
  /** The desktop's own id for this phone, from POST /v1/pair. */
  phoneId: string;
  name: string;
  pairedAt: number;
};

/** GET /v1/models: the shared ModelCatalog, plus Settings → Tasks' tier models on that desktop. */
export type PhoneCatalog = ModelCatalog & { tiers: Partial<Record<Tier, ModelChoice>> };

export type StartRequest = {
  requestId: string;
  repo: string;
  map: number;
  ticket: number;
  model: ModelChoice;
};

/** What a start came to, as far as the phone can tell. */
export type StartReply =
  | { kind: 'started'; threadId: string | null; handOffId: string | null }
  /** Nothing ran. `model` marks M2's "the model is gone" case. */
  | { kind: 'rejected'; why: string; model?: true }
  /** The desktop couldn't confirm either way (start_unknown): never shown as sent. */
  | { kind: 'unknown'; why: string }
  /** Not dispatched: keep the start and send it again later with the same request ID. */
  | { kind: 'retry' }
  /** A confirmed 401: this pairing was revoked on the desktop. */
  | { kind: 'revoked' };

export class DesktopUnreachable extends Error {
  constructor() {
    super('Desktop unreachable');
  }
}
export class DesktopRevoked extends Error {
  constructor() {
    super('Desktop revoked this phone');
  }
}
export type PairRefusal = 'used' | 'expired' | 'invalid' | 'busy';
export class PairRefused extends Error {
  constructor(readonly reason: PairRefusal) {
    super(`Pairing refused: ${reason}`);
  }
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

function parseCatalog(value: unknown): PhoneCatalog | null {
  const raw = record(value);
  if (!Array.isArray(raw.providers)) return null;
  const providers: ModelCatalog['providers'] = [];
  for (const p of raw.providers) {
    const provider = record(p);
    const instanceId = text(provider.instanceId);
    const name = text(provider.name);
    if (!instanceId || !name || !Array.isArray(provider.models)) continue;
    const models: ModelCatalog['providers'][number]['models'] = [];
    for (const m of provider.models) {
      const model = record(m);
      const slug = text(model.slug);
      if (!slug) continue;
      const effort = record(model.effort);
      const options = Array.isArray(effort.options)
        ? effort.options.map(record).flatMap((o) => (text(o.id) ? [{ id: o.id as string, label: text(o.label) ?? (o.id as string) }] : []))
        : [];
      models.push({
        slug,
        name: text(model.name) ?? slug,
        isDefault: model.isDefault === true,
        effort:
          text(effort.id) && options.length
            ? { id: effort.id as string, label: text(effort.label) ?? 'Effort', options, defaultValue: text(effort.defaultValue) }
            : null,
      });
    }
    providers.push({ instanceId, name, ready: provider.ready === true, models });
  }
  const tiers: PhoneCatalog['tiers'] = {};
  const rawTiers = record(raw.tiers);
  for (const tier of ['simple', 'mid', 'hard'] as const) {
    const choice = record(rawTiers[tier]);
    const instanceId = text(choice.instanceId);
    const model = text(choice.model);
    if (!instanceId || !model) continue;
    const effort = record(choice.effort);
    tiers[tier] = {
      instanceId,
      model,
      ...(text(effort.id) && text(effort.value) ? { effort: { id: effort.id as string, value: effort.value as string } } : {}),
    };
  }
  return { providers, tiers };
}

export type DesktopClient = ReturnType<typeof createDesktopClient>;

/** Every call either answers, throws DesktopRevoked on a confirmed 401, or throws DesktopUnreachable. */
export function createDesktopClient(fetcher: Fetch, timeoutMs = 10_000) {
  async function call(address: string, path: string, init: RequestInit = {}, token?: string): Promise<{ status: number; body: Record<string, unknown> }> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Some transports ignore abort once headers arrive. Bound both waits.
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new DesktopUnreachable());
        controller.abort();
      }, timeoutMs);
    });
    try {
      const response = await Promise.race([deadline, fetcher(`${address}${path}`, {
        ...init,
        signal: controller.signal,
        headers: {
          ...init.headers,
          Accept: 'application/json',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      })]);
      // An empty or non-JSON body still has a status.
      const body = await Promise.race([deadline, response.json().catch(() => null)]);
      return { status: response.status, body: record(body) };
    } catch {
      throw new DesktopUnreachable();
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    /** The desktop's name, for "Pair with …?" before a code is spent. */
    async desktopName(address: string): Promise<string> {
      const reply = await call(address, '/v1/desktop');
      // The original pairing endpoint predates the desktop-name route. Show
      // its address for confirmation and still require the one-time code.
      if (reply.status === 401 && reply.body.error === 'Phone is not paired.')
        return new URL(address).hostname;
      const name = text(reply.body.name);
      if (reply.status !== 200 || !name) throw new DesktopUnreachable();
      return name;
    },

    async pair(address: string, code: string, phone: { name: string; model: string }): Promise<{ token: string; phoneId: string }> {
      const reply = await call(address, '/v1/pair', { method: 'POST', body: JSON.stringify({ code, name: phone.name, model: phone.model }) });
      if (reply.status === 200) {
        const token = text(reply.body.token);
        const phoneId = text(record(reply.body.phone).id);
        if (token && phoneId) return { token, phoneId };
        throw new DesktopUnreachable();
      }
      if (reply.status === 401) {
        const reason = reply.body.reason;
        throw new PairRefused(reason === 'used' || reason === 'expired' ? reason : 'invalid');
      }
      if (reply.status === 429) throw new PairRefused('busy');
      throw new DesktopUnreachable();
    },

    async unpair(pairing: Pairing): Promise<void> {
      const reply = await call(pairing.address, '/v1/pair', { method: 'DELETE' }, pairing.token);
      // Already revoked is as good as unpaired.
      if (reply.status !== 200 && reply.status !== 401) throw new DesktopUnreachable();
    },

    async watch(pairing: Pairing, ref: TicketRef) {
      const query = `repo=${encodeURIComponent(ref.repo)}&map=${ref.map}&ticket=${ref.ticket}`;
      const reply = await call(pairing.address, `/v1/watch?${query}`, { method: 'GET', cache: 'no-store', headers: { 'Cache-Control': 'no-store' } }, pairing.token);
      if (reply.status === 401) throw new DesktopRevoked();
      const result = reply.status === 200 ? parseWatch(reply.body, ref) : null;
      if (!result) throw new DesktopUnreachable();
      return result;
    },

    async models(pairing: Pairing): Promise<PhoneCatalog> {
      const reply = await call(pairing.address, '/v1/models', {}, pairing.token);
      if (reply.status === 401) throw new DesktopRevoked();
      const catalog = reply.status === 200 ? parseCatalog(reply.body) : null;
      if (!catalog) throw new DesktopUnreachable();
      return catalog;
    },

    async start(pairing: Pairing, request: StartRequest, desktop: string): Promise<StartReply> {
      let reply: { status: number; body: Record<string, unknown> };
      try {
        reply = await call(pairing.address, '/v1/start', { method: 'POST', body: JSON.stringify(request) }, pairing.token);
      } catch (error) {
        if (error instanceof DesktopUnreachable) return { kind: 'retry' };
        throw error;
      }
      return startReply(reply, desktop);
    },
  };
}

/** How the phone reads a POST /v1/start answer. Exported for tests. */
export function startReply(reply: { status: number; body: Record<string, unknown> }, desktop: string): StartReply {
  const { status, body } = reply;
  const code = text(body.code);
  const error = text(body.error);
  if (status === 401) return { kind: 'revoked' };
  if (status === 200) {
    const threadId = text(body.threadId)?.trim();
    if (threadId && (body.rung === undefined || body.rung === 'thread'))
      return { kind: 'started', threadId, handOffId: text(body.handOffId) };
    return { kind: 'unknown', why: `No thread was confirmed. Check T3 Code on ${desktop} before trying again.` };
  }
  if (code === 'start_not_dispatched') return { kind: 'retry' };
  if (code === 'start_unknown')
    return { kind: 'unknown', why: `${desktop} couldn’t confirm whether it started. Check T3 Code on ${desktop} before starting it again.` };
  if (code === 'model_unavailable') return { kind: 'rejected', why: 'model', model: true };
  if (code === 'workspace_unavailable') return { kind: 'rejected', why: `${desktop} has no local clone of this repository. Choose one in Wayfinder on ${desktop}.` };
  if (status === 409 || status === 404 || status === 400) return { kind: 'rejected', why: error ?? `${desktop} turned this start down.` };
  // A 5xx without a code is the desktop failing before it reserved anything: keep the start.
  return { kind: 'retry' };
}
