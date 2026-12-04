import { describe, expect, it, vi } from "vitest";
import { cellOf, columnsOf, runDql } from "../src/api/dql";
import { DQL_PRESETS } from "../src/api/dqlpresets";
import { Http } from "../src/api/http";

function http(...answers: unknown[]) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(answers.shift()), { status: 200 }));
  return { fetchMock, http: new Http("http://proxy", "t", fetchMock as unknown as typeof fetch) };
}

describe("runDql", () => {
  it("returns the rows and notes of a query that ends at once", async () => {
    const { http: h } = http({ state: "SUCCEEDED", result: { records: [{ a: 1 }, null], metadata: { grail: { notifications: [{ message: "limited" }] } } } });
    expect(await runDql(h, "fetch logs")).toEqual({ records: [{ a: 1 }], notes: ["limited"] });
  });
  it("polls with the first token until the query ends", async () => {
    const { http: h, fetchMock } = http({ state: "NOT_STARTED", requestToken: "a/b=" }, { state: "RUNNING" }, { state: "SUCCEEDED", result: { records: [] } });
    expect((await runDql(h, "q", undefined, 0)).records).toEqual([]);
    const urls = (fetchMock.mock.calls as unknown as [string][]).map((c) => c[0]);
    expect(urls[1]).toBe(`http://proxy/platform/storage/query/v1/query:poll?request-token=${encodeURIComponent("a/b=")}`);
    expect(urls[2]).toBe(urls[1]);
  });
  it.each(["FAILED", "CANCELLED", "RESULT_GONE"])("reports %s", async (state) => {
    await expect(runDql(http({ state }).http, "q")).rejects.toThrow(state);
  });
  it("does not poll without a token", async () => {
    await expect(runDql(http({ state: "RUNNING" }).http, "q")).rejects.toThrow(/no token/);
  });
});

it("shows every column and any kind of value", () => {
  expect(columnsOf([{ a: 1 }, { b: 2, a: 3 }])).toEqual(["a", "b"]);
  expect([cellOf(undefined), cellOf(0), cellOf(false), cellOf(["x"])]).toEqual([null, 0, false, '["x"]']);
});

it("has unique, plain presets", () => {
  expect(new Set(DQL_PRESETS.map((p) => p.id)).size).toBe(DQL_PRESETS.length);
  for (const p of DQL_PRESETS) expect(p.query).toMatch(/^(fetch|timeseries) [\x20-\x7e\n]+$/);
});
