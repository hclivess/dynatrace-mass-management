/**
 * Extensions 2.0 monitoring configurations: which version each one runs, moving them to another
 * version, and moving them to another ActiveGate group.
 *
 * Dynatrace has no call that changes a configuration's scope (its ActiveGate group), so a move
 * creates a copy in the new group and then deletes the original. The original is deleted only once
 * Dynatrace has answered that the copy exists.
 *
 * Dynatrace may hide passwords when it returns a configuration. A copy made from that answer would
 * carry the mask instead of the password, so `secretFields` finds them and the caller asks for them.
 */

import { ApiError } from "./http";
import type { Dynatrace } from "./dynatrace";

export type Json = Record<string, unknown>;

export interface ExtensionConfig {
  objectId: string;
  scope?: string;
  value?: unknown;
}

const GROUP_PREFIX = "ag_group-";

export const groupScope = (group: string): string => GROUP_PREFIX + group;

/** The ActiveGate group a configuration runs on, or null when it runs on hosts. */
export function groupOf(scope?: string): string | null {
  return scope?.startsWith(GROUP_PREFIX) ? scope.slice(GROUP_PREFIX.length) : null;
}

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

export const configVersion = (c: ExtensionConfig): string => (isObject(c.value) && typeof c.value.version === "string" ? c.value.version : "");

export const configFeatureSets = (c: ExtensionConfig): string[] => (isObject(c.value) && Array.isArray(c.value.featureSets) ? c.value.featureSets.map(String) : []);

export const configEnabled = (c: ExtensionConfig): boolean => !isObject(c.value) || c.value.enabled !== false;

export function configName(c: ExtensionConfig): string {
  const description = isObject(c.value) && typeof c.value.description === "string" ? c.value.description.trim() : "";
  return description || c.objectId;
}

/** 2.10.0 is newer than 2.9.1: compares number by number. */
export function compareVersions(a: string, b: string): number {
  const left = a.split(/[.-]/);
  const right = b.split(/[.-]/);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (Number(left[i] ?? 0) || 0) - (Number(right[i] ?? 0) || 0);
    if (diff) return diff;
  }
  return 0;
}

export function newestVersion(versions: string[]): string | null {
  return versions.reduce<string | null>((best, v) => (v && (best === null || compareVersions(v, best) > 0) ? v : best), null);
}

/** Lets `size` calls run at a time. A request's 30 s timeout starts when it is sent, so hundreds at once would time out while queued. */
export function limiter(size: number): <T>(call: () => Promise<T>) => Promise<T> {
  let free = size;
  const waiting: (() => void)[] = [];
  return async (call) => {
    if (free > 0) free--;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await call();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  };
}

// ---------------------------------------------------------------------------
// Another version
// ---------------------------------------------------------------------------

/**
 * The configuration for another version. `available` is the target version's feature sets: ones it
 * no longer has are taken out, because Dynatrace rejects the whole configuration otherwise.
 * Without the list, feature sets stay as they are.
 */
export function withVersion(value: unknown, version: string, available?: string[], turnOn: string[] = []): { value: Json; dropped: string[]; added: string[] } {
  if (!isObject(value)) throw new Error("Dynatrace returned no settings for this configuration.");
  const before = Array.isArray(value.featureSets) ? value.featureSets.map(String) : [];
  const kept = available ? before.filter((f) => available.includes(f)) : before;
  const added = turnOn.filter((f) => !kept.includes(f));
  const next: Json = { ...value, version };
  if (Array.isArray(value.featureSets) || added.length) next.featureSets = [...kept, ...added];
  return { value: next, dropped: before.filter((f) => !kept.includes(f)), added };
}

// ---------------------------------------------------------------------------
// Passwords
// ---------------------------------------------------------------------------

export interface SecretField {
  path: (string | number)[];
  /** The path in words: "snmp › authentication › password". */
  label: string;
  /** False when Dynatrace returned no value at all, so the configuration may simply not use it. */
  required: boolean;
}

const MASK = /^\*{3,}.*\*{3,}$|^\*+$/;
const SECRET_NAME = /passw(or)?d|passphrase|secret|token|private_?key|api_?key/i;

/**
 * Every password-like field of a configuration. With the version's schema the fields typed
 * "secret" are known exactly; without it, their names decide. A masked value counts in both cases.
 */
export function secretFields(value: unknown, schema?: unknown): SecretField[] {
  const found = new Map<string, SecretField>();
  const add = (path: (string | number)[], required: boolean) => {
    const key = JSON.stringify(path);
    if (!found.has(key)) found.set(key, { path, label: path.map((p) => (typeof p === "number" ? `#${p + 1}` : p)).join(" › "), required });
  };
  const known = isObject(schema) && isObject(schema.properties);
  const byValue = (node: unknown, path: (string | number)[]): void => {
    if (Array.isArray(node)) node.forEach((item, i) => byValue(item, [...path, i]));
    else if (isObject(node)) for (const [key, child] of Object.entries(node)) byValue(child, [...path, key]);
    else if (typeof node === "string" && node) {
      const name = [...path].reverse().find((p) => typeof p === "string") as string | undefined;
      if (MASK.test(node) || (!known && name !== undefined && SECRET_NAME.test(name))) add(path, true);
    }
  };
  if (known) bySchema(value, schema.properties as Json, isObject(schema.types) ? schema.types : {}, [], add);
  byValue(value, []);
  return [...found.values()];
}

function bySchema(node: unknown, properties: Json, types: Json, path: (string | number)[], add: (path: (string | number)[], required: boolean) => void): void {
  if (!isObject(node)) return;
  for (const [key, property] of Object.entries(properties)) {
    if (!isObject(property)) continue;
    const child = node[key];
    if (property.type === "secret") {
      const present = child !== undefined && child !== null && child !== "";
      if (present || applies(property.precondition, node)) add([...path, key], present);
      continue;
    }
    const ref = referenced(property.type, types);
    if (ref) bySchema(child, ref, types, [...path, key], add);
    const items = isObject(property.items) ? property.items : null;
    if (items && Array.isArray(child)) {
      const itemRef = referenced(items.type, types);
      if (itemRef) child.forEach((item, i) => bySchema(item, itemRef, types, [...path, key, i], add));
      else if (items.type === "secret") child.forEach((_, i) => add([...path, key, i], true));
    }
  }
}

function referenced(type: unknown, types: Json): Json | null {
  if (!isObject(type) || typeof type.$ref !== "string") return null;
  const target = types[type.$ref.replace(/^#\/types\//, "")];
  return isObject(target) && isObject(target.properties) ? target.properties : null;
}

/** Whether a field is in use, by the schema's precondition. One we cannot read counts as in use. */
function applies(condition: unknown, siblings: Json): boolean {
  if (!isObject(condition)) return true;
  const list = Array.isArray(condition.preconditions) ? condition.preconditions : [];
  const actual = siblings[String(condition.property)];
  switch (condition.type) {
    case "EQUALS":
      return actual === condition.expectedValue;
    case "IN":
      return !Array.isArray(condition.expectedValues) || condition.expectedValues.includes(actual);
    case "NOT":
      return !isObject(condition.precondition) || !applies(condition.precondition, siblings);
    case "AND":
      return list.every((c) => applies(c, siblings));
    case "OR":
      return list.some((c) => applies(c, siblings));
    default:
      return true;
  }
}

/** A copy of the configuration with the typed passwords in place; empty entries leave it alone. */
export function withSecrets(value: unknown, secrets: { path: (string | number)[]; secret: string }[]): unknown {
  const copy = structuredClone(value);
  for (const { path, secret } of secrets) {
    if (!secret) continue;
    let node = copy as Record<string | number, unknown>;
    for (const step of path.slice(0, -1)) node = node[step] as Record<string | number, unknown>;
    node[path[path.length - 1]!] = secret;
  }
  return copy;
}

// ---------------------------------------------------------------------------
// Another ActiveGate group
// ---------------------------------------------------------------------------

/** The new configuration's id. Dynatrace can answer 207 with an error inside the list, so the status alone proves nothing. */
export function createdId(response: unknown): string {
  const entry = Array.isArray(response) ? (response[0] as unknown) : response;
  if (isObject(entry)) {
    const failed = isObject(entry.error) || (typeof entry.code === "number" && entry.code >= 300);
    if (!failed && typeof entry.objectId === "string" && entry.objectId) return entry.objectId;
    const why = entryError(entry);
    if (why) throw new Error(why);
  }
  throw new Error("Dynatrace did not confirm the new configuration.");
}

function entryError(entry: Json): string {
  const error = isObject(entry.error) ? entry.error : {};
  const violations = (Array.isArray(error.constraintViolations) ? error.constraintViolations : [])
    .filter(isObject)
    .map((v) => (v.path ? `${String(v.path)}: ${String(v.message)}` : String(v.message)));
  return [error.message, ...violations].filter(Boolean).join(" · ");
}

/** Creates the configuration in the other group, then deletes the original. Says exactly what is left when a step fails. */
export async function moveConfig(client: Pick<Dynatrace, "createExtensionConfigs" | "deleteExtensionConfig">, extension: string, config: ExtensionConfig, value: unknown, group: string): Promise<string> {
  let id: string;
  try {
    id = createdId(await client.createExtensionConfigs(extension, [{ scope: groupScope(group), value }]));
  } catch (error) {
    const unknown = !(error instanceof ApiError) ? false : error.status === 0 || error.status >= 500;
    let message = (error as Error).message;
    if (error instanceof ApiError && Array.isArray(error.body) && isObject(error.body[0])) message = entryError(error.body[0]) || message;
    throw new Error(`Not moved, the original still runs. ${message}${unknown ? ` Dynatrace may still have created the copy: check ${group} before trying again.` : ""}`);
  }
  try {
    await client.deleteExtensionConfig(extension, config.objectId);
  } catch (error) {
    throw new Error(`Created ${id} in ${group}, but the original ${config.objectId} could not be deleted, so both run now. Delete the original in Dynatrace. ${(error as Error).message}`);
  }
  return `moved to ${group} as ${id}, original deleted`;
}
