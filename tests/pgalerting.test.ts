import { describe, expect, it } from "vitest";
import { describePgAlerting, PG_ALERTING, pgAlertingValue, planPgAlerting } from "../src/api/pgalerting";
import type { SettingsObject } from "../src/api/types";

const obj = (scope: string, value: unknown): SettingsObject => ({ objectId: `o-${scope}`, schemaId: PG_ALERTING, schemaVersion: "1.0", scope, summary: "", value } as SettingsObject);

describe("pgAlertingValue", () => {
  it("builds each mode", () => {
    expect(pgAlertingValue("off", 0)).toEqual({ enabled: false });
    expect(pgAlertingValue("ON_PGI_UNAVAILABILITY", 0)).toEqual({ enabled: true, alertingMode: "ON_PGI_UNAVAILABILITY" });
    expect(pgAlertingValue("ON_INSTANCE_COUNT_VIOLATION", 2)).toEqual({ enabled: true, alertingMode: "ON_INSTANCE_COUNT_VIOLATION", minimumInstanceThreshold: 2 });
  });
  it("rejects a threshold below 1 or fractional", () => {
    expect(() => pgAlertingValue("ON_INSTANCE_COUNT_VIOLATION", 0)).toThrow();
    expect(() => pgAlertingValue("ON_INSTANCE_COUNT_VIOLATION", 1.5)).toThrow();
  });
});

describe("planPgAlerting", () => {
  const groups = [{ entityId: "PROCESS_GROUP-1", displayName: "a" }, { entityId: "PROCESS_GROUP-2", displayName: "b" }, { entityId: "PROCESS_GROUP-3", displayName: "c" }];
  const objects = [obj("PROCESS_GROUP-1", { enabled: true, alertingMode: "ON_PGI_UNAVAILABILITY" }), obj("PROCESS_GROUP-2", { enabled: false })];
  it("updates existing objects, creates missing ones, skips unchanged", () => {
    const plan = planPgAlerting(groups, objects, pgAlertingValue("ON_PGI_UNAVAILABILITY", 1));
    expect(plan.map((p) => [p.entity.entityId, p.existing?.objectId, p.changes])).toEqual([
      ["PROCESS_GROUP-1", "o-PROCESS_GROUP-1", false],
      ["PROCESS_GROUP-2", "o-PROCESS_GROUP-2", true],
      ["PROCESS_GROUP-3", undefined, true],
    ]);
    expect(plan[2]!.before).toBe("off");
  });
  it("treats a threshold change as a change", () => {
    const plan = planPgAlerting(groups.slice(0, 1), objects, pgAlertingValue("ON_INSTANCE_COUNT_VIOLATION", 3));
    expect(plan[0]!.changes).toBe(true);
    expect(plan[0]!.after).toBe("alert below 3 instance(s)");
  });
  it("describes missing values as off", () => {
    expect(describePgAlerting(undefined)).toBe("off");
  });
});
