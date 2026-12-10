import { describe, expect, it } from "vitest";
import { planCopy } from "../src/api/copyplan";
import { alertingOn, frequencyLabel, parseTags, portable, withAlerting, withFrequency, withLocations, withTags } from "../src/api/synthetic";

describe("synthetic tags", () => {
  it("parses a typed list", () => {
    expect(parseTags("release, env:prod , url:https://x\nteam")).toEqual([{ key: "release" }, { key: "env", value: "prod" }, { key: "url", value: "https://x" }, { key: "team" }]);
  });
  it("adds missing tags and removes only manual ones", () => {
    const def = { name: "m", tags: [{ key: "env", value: "prod", source: "USER" }, { key: "owner", value: "a", source: "AUTO" }, { key: "old", source: "USER" }] };
    const r = withTags(def, [{ key: "env", value: "prod" }, { key: "team", value: "x" }], [{ key: "old" }, { key: "owner" }]);
    expect(r.added).toEqual(["team:x"]);
    expect(r.removed).toEqual(["old"]);
    expect((r.definition.tags as { key: string }[]).map((t) => t.key)).toEqual(["env", "owner", "team"]);
  });
  it("removes key:value only when the value matches", () => {
    const def = { tags: [{ key: "env", value: "prod" }] };
    expect(withTags(def, [], [{ key: "env", value: "dev" }]).removed).toEqual([]);
    expect(withTags(def, [], [{ key: "env" }]).removed).toEqual(["env:prod"]);
  });
});

describe("synthetic alerting and copies", () => {
  it("switches outage alerting and keeps the rest", () => {
    const def = { anomalyDetection: { outageHandling: { globalOutage: true, localOutage: false, retryOnError: true }, loadingTimeThresholds: { enabled: true } } };
    const off = withAlerting(def, false);
    expect(alertingOn(def)).toBe(true);
    expect(alertingOn(off)).toBe(false);
    expect(off.anomalyDetection).toEqual({ outageHandling: { globalOutage: false, localOutage: false, retryOnError: true }, loadingTimeThresholds: { enabled: true } });
  });
  it("strips what belongs to the source environment", () => {
    const p = portable({ entityId: "SYNTHETIC_TEST-1", name: "m", managementZones: [{}], requests: [{}], script: { events: [1] }, tags: [{ key: "a", source: "AUTO" }, { key: "b", source: "USER" }] });
    expect(p).toEqual({ name: "m", script: { events: [1] }, tags: [{ key: "b", source: "USER" }] });
  });
  it("plans a copy by name", () => {
    const plan = planCopy(["a", "b"], (x) => x, [{ id: "1", name: "b" }], false);
    expect(plan.map((s) => s.action)).toEqual(["create", "skip"]);
    const over = planCopy(["b"], (x) => x, [{ id: "1", name: "b" }], true);
    expect(over[0]).toMatchObject({ action: "replace", targetId: "1" });
  });
});

describe("withLocations", () => {
  const def = { name: "m", locations: ["A", "B"], anomalyDetection: { outageHandling: { localOutage: true, localOutagePolicy: { affectedLocations: 2, consecutiveRuns: 3 } } } };
  it("adds a new private location once and keeps the rest", () => {
    const r = withLocations(def, ["P", "A"], []);
    expect(r.definition.locations).toEqual(["A", "B", "P"]);
    expect(r.added).toEqual(["P"]);
    expect(r.threshold).toBeUndefined();
  });
  it("lowers an 'N locations' rule that no longer fits, and refuses to remove the last location", () => {
    const r = withLocations(def, [], ["B"]);
    expect(r.definition.locations).toEqual(["A"]);
    expect(r.threshold).toBe(1);
    expect((r.definition.anomalyDetection as any).outageHandling.localOutagePolicy).toEqual({ affectedLocations: 1, consecutiveRuns: 3 });
    expect(() => withLocations(def, [], ["A", "B"])).toThrow(/at least one/);
  });
});

describe("withFrequency", () => {
  it("sets the frequency and keeps the rest", () => {
    const def = { type: "HTTP", name: "a", frequencyMin: 1, script: {} };
    expect(withFrequency(def, 2)).toEqual({ ...def, frequencyMin: 2 });
  });
  it("refuses intervals Dynatrace does not offer and too-fast browser monitors", () => {
    expect(() => withFrequency({ type: "HTTP" }, 3)).toThrow(/not a frequency/);
    expect(() => withFrequency({ type: "BROWSER" }, 1)).toThrow(/every 5 minutes/);
    expect(withFrequency({ type: "BROWSER" }, 0).frequencyMin).toBe(0);
  });
  it("labels frequencies in words", () => {
    expect(frequencyLabel(0)).toBe("on demand only");
    expect(frequencyLabel(2)).toBe("every 2 min");
    expect(frequencyLabel(120)).toBe("every 2 h");
    expect(frequencyLabel(undefined)).toBe("(unknown)");
  });
});
