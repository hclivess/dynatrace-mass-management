import { describe, expect, it } from "vitest";
import { loadMyQueries, parseMyQueries, storeMyQueries, withQuery } from "../src/api/myqueries";

const NOW = new Date("2026-12-04T10:00:00Z");

describe("my DQL queries", () => {
  it("adds a query, and replaces one with the same name ignoring case", () => {
    const one = withQuery([], " Big hosts ", "fetch dt.entity.host", NOW);
    expect(one).toEqual([{ name: "Big hosts", query: "fetch dt.entity.host", saved: "2026-12-04T10:00:00.000Z" }]);
    const two = withQuery(withQuery(one, "abc", "fetch logs", NOW), "BIG HOSTS", "fetch dt.entity.host | limit 5", NOW);
    expect(two.map((q) => [q.name, q.query])).toEqual([["abc", "fetch logs"], ["BIG HOSTS", "fetch dt.entity.host | limit 5"]]);
  });

  it("refuses an empty name or query", () => {
    expect(() => withQuery([], "  ", "fetch logs")).toThrow("name");
    expect(() => withQuery([], "x", " ")).toThrow("empty");
  });

  it("stores and loads through storage, and treats a broken store as empty", () => {
    const data = new Map<string, string>();
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    storeMyQueries(withQuery([], "b", "fetch logs", NOW), storage);
    expect(loadMyQueries(storage).map((q) => q.name)).toEqual(["b"]);
    data.set("dmm.dql.mine", "{broken");
    expect(loadMyQueries(storage)).toEqual([]);
  });

  it("imports a JSON list and names the first bad entry", () => {
    expect(parseMyQueries('[{"name":"x","query":"fetch logs"}]')).toEqual([{ name: "x", query: "fetch logs", saved: "" }]);
    expect(() => parseMyQueries('{"name":"x"}')).toThrow("JSON list");
    expect(() => parseMyQueries('[{"name":"x","query":"q"},{"name":"y"}]')).toThrow("Entry 2");
  });
});
