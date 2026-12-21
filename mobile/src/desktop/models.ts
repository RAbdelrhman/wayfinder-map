// M2 (#224): the start alert names the exact model; the Model page lists the tier defaults, then every
// model the desktop offers by provider, then the picked model's effort. The phone sends exactly that.
import { findModel } from '../shared';
import type { CatalogModel, CatalogProvider, ModelChoice, Tier } from '../shared';
import type { PhoneCatalog } from './client';

export const TIERS: readonly Tier[] = ['simple', 'mid', 'hard'];
export const TIER_LABEL: Record<Tier, string> = { simple: 'Simple', mid: 'Mid', hard: 'Hard' };

/** A start's model: one of the desktop's tier defaults, or a model picked for this start. */
export type StartChoice = { tier: Tier; pick: ModelChoice | null };

export const defaultChoice = (): StartChoice => ({ tier: 'mid', pick: null });

export function lookup(catalog: PhoneCatalog, ref: ModelChoice | null | undefined): { provider: CatalogProvider; model: CatalogModel } | null {
  if (!ref) return null;
  const model = findModel(catalog, ref);
  const provider = catalog.providers.find((p) => p.instanceId === ref.instanceId);
  return model && provider ? { provider, model } : null;
}

/** The effort a choice runs at: its own, else the model's default, else the first option. */
export function effortOf(model: CatalogModel, ref: ModelChoice): string | null {
  const effort = model.effort;
  if (!effort) return null;
  const own = ref.effort?.value;
  if (own && effort.options.some((o) => o.id === own)) return own;
  if (effort.defaultValue && effort.options.some((o) => o.id === effort.defaultValue)) return effort.defaultValue;
  return effort.options[0]?.id ?? null;
}

/** "GPT‑6.1 Sol · High", or the model's name when it has no effort. Null when the catalog lacks it. */
export function modelText(catalog: PhoneCatalog, ref: ModelChoice | null | undefined): string | null {
  const found = lookup(catalog, ref);
  if (!found || !ref) return null;
  const value = effortOf(found.model, ref);
  const label = found.model.effort?.options.find((o) => o.id === value)?.label;
  return label ? `${found.model.name} · ${label}` : found.model.name;
}

/**
 * The exact request a choice sends (#230: supply an exact effort whenever the model has a descriptor),
 * or null when the catalog no longer has the model.
 */
export function exactChoice(catalog: PhoneCatalog, ref: ModelChoice | null | undefined): ModelChoice | null {
  const found = lookup(catalog, ref);
  if (!found || !ref) return null;
  const value = effortOf(found.model, ref);
  return found.model.effort && value
    ? { instanceId: ref.instanceId, model: ref.model, effort: { id: found.model.effort.id, value } }
    : { instanceId: ref.instanceId, model: ref.model };
}

export type Resolved = {
  /** The model ref the choice points at, if any. */
  ref: ModelChoice | null;
  exact: ModelChoice | null;
  text: string | null;
  /** Offered and its provider is ready: the start can go. */
  live: boolean;
  providerName: string | null;
  /** Where the model comes from, for the Model row's second line. */
  from: string;
};

export function resolve(catalog: PhoneCatalog, choice: StartChoice, desktop: string): Resolved {
  const ref = choice.pick ?? catalog.tiers[choice.tier] ?? null;
  const found = lookup(catalog, ref);
  return {
    ref,
    exact: exactChoice(catalog, ref),
    text: modelText(catalog, ref),
    live: !!found && found.provider.ready,
    providerName: found?.provider.name ?? null,
    from: choice.pick ? 'Chosen for this start' : `${desktop}’s ${TIER_LABEL[choice.tier]} default`,
  };
}

/** The Model row's value and second line, as the prototype's pickRow writes them. */
export function pickRowCopy(r: Resolved, desktop: string): { value: string; sub: string } {
  if (r.live && r.text) return { value: r.text, sub: r.from };
  const sub = r.ref
    ? `${r.providerName ? `${r.providerName} isn’t ready` : 'Not offered'} on ${desktop}.`
    : `No model set on ${desktop}.`;
  return { value: r.text ?? 'Choose a model', sub };
}

/** The Model page's subtitle for one model. */
export function modelSub(provider: CatalogProvider, model: CatalogModel, desktop: string): string {
  if (!provider.ready) return `Not ready on ${desktop}`;
  if (!model.effort) return 'No reasoning setting';
  const def = effortOf(model, { instanceId: provider.instanceId, model: model.slug });
  const label = model.effort.options.find((o) => o.id === def)?.label;
  return label ? `${model.effort.label}: ${label} unless you change it` : model.effort.label;
}
