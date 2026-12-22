/** Adding or removing scopes on existing tokens (kept apart from the page for tests). */
import type { ApiToken } from "./types";

export interface ScopeChange {
  token: ApiToken;
  /** The complete new list: Dynatrace removes every scope missing from it. Null when nothing is written. */
  next: string[] | null;
  note: string;
}

export function planScopes(tokens: ApiToken[], mode: "add" | "remove", scopes: string[]): ScopeChange[] {
  return tokens.map((token) => {
    // Without the current list a write could drop scopes nobody asked to drop.
    if (!token.scopes) return { token, next: null, note: "its current scopes are unknown" };
    const has = new Set(token.scopes);
    const changed = scopes.filter((s) => has.has(s) === (mode === "remove"));
    if (!changed.length) return { token, next: null, note: mode === "add" ? "already has them" : "does not have them" };
    const next = mode === "add" ? [...token.scopes, ...changed] : token.scopes.filter((s) => !changed.includes(s));
    if (!next.length) return { token, next: null, note: "would be left without any scope; disable or delete it instead" };
    return { token, next, note: `${mode === "add" ? "+" : "−"} ${changed.join(", ")}` };
  });
}
