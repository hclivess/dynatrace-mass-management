/**
 * Process group availability alerting (builtin:availability.process-group-alerting), which
 * Dynatrace only offers per process group in its UI. One settings object per process group,
 * scoped to the group's entity ID.
 */

import type { SettingsObject } from "./types";

export const PG_ALERTING = "builtin:availability.process-group-alerting";

export type PgAlertingMode = "off" | "ON_PGI_UNAVAILABILITY" | "ON_INSTANCE_COUNT_VIOLATION";

export interface PgAlertingValue {
  enabled: boolean;
  alertingMode?: "ON_PGI_UNAVAILABILITY" | "ON_INSTANCE_COUNT_VIOLATION";
  minimumInstanceThreshold?: number;
}

export function pgAlertingValue(mode: PgAlertingMode, threshold: number): PgAlertingValue {
  if (mode === "off") return { enabled: false };
  if (mode === "ON_INSTANCE_COUNT_VIOLATION") {
    if (!Number.isInteger(threshold) || threshold < 1) throw new Error("The minimum number of instances must be a whole number of 1 or more.");
    return { enabled: true, alertingMode: mode, minimumInstanceThreshold: threshold };
  }
  return { enabled: true, alertingMode: mode };
}

/** How a value reads in previews and results. */
export function describePgAlerting(value: Partial<PgAlertingValue> | undefined): string {
  if (!value?.enabled) return "off";
  if (value.alertingMode === "ON_INSTANCE_COUNT_VIOLATION") return `alert below ${value.minimumInstanceThreshold ?? "?"} instance(s)`;
  return "alert if any instance is unavailable";
}

export interface PgAlertingStep<E> {
  entity: E;
  /** The object to update, or none to create one. */
  existing?: SettingsObject;
  before: string;
  after: string;
  /** False when the group already has this setting. */
  changes: boolean;
}

/** Pairs each process group with its current object and says what changes. */
export function planPgAlerting<E extends { entityId: string }>(groups: E[], objects: SettingsObject[], value: PgAlertingValue): PgAlertingStep<E>[] {
  const byScope = new Map(objects.filter((o) => o.schemaId === PG_ALERTING).map((o) => [o.scope, o]));
  const after = describePgAlerting(value);
  return groups.map((entity) => {
    const existing = byScope.get(entity.entityId);
    const before = describePgAlerting(existing?.value as PgAlertingValue | undefined);
    return { entity, existing, before, after, changes: before !== after };
  });
}
