/**
 * What the API answered for each object a change touched, so the result dialog can show it row by
 * row: the object's name, whether it worked, the API's own message, and the raw response.
 *
 * Calls that change one object at a time go through `attempt`. Settings writes change many objects
 * in one call and answer with one entry per object, in order; `settingsOutcomes` pairs those
 * entries with the names. When every object fails, Dynatrace may answer with an error status and
 * still send that list as the body; `settingsResults` reads it from the error in that case.
 */

import { ApiError } from "./http";
import type { SettingsWriteResult } from "./types";

export interface Outcome {
  /** The object, as the person knows it (a host name, a token name). */
  name: string;
  ok: boolean;
  /** The API's answer in words: "created HOST-1 …", or its error message. */
  detail: string;
  /** The response body (or error body), for the "raw responses" view. */
  response?: unknown;
}

/** Runs `call` for every item side by side and records each answer. */
export async function attempt<T>(
  items: T[],
  name: (item: T) => string,
  call: (item: T) => Promise<unknown>,
  okText: (response: unknown, item: T) => string = describeResponse,
): Promise<Outcome[]> {
  const results = await Promise.allSettled(items.map((item) => call(item)));
  return results.map((result, i) => {
    const item = items[i]!;
    if (result.status === "fulfilled") return { name: name(item), ok: true, detail: okText(result.value, item), response: result.value };
    return failure(name(item), result.reason);
  });
}

/** One outcome per object of a settings write, paired by position. */
export function settingsOutcomes(names: string[], results: SettingsWriteResult[], okText = "saved"): Outcome[] {
  return names.map((name, i) => {
    const r = results[i];
    if (!r) return { name, ok: false, detail: "The API sent no answer for this object." };
    if (r.code < 300) return { name, ok: true, detail: `${okText} (${r.code}${r.objectId ? `, ${r.objectId}` : ""})`, response: r };
    const violations = (r.error?.constraintViolations ?? []).map((v) => (v.path ? `${v.path}: ${v.message}` : v.message)).filter(Boolean);
    return { name, ok: false, detail: [`${r.code}`, r.error?.message, ...violations].filter(Boolean).join(" · "), response: r };
  });
}

/** Writes settings and returns the per-object list, also when the whole call failed with that list as its body. */
export async function settingsResults(write: () => Promise<SettingsWriteResult[]>): Promise<SettingsWriteResult[]> {
  try {
    return await write();
  } catch (error) {
    if (error instanceof ApiError && Array.isArray(error.body)) return error.body as SettingsWriteResult[];
    throw error;
  }
}

/** A failed call as an outcome: the error's message and, from the API, its body. */
export function failure(name: string, error: unknown): Outcome {
  const detail = error instanceof Error ? error.message : String(error);
  return { name, ok: false, detail, response: error instanceof ApiError ? { status: error.status, body: error.body } : undefined };
}

/** A short text for a successful answer: "done" when it has no body, else the useful fields. */
export function describeResponse(response: unknown): string {
  if (response === undefined || response === null || response === "") return "done (no content)";
  if (typeof response !== "object") return `done: ${String(response).slice(0, 200)}`;
  const r = response as Record<string, unknown>;
  const parts = ["id", "objectId", "entityId", "version", "extensionName", "matchedEntitiesCount", "reportCount"]
    .filter((key) => r[key] !== undefined && typeof r[key] !== "object")
    .map((key) => `${key} ${String(r[key])}`);
  return parts.length ? `done: ${parts.join(", ")}` : "done";
}
