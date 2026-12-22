import { describe, expect, it } from "vitest";
import { byEntity, lookUp, oneOffWindow, describeSchedule, describeScope, endedNow, epochToZoned, extended, filterSelector, windowState, zonedToEpoch, type MaintenanceValue } from "../src/api/maintenance";

const once = (start: string, end: string, zone = "Europe/Prague"): MaintenanceValue => ({
  enabled: true,
  generalProperties: { name: "w" },
  schedule: { scheduleType: "ONCE", onceRecurrence: { startTime: start, endTime: end, timeZone: zone } },
});
// 2026-12-10 12:00 UTC = 13:00 in Prague (CET, +1)
const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);

describe("time zones", () => {
  it("converts a Prague wall clock to UTC and back, winter and summer", () => {
    expect(zonedToEpoch("2026-12-10T13:00:00", "Europe/Prague")).toBe(NOW);
    expect(zonedToEpoch("2026-07-01T14:00:00", "Europe/Prague")).toBe(Date.UTC(2026, 6, 1, 12));
    expect(epochToZoned(NOW, "Europe/Prague")).toBe("2026-12-10T13:00:00");
  });
  it("treats an unknown zone as UTC", () => {
    expect(zonedToEpoch("2026-12-10T12:00:00", "Not/AZone")).toBe(NOW);
  });
});

describe("windowState", () => {
  it("places one-off windows in time", () => {
    expect(windowState(once("2026-12-10T12:00:00", "2026-12-10T14:00:00"), NOW)).toBe("active");
    expect(windowState(once("2026-12-10T14:00:00", "2026-12-10T15:00:00"), NOW)).toBe("upcoming");
    expect(windowState(once("2026-12-01T10:00:00", "2026-12-01T12:00:00"), NOW)).toBe("expired");
    // 12:30 in Prague is already over at 13:00 Prague even though it is "later" than 12:00 UTC.
    expect(windowState(once("2026-12-10T12:00:00", "2026-12-10T12:30:00"), NOW)).toBe("expired");
  });
  it("says disabled before anything else", () => {
    expect(windowState({ ...once("2026-12-10T12:00:00", "2026-12-10T14:00:00"), enabled: false }, NOW)).toBe("disabled");
  });
  it("handles recurring windows, their end date and windows over midnight", () => {
    const weekly = (dayOfWeek: string, startTime: string, endTime: string, scheduleEndDate = "2027-12-31"): MaintenanceValue => ({
      enabled: true,
      schedule: { scheduleType: "WEEKLY", weeklyRecurrence: { dayOfWeek, timeWindow: { startTime, endTime, timeZone: "UTC" }, recurrenceRange: { scheduleStartDate: "2026-01-01", scheduleEndDate } } },
    });
    // 2026-12-10 is a Thursday.
    expect(windowState(weekly("THURSDAY", "11:00", "13:00"), NOW)).toBe("active");
    expect(windowState(weekly("FRIDAY", "11:00", "13:00"), NOW)).toBe("upcoming");
    expect(windowState(weekly("THURSDAY", "11:00", "13:00", "2026-11-30"), NOW)).toBe("expired");
    expect(windowState(weekly("WEDNESDAY", "22:00", "13:00"), NOW)).toBe("active");
    const daily: MaintenanceValue = { enabled: true, schedule: { scheduleType: "DAILY", dailyRecurrence: { timeWindow: { startTime: "13:00", endTime: "14:00", timeZone: "UTC" } } } };
    expect(windowState(daily, NOW)).toBe("upcoming");
    const monthly: MaintenanceValue = { enabled: true, schedule: { scheduleType: "MONTHLY", monthlyRecurrence: { dayOfMonth: 10, timeWindow: { startTime: "00:00", endTime: "23:59", timeZone: "UTC" } } } };
    expect(windowState(monthly, NOW)).toBe("active");
  });
});

describe("descriptions", () => {
  it("writes schedules in words", () => {
    expect(describeSchedule(once("2026-12-10T22:00:00", "2026-12-11T02:00:00"))).toBe("Once · 2026-12-10 22:00 → 2026-12-11 02:00 (Europe/Prague)");
    expect(describeSchedule({ schedule: { scheduleType: "WEEKLY", weeklyRecurrence: { dayOfWeek: "MONDAY", timeWindow: { startTime: "02:00:00", endTime: "04:00:00", timeZone: "UTC" }, recurrenceRange: { scheduleEndDate: "2027-01-31" } } } })).toBe("Weekly on Monday 02:00–04:00 (UTC) until 2027-01-31");
  });
  it("names what a window covers", () => {
    expect(describeScope({ filters: [] })).toBe("Whole environment");
    const names = new Map([["HOST-1", "shop-01"]]);
    expect(describeScope({ filters: [{ entityId: "HOST-1" }, { entityType: "PROCESS_GROUP", entityTags: ["env:prod"] }] }, names)).toBe("shop-01; all process groups + tag env:prod");
  });
  it("turns filters into entity selectors", () => {
    expect(filterSelector({ entityId: "HOST-1" })).toBe('entityId("HOST-1")');
    expect(filterSelector({ entityTags: ["team:a"], managementZones: ["123"] })).toBe('type("HOST"),tag("team:a"),mzId("123")');
    expect(filterSelector({})).toBeNull();
  });
});

describe("changes", () => {
  it("ends a running one-off window now, in its own zone", () => {
    const ended = endedNow(once("2026-12-10T12:00:00", "2026-12-10T18:00:00"), NOW)!;
    expect(ended.schedule!.onceRecurrence!.endTime).toBe("2026-12-10T13:00:00");
    expect(endedNow(once("2026-12-11T12:00:00", "2026-12-11T18:00:00"), NOW)).toBeNull();
  });
  it("extends a one-off window", () => {
    expect(extended(once("2026-12-10T12:00:00", "2026-12-10T23:00:00"), 2)!.schedule!.onceRecurrence!.endTime).toBe("2026-12-11T01:00:00");
  });
});

describe("new windows", () => {
  it("builds a one-off window over hosts", () => {
    const v = oneOffWindow({ name: "Patch", start: "2026-12-10T22:00", hours: 4, timeZone: "Europe/Prague", suppression: "DONT_DETECT_PROBLEMS", entityIds: ["HOST-1", "HOST-2"] });
    expect(v.schedule!.onceRecurrence).toEqual({ startTime: "2026-12-10T22:00:00", endTime: "2026-12-11T02:00:00", timeZone: "Europe/Prague" });
    expect(v.filters).toHaveLength(2);
    expect(v.generalProperties!.maintenanceType).toBe("PLANNED");
  });
});

describe("byEntity and lookUp", () => {
  const a = { entityId: "HOST-1", displayName: "shop-01.example.com" };
  const b = { entityId: "HOST-2", displayName: "shop-02" };
  const rows = byEntity([
    { name: "Later", state: "upcoming", schedule: "s1", entities: [a, b] },
    { name: "Now", state: "active", schedule: "s2", entities: [a, a] },
  ]);
  it("gives one row per entity, running windows first, each window once", () => {
    expect(rows.map((r) => [r.name, r.state, r.windows.map((w) => w.name)])).toEqual([["shop-01.example.com", "active", ["Now", "Later"]], ["shop-02", "upcoming", ["Later"]]]);
  });
  it("finds short names, full names and IDs, and lists the rest", () => {
    const result = lookUp(rows, "SHOP-01\nhost-2, shop-0;db-01\n");
    expect(result.found.map((r) => r.id)).toEqual(["HOST-1", "HOST-2"]);
    expect(result.missing).toEqual(["shop-0", "db-01"]);
  });
});
