/** Copying Settings 2.0 objects to another scope, or to another environment (kept apart from the page for tests). */
import type { Dynatrace } from "./dynatrace";
import { settingsResults } from "./outcomes";
import type { SettingsObject, SettingsWrite } from "./types";

export const SCOPE_LABELS = {
  environment: "Whole environment",
  HOST_GROUP: "Host groups",
  HOST: "Hosts",
  KUBERNETES_CLUSTER: "Kubernetes clusters",
  CLOUD_APPLICATION_NAMESPACE: "Kubernetes namespaces",
  PROCESS_GROUP: "Process groups",
};

export type ScopeKind = keyof typeof SCOPE_LABELS;

/** "host group", "Kubernetes cluster": one scope of a kind, in a sentence. */
export function scopeNoun(kind: ScopeKind): string {
  const noun = SCOPE_LABELS[kind].replace(/s$/, "");
  return noun.startsWith("Kubernetes") ? noun : noun.toLowerCase();
}

/** The scopes to write to: "environment", or the IDs in the text (separated by spaces, commas or lines). */
export function parseScopes(kind: ScopeKind, text: string): string[] {
  if (kind === "environment") return ["environment"];
  const ids = [...new Set(text.split(/[\s,;]+/).filter(Boolean).map((id) => id.toUpperCase()))];
  const bad = ids.find((id) => !new RegExp(`^${kind}-[0-9A-F]{16}$`).test(id));
  if (bad) throw new Error(`"${bad}" is not a ${scopeNoun(kind)} ID: it must look like ${kind}-0123456789ABCDEF.`);
  return ids;
}

export interface ScopeCopyResult {
  scope: string;
  created: number;
  skipped: number;
  failed: string[];
}

/**
 * Copies objects to one scope: existing ones are skipped, the rest validated first, valid ones
 * written. `client` is the target; `sameEnvironment` is false when the objects come from another
 * one, where an equal scope is the point of the copy and not the object itself.
 */
export async function copyToScope(client: Dynatrace, objects: SettingsObject[], scope: string, skipExisting: boolean, sameEnvironment = true): Promise<ScopeCopyResult> {
  const result: ScopeCopyResult = { scope, created: 0, skipped: 0, failed: [] };
  const label = (o?: SettingsObject) => (o?.summary ?? "").replace(/<[^>]*>/g, "").trim() || "object";
  try {
    const schemaIds = [...new Set(objects.map((o) => o.schemaId))];
    const there = (await client.settings(schemaIds.join(","), scope)).filter((o) => o.scope === scope);
    const names = new Set(there.map((o) => `${o.schemaId}\n${o.summary}`));
    // A schema that holds one object per scope would overwrite the target's own object. That only
    // happens between environments, and only when the person chose not to skip existing ones.
    const single = new Set<string>();
    for (const id of schemaIds) if ((await client.schema(id)).multiObject === false) single.add(id);
    const taken = new Set((sameEnvironment || skipExisting ? there : []).map((o) => o.schemaId).filter((id) => single.has(id)));
    const sources = objects.filter((o) => {
      const skip = (sameEnvironment && o.scope === scope) || taken.has(o.schemaId) || (skipExisting && names.has(`${o.schemaId}\n${o.summary}`));
      if (skip) result.skipped++;
      else if (single.has(o.schemaId)) taken.add(o.schemaId);
      return !skip;
    });
    const writes = sources.map((o): SettingsWrite => ({ schemaId: o.schemaId, scope, value: o.value }));
    if (!writes.length) return result;
    const valid: number[] = [];
    (await settingsResults(() => client.writeSettings(writes, true))).forEach((r, i) => {
      if (r.code < 300) valid.push(i);
      else result.failed.push(`${label(sources[i])}: ${r.error?.message ?? r.code}`);
    });
    if (!valid.length) return result;
    (await settingsResults(() => client.writeSettings(valid.map((i) => writes[i]!)))).forEach((r, n) => {
      if (r.code < 300) result.created++;
      else result.failed.push(`${label(sources[valid[n]!])}: ${r.error?.message ?? r.code}`);
    });
  } catch (error) {
    result.failed.push((error as Error).message);
  }
  return result;
}
