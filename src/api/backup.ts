/**
 * Backing up every Settings 2.0 object of an environment to one file, and restoring from it by
 * comparing the file with what is there now: only objects that changed or are gone are written.
 */
import type { Dynatrace } from "./dynatrace";
import { MASK } from "./extensions";
import { settingsResults } from "./outcomes";
import type { SettingsObject } from "./types";

export interface SettingsBackup {
  kind: "dmm-settings-backup";
  version: 1;
  created: string;
  environment: string;
  objects: SettingsObject[];
  /** Schemas that could not be read (completely), so the file never passes for more than it is. */
  failed: { schemaId: string; message: string }[];
}

/** Schemas asked for in one request; most have few objects, so this saves hundreds of calls. */
const SCHEMAS_PER_CALL = 20;

/** Every object of the given schemas. A request that fails is repeated schema by schema to find the culprit. */
export async function readSchemas(client: Dynatrace, schemaIds: string[], onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<Pick<SettingsBackup, "objects" | "failed">> {
  const objects: SettingsObject[] = [];
  const failed: SettingsBackup["failed"] = [];
  let done = 0;
  const read = async (ids: string[]): Promise<void> => {
    let message: string;
    try {
      const page = await client.settingsPage(ids.join(","), undefined, signal);
      if (!page.truncated) return void objects.push(...page.items);
      if (ids.length === 1) objects.push(...page.items);
      message = `only the first ${page.items.length} objects were read`;
    } catch (error) {
      signal?.throwIfAborted();
      message = (error as Error).message;
    }
    if (ids.length === 1) failed.push({ schemaId: ids[0]!, message });
    else await Promise.all(ids.map((id) => read([id])));
  };
  const chunks: string[][] = [];
  for (let i = 0; i < schemaIds.length; i += SCHEMAS_PER_CALL) chunks.push(schemaIds.slice(i, i + SCHEMAS_PER_CALL));
  await Promise.all(chunks.map(async (chunk) => {
    await read(chunk);
    done += chunk.length;
    onProgress?.(done, schemaIds.length);
  }));
  objects.sort((a, b) => a.schemaId.localeCompare(b.schemaId) || a.scope.localeCompare(b.scope));
  return { objects, failed };
}

export function parseBackup(text: string): SettingsBackup {
  let parsed: Partial<SettingsBackup> | null;
  try {
    parsed = JSON.parse(text) as Partial<SettingsBackup> | null;
  } catch {
    throw new Error("This file is not JSON.");
  }
  if (parsed?.kind !== "dmm-settings-backup" || !Array.isArray(parsed.objects)) throw new Error("This is not a settings backup. For files from Export, use Import JSON…");
  if (parsed.version !== 1) throw new Error(`This backup has version ${String(parsed.version)}, which this DMM does not know. Update DMM.`);
  const bad = parsed.objects.findIndex((o) => !o || typeof o.schemaId !== "string" || typeof o.scope !== "string" || o.value === undefined);
  if (bad >= 0) throw new Error(`Object ${bad + 1} in the backup has no schema, scope or value.`);
  return { created: "", environment: "", failed: [], ...parsed } as SettingsBackup;
}

export interface RestoreItem {
  saved: SettingsObject;
  /** The object to put back to its saved value; null when it is gone and will be created. */
  current: SettingsObject | null;
  /** Dynatrace hides secrets when settings are read, so such an object cannot be written back. */
  masked: boolean;
}

/**
 * What differs from the backup. Objects are matched by ID, then by schema, scope and summary,
 * when exactly one on each side has them (an object deleted and made again, or another environment).
 */
export function planRestore(saved: SettingsObject[], now: SettingsObject[]): { items: RestoreItem[]; unchanged: number } {
  const byId = new Map(now.map((o) => [o.objectId, o]));
  const savedIds = new Set(saved.map((o) => o.objectId));
  const key = (o: SettingsObject) => JSON.stringify([o.schemaId, o.scope, o.summary ?? ""]);
  const group = (list: SettingsObject[]) => {
    const groups = new Map<string, SettingsObject[]>();
    for (const o of list) groups.set(key(o), [...(groups.get(key(o)) ?? []), o]);
    return groups;
  };
  const freeNow = group(now.filter((o) => !savedIds.has(o.objectId)));
  const freeSaved = group(saved.filter((o) => !byId.has(o.objectId)));
  const items: RestoreItem[] = [];
  let unchanged = 0;
  for (const o of saved) {
    const same = freeNow.get(key(o));
    const current = byId.get(o.objectId) ?? (same?.length === 1 && freeSaved.get(key(o))?.length === 1 ? same[0]! : null);
    if (current && canonical(current.value) === canonical(o.value)) unchanged++;
    else items.push({ saved: o, current, masked: hasMask(o.value) });
  }
  return { items, unchanged };
}

/** Writes one object back: its old value into the existing object, or a new object. */
export async function restoreObject(client: Dynatrace, item: RestoreItem): Promise<unknown> {
  const { saved, current } = item;
  if (current) return client.updateSetting(current.objectId, saved.value, saved.schemaVersion);
  const [result] = await settingsResults(() => client.writeSettings([{ schemaId: saved.schemaId, scope: saved.scope, value: saved.value, ...(saved.schemaVersion ? { schemaVersion: saved.schemaVersion } : {}) }]));
  if (!result || result.code >= 300) {
    const details = (result?.error?.constraintViolations ?? []).map((v) => v.message);
    throw new Error([result?.error?.message ?? "The API sent no answer for this object.", ...details].join(" · "));
  }
  return result;
}

function hasMask(value: unknown): boolean {
  if (typeof value === "string") return MASK.test(value);
  return typeof value === "object" && value !== null && Object.values(value).some(hasMask);
}

/** JSON with sorted keys, so key order never counts as a change. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v);
}
