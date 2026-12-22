import { describe, expect, it, vi } from "vitest";
import { Http } from "../src/api/http";
import {
  cancelExecution,
  durationSeconds,
  listExecutions,
  listWorkflows,
  parseWorkflowFile,
  planAccess,
  portable,
  runWorkflow,
  setAccess,
  setDeployed,
  sinceOf,
  splitByTitle,
  trashWorkflow,
} from "../src/api/workflows";

function http(...answers: [number, unknown][]) {
  const fetchMock = vi.fn(async () => {
    const [status, body] = answers.shift() ?? [200, {}];
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  });
  const calls = () => (fetchMock.mock.calls as unknown as [string, RequestInit][]).map(([url, init]) => ({ url, method: init?.method ?? "GET", body: init?.body }));
  return { calls, http: new Http("http://proxy", "t", fetchMock as unknown as typeof fetch) };
}

const ROOT = "http://proxy/platform/automation/v1";

describe("listWorkflows", () => {
  it("reads every page by offset until count is reached", async () => {
    const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: `w${from + i}`, title: `W${from + i}` }));
    const { http: h, calls } = http([200, { count: 150, results: page(0, 100) }], [200, { count: 150, results: page(100, 50) }]);
    const { items, truncated } = await listWorkflows(h);
    expect(items).toHaveLength(150);
    expect(truncated).toBe(false);
    expect(calls().map((c) => c.url)).toEqual([`${ROOT}/workflows?limit=100&offset=0`, `${ROOT}/workflows?limit=100&offset=100`]);
  });
  it("stops at an empty page even when count says more", async () => {
    const { http: h } = http([200, { count: 9, results: [{ id: "a", title: "A" }] }], [200, { count: 9, results: [] }]);
    expect((await listWorkflows(h)).items).toHaveLength(1);
  });
});

it("asks for executions since a time, of one workflow, newest first", async () => {
  const { http: h, calls } = http([200, { results: [{ id: "old", startedAt: "2026-12-01T00:00:00Z" }, { id: "new", startedAt: "2026-12-02T00:00:00Z" }, { id: "none" }] }]);
  const list = await listExecutions(h, Date.parse("2026-12-01T00:00:00Z"), "wf 1");
  expect(list.map((x) => x.id)).toEqual(["new", "old", "none"]);
  expect(calls()[0]!.url).toBe(`${ROOT}/executions?startedAt__gte=2026-12-01T00%3A00%3A00.000Z&workflow=wf+1&limit=200`);
});

it("calls the client-automation paths for run, activate, trash and cancel", async () => {
  const { http: h, calls } = http([201, { id: "x1" }], [200, { id: "w/1" }], [204, undefined], [204, undefined]);
  await runWorkflow(h, "w/1");
  await setDeployed(h, "w/1", false);
  await trashWorkflow(h, "w/1");
  await cancelExecution(h, "x1");
  expect(calls().map((c) => [c.method, c.url, c.body])).toEqual([
    ["POST", `${ROOT}/workflows/w%2F1/run`, "{}"],
    ["PATCH", `${ROOT}/workflows/w%2F1`, '{"isDeployed":false}'],
    ["DELETE", `${ROOT}/workflows/w%2F1?trash=true`, undefined],
    ["POST", `${ROOT}/executions/x1/cancel`, undefined],
  ]);
});

it("makes an export portable: no id, actor or owner, arrives deactivated", () => {
  const exported = { id: "w1", title: "T", actor: "u", owner: "u", ownerType: "USER", tasks: { a: {} }, trigger: { schedule: {} }, isPrivate: true };
  expect(portable(exported)).toEqual({ title: "T", tasks: { a: {} }, trigger: { schedule: {} }, isPrivate: true, isDeployed: false });
  expect(exported.id).toBe("w1");
});

describe("parseWorkflowFile", () => {
  it("takes one workflow or a list", () => {
    expect(parseWorkflowFile('{"title":"A"}')).toEqual([{ title: "A" }]);
    expect(parseWorkflowFile('[{"title":"A"},{"title":"B"}]')).toHaveLength(2);
  });
  it.each([
    ["not json", "{", /not JSON/],
    ["an empty list", "[]", /no workflows/],
    ["an entry without title", '[{"title":"A"},{"tasks":{}}]', /Entry 2/],
    ["a blank title", '{"title":"  "}', /Entry 1/],
    ["a nested list", "[[]]", /Entry 1/],
    ["a number", "3", /Entry 1/],
    ["null", "null", /Entry 1/],
  ])("rejects %s", (_name, text, error) => {
    expect(() => parseWorkflowFile(text)).toThrow(error);
  });
});

it("skips titles that exist, ignoring case and spaces, only when asked", () => {
  const items = [{ title: "Nightly report" }, { title: " restart " }, { title: "New" }];
  expect(splitByTitle(items, ["nightly REPORT", "Restart"], true)).toEqual({ create: [{ title: "New" }], skipped: [items[0], items[1]] });
  expect(splitByTitle(items, ["nightly report"], false)).toEqual({ create: items, skipped: [] });
});

it("gives a duration only for a finished execution with sane times", () => {
  expect(durationSeconds({ startedAt: "2026-12-01T00:00:00Z", endedAt: "2026-12-01T00:00:41.6Z" })).toBe(42);
  expect(durationSeconds({ startedAt: "2026-12-01T00:00:00Z", endedAt: null })).toBeNull();
  expect(durationSeconds({ startedAt: "2026-12-01T00:01:00Z", endedAt: "2026-12-01T00:00:00Z" })).toBeNull();
  expect(durationSeconds({ startedAt: "garbage", endedAt: "2026-12-01T00:00:00Z" })).toBeNull();
});

it("turns a relative range into a start time", () => {
  const now = Date.parse("2026-12-08T12:00:00Z");
  expect(sinceOf("now-2h", now)).toBe(Date.parse("2026-12-08T10:00:00Z"));
  expect(sinceOf("now-7d", now)).toBe(Date.parse("2026-12-01T12:00:00Z"));
  expect(sinceOf("now-30m", now)).toBe(Date.parse("2026-12-08T11:30:00Z"));
  expect(() => sinceOf("yesterday", now)).toThrow(/Unsupported/);
});

describe("owner and visibility", () => {
  const w = (over: object) => ({ id: "a", title: "A", triggerType: "Manual", lastExecution: null, owner: "u1", ownerType: "USER" as const, isPrivate: true, ...over });
  it("plans only what differs, and leaves out workflows that already match", () => {
    const plan = planAccess([w({}), w({ id: "b", owner: "g1", ownerType: "GROUP" }), w({ id: "c", owner: "g1", ownerType: "GROUP", isPrivate: false })], { owner: "g1", ownerType: "GROUP", isPrivate: false });
    expect(plan.map((p) => [p.workflow.id, p.change, p.note])).toEqual([
      ["a", { owner: "g1", ownerType: "GROUP", isPrivate: false }, "owner u1 → group g1, private → public"],
      ["b", { isPrivate: false }, "private → public"],
    ]);
    expect(planAccess([w({})], {})).toEqual([]);
  });
  it("patches the workflow, in admin mode with adminAccess on every call", async () => {
    const fetchMock = vi.fn(async () => new Response("{}"));
    const admin = new Http("http://proxy", "t", fetchMock as unknown as typeof fetch, false, { headers: {}, query: { adminAccess: true } });
    await setAccess(admin, "a/b", { isPrivate: false });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${ROOT}/workflows/a%2Fb?adminAccess=true`);
    expect([init.method, init.body]).toEqual(["PATCH", JSON.stringify({ isPrivate: false })]);
  });
});
