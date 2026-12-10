import { describe, expect, it, vi } from "vitest";
import { DQL_PRESETS } from "../src/api/dqlpresets";
import { SCHEMA_PRESETS } from "../src/api/schemas";

// The page list loads the app's store, which reads browser storage when it starts.
const memory = () => {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
};
vi.stubGlobal("sessionStorage", memory());
vi.stubGlobal("localStorage", memory());
const { PAGES } = await import("../src/pages");
const { search, searchEntries } = await import("../src/search");

const entries = searchEntries();
const titles = (q: string) => search(q, entries).map((e) => e.title);

describe("search", () => {
  it("finds actions inside pages by the words people use", () => {
    expect(titles("monitoring mode")[0]).toBe("Switch monitoring mode (full-stack, infrastructure, discovery)");
    expect(titles("csv")[0]).toBe("Select hosts from a pasted list or CSV");
    expect(titles("tag")).toContain("Add or remove tags on entities");
    expect(titles("curl")).toContain("Call any API endpoint, copy as curl");
  });

  it("needs every word, ignores case, and returns nothing for an empty query", () => {
    expect(titles("HOSTS paste")).toEqual(["Select hosts from a pasted list or CSV"]);
    expect(titles("hosts zebra")).toEqual([]);
    expect(titles("   ")).toEqual([]);
  });

  it("puts a title that starts with the word first", () => {
    expect(titles("hosts")[0]).toBe("Hosts");
  });

  it("opens the pasted-list dialog, a settings type and a DQL query with their parameters", () => {
    expect(search("paste", entries)[0]).toMatchObject({ path: "/hosts", params: { paste: "1" } });
    expect(search("maintenance windows", entries)[0]).toMatchObject({ path: "/maintenance" });
    expect(search("auto-tag rules", entries)[0]).toMatchObject({ path: "/settings" });
    const query = DQL_PRESETS[0]!;
    expect(search(query.title, entries)[0]).toMatchObject({ path: "/dql", params: { preset: query.id } });
  });

  it("covers every page, settings type and DQL query, and every entry leads to a page that exists", () => {
    const paths = new Set([...PAGES.map((p) => p.path), "/environments"]);
    for (const e of entries) expect(paths, e.title).toContain(e.path);
    for (const p of PAGES) expect(entries.some((e) => e.path === p.path && e.title === p.label)).toBe(true);
    for (const s of SCHEMA_PRESETS) expect(entries.some((e) => e.params?.schema === s.schemaId)).toBe(true);
    for (const q of DQL_PRESETS) expect(entries.some((e) => e.params?.preset === q.id)).toBe(true);
  });
});
