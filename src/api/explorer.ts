/** Pure helpers for the API explorer page (kept apart from the page so tests need no browser state). */
import type { Query } from "./http";

/** {id} names in a documented path, in order. */
export function pathParameters(path: string): string[] {
  return [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1] ?? "");
}

/** The path with each {name} replaced by its URL-encoded value. */
export function fillPath(path: string, values: Record<string, string>): string {
  return path.replace(/\{([^}]+)\}/g, (_, name: string) => encodeURIComponent((values[name] ?? "").trim()));
}

/** name=value lines → query. Dynatrace takes lists comma-separated, so a repeated name is refused. */
export function parseQuery(text: string): Query {
  const query: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const at = trimmed.indexOf("=");
    if (at < 1) throw new Error(`Query line "${trimmed}" needs the form name=value.`);
    const name = trimmed.slice(0, at).trim();
    if (name in query) throw new Error(`Query parameter "${name}" appears twice: give one line with the values comma-separated.`);
    query[name] = trimmed.slice(at + 1).trim();
  }
  return query;
}
