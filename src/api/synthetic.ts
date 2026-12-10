/**
 * Synthetic monitor definitions (Synthetic API v1) changed in bulk: tags, outage alerting, and the
 * environment-specific parts removed so a monitor can be created somewhere else.
 */

export interface MonitorTag { key: string; value?: string; context?: string; source?: string }
type Definition = Record<string, unknown>;

/** "release, env:prod , team:checkout" → tags. Splits on the first colon only. */
export function parseTags(text: string): MonitorTag[] {
  return text
    .split(/[,\n]/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => {
      const at = t.indexOf(":");
      return at < 0 ? { key: t } : { key: t.slice(0, at).trim(), value: t.slice(at + 1).trim() };
    })
    .filter((t) => t.key);
}

export const tagText = (t: MonitorTag) => (t.value ? `${t.key}:${t.value}` : t.key);

const same = (a: MonitorTag, b: MonitorTag) => a.key === b.key && (b.value === undefined || a.value === b.value);

/**
 * Adds and removes manual tags. Tags that rules applied (source AUTO / RULE_BASED) are not the
 * monitor's own and stay; removing them has to happen in the auto-tag rule.
 */
export function withTags(def: Definition, add: MonitorTag[], remove: MonitorTag[]): { definition: Definition; added: string[]; removed: string[] } {
  const current = ((def.tags as MonitorTag[] | undefined) ?? []).map((t) => ({ ...t }));
  const removed: string[] = [];
  const kept = current.filter((t) => {
    const manual = !t.source || t.source === "USER";
    const drop = manual && remove.some((r) => same(t, r));
    if (drop) removed.push(tagText(t));
    return !drop;
  });
  const added: string[] = [];
  for (const t of add) {
    if (kept.some((k) => k.key === t.key && (k.value ?? "") === (t.value ?? ""))) continue;
    kept.push({ context: "CONTEXTLESS", key: t.key, ...(t.value ? { value: t.value } : {}), source: "USER" });
    added.push(tagText(t));
  }
  return { definition: { ...def, tags: kept }, added, removed };
}

/** Whether a failing monitor opens a problem: global and local outage handling together. */
export function alertingOn(def: Definition): boolean {
  const o = (def.anomalyDetection as { outageHandling?: { globalOutage?: boolean; localOutage?: boolean } } | undefined)?.outageHandling;
  return Boolean(o?.globalOutage || o?.localOutage);
}

export function withAlerting(def: Definition, on: boolean): Definition {
  const anomaly = (def.anomalyDetection as Record<string, unknown> | undefined) ?? {};
  const outage = (anomaly.outageHandling as Record<string, unknown> | undefined) ?? {};
  return { ...def, anomalyDetection: { ...anomaly, outageHandling: { ...outage, globalOutage: on, localOutage: on } } };
}

/** Execution frequencies the Synthetic API accepts, in minutes; 0 means on demand only. */
export const FREQUENCIES = [0, 1, 2, 5, 10, 15, 30, 60, 120, 240];

export function frequencyLabel(minutes: unknown): string {
  if (typeof minutes !== "number") return "(unknown)";
  if (minutes === 0) return "on demand only";
  return minutes % 60 === 0 && minutes >= 60 ? `every ${minutes / 60} h` : `every ${minutes} min`;
}

/** The definition with a new frequency. Browser monitors run at most every 5 minutes. */
export function withFrequency(def: Definition, minutes: number): Definition {
  if (!FREQUENCIES.includes(minutes)) throw new Error(`${minutes} min is not a frequency Dynatrace offers.`);
  if (def.type === "BROWSER" && minutes > 0 && minutes < 5) throw new Error("Browser monitors run at most every 5 minutes.");
  return { ...def, frequencyMin: minutes };
}

/**
 * The definition without what belongs to the source environment: its ID, the zones and apps
 * Dynatrace assigned, and the step list it derives from the script. Private locations keep their
 * IDs; the target rejects them if it does not have them, and the copy reports that.
 */
export function portable(def: Definition): Definition {
  const { entityId: _id, createdFrom: _from, managementZones: _mz, automaticallyAssignedApps: _apps, requests: _requests, events: _events, ...rest } = def;
  return { ...rest, tags: ((def.tags as MonitorTag[] | undefined) ?? []).filter((t) => !t.source || t.source === "USER") };
}

/**
 * Adds and removes locations. A monitor keeps at least one location; a local-outage rule
 * ("alert if N locations fail") is lowered when fewer than N locations remain, which Dynatrace
 * would otherwise reject.
 */
export function withLocations(def: Definition, add: string[], remove: string[]): { definition: Definition; added: string[]; removed: string[]; threshold?: number } {
  const before = Array.isArray(def.locations) ? (def.locations as string[]) : [];
  const after = [...before.filter((l) => !remove.includes(l)), ...add.filter((l) => !before.includes(l))];
  if (!after.length) throw new Error("This would leave the monitor without a location; it needs at least one.");
  const added = after.filter((l) => !before.includes(l));
  const removed = before.filter((l) => !after.includes(l));
  const anomaly = (def.anomalyDetection ?? {}) as Definition;
  const outage = (anomaly.outageHandling ?? {}) as Definition;
  const policy = outage.localOutagePolicy as { affectedLocations?: number } | undefined;
  let threshold: number | undefined;
  let next = outage;
  if (policy?.affectedLocations && policy.affectedLocations > after.length) {
    threshold = after.length;
    next = { ...outage, localOutagePolicy: { ...policy, affectedLocations: threshold } };
  }
  return { definition: { ...def, locations: after, ...(next !== outage ? { anomalyDetection: { ...anomaly, outageHandling: next } } : {}) }, added, removed, threshold };
}
