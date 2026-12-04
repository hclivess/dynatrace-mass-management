/**
 * The person's own DQL queries, saved in this browser (localStorage), next to the ready-made
 * ones. They hold no secrets, so they are not encrypted; export and import move them between
 * browsers or to a colleague as a JSON file.
 *
 * A query is known by its name: saving under a name that exists replaces that query.
 */

export interface MyQuery {
  name: string;
  query: string;
  /** ISO time of the last save. */
  saved: string;
}

const KEY = "dmm.dql.mine";

/** The saved queries, sorted by name; an unreadable store gives none. */
export function loadMyQueries(storage: Pick<Storage, "getItem"> = localStorage): MyQuery[] {
  try {
    return parseMyQueries(storage.getItem(KEY) ?? "[]");
  } catch {
    return [];
  }
}

/** Saves the list (sorted by name). */
export function storeMyQueries(list: MyQuery[], storage: Pick<Storage, "setItem"> = localStorage): void {
  storage.setItem(KEY, JSON.stringify(sortByName(list)));
}

/** The list with this query added, or replacing the one with the same name (ignoring case). */
export function withQuery(list: MyQuery[], name: string, query: string, now = new Date()): MyQuery[] {
  const clean = name.trim();
  if (!clean) throw new Error("Give the query a name.");
  if (!query.trim()) throw new Error("The query is empty.");
  return sortByName([...list.filter((q) => q.name.toLowerCase() !== clean.toLowerCase()), { name: clean, query, saved: now.toISOString() }]);
}

/** Reads a JSON list of queries (an export, or the store); throws on anything else, naming the bad entry. */
export function parseMyQueries(text: string): MyQuery[] {
  const parsed: unknown = JSON.parse(text);
  if (!Array.isArray(parsed)) throw new Error("Expected a JSON list of queries.");
  return sortByName(
    parsed.map((entry: unknown, i) => {
      const e = entry as Partial<MyQuery> | null;
      if (!e || typeof e.name !== "string" || !e.name.trim() || typeof e.query !== "string" || !e.query.trim()) {
        throw new Error(`Entry ${i + 1} needs a "name" and a "query".`);
      }
      return { name: e.name.trim(), query: e.query, saved: typeof e.saved === "string" ? e.saved : "" };
    }),
  );
}

function sortByName(list: MyQuery[]): MyQuery[] {
  return [...list].sort((a, b) => a.name.localeCompare(b.name));
}
