/**
 * Maintenance windows (Settings 2.0 schema builtin:alerting.maintenance-window), read the way
 * people ask about them on the forum: which are running now, which are coming, which expired and
 * can go, and what each one covers.
 *
 * Times in the schema are wall-clock times in the window's own time zone ("2026-12-10T22:00:00"
 * in "Europe/Prague"), so every comparison converts through that zone.
 */

export const MAINTENANCE_SCHEMA = "builtin:alerting.maintenance-window";

export type WindowState = "active" | "upcoming" | "expired" | "disabled";

interface TimeWindow { startTime?: string; endTime?: string; timeZone?: string }
interface Range { scheduleStartDate?: string; scheduleEndDate?: string }
interface Recurrence { timeWindow?: TimeWindow; recurrenceRange?: Range; dayOfWeek?: string; dayOfMonth?: number }

export interface MaintenanceFilter {
  entityType?: string;
  entityId?: string;
  entityTags?: string[];
  managementZones?: string[];
}

export interface MaintenanceValue {
  enabled?: boolean;
  generalProperties?: { name?: string; description?: string; maintenanceType?: string; suppression?: string; disableSyntheticMonitorExecution?: boolean };
  schedule?: {
    scheduleType?: "ONCE" | "DAILY" | "WEEKLY" | "MONTHLY" | string;
    onceRecurrence?: TimeWindow;
    dailyRecurrence?: Recurrence;
    weeklyRecurrence?: Recurrence;
    monthlyRecurrence?: Recurrence;
  };
  filters?: MaintenanceFilter[];
}

/** Offset of `zone` from UTC at instant `ms`, in milliseconds. Unknown zones count as UTC. */
export function zoneOffset(ms: number, zone = "UTC"): number {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(ms);
  } catch {
    return 0;
  }
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** "2026-12-10T22:00:00" in `zone` → epoch ms. */
export function zonedToEpoch(local: string, zone = "UTC"): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(local);
  if (!m) return NaN;
  const guess = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  const first = guess - zoneOffset(guess, zone);
  // A second pass settles instants next to a daylight-saving change.
  return guess - zoneOffset(first, zone);
}

/** Epoch ms → "2026-12-10T22:00:00" as a wall clock in `zone`. */
export function epochToZoned(ms: number, zone = "UTC"): string {
  return new Date(ms + zoneOffset(ms, zone)).toISOString().slice(0, 19);
}

const DAYS = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];

function recurrence(value: MaintenanceValue): Recurrence | undefined {
  const s = value.schedule;
  if (!s) return undefined;
  if (s.scheduleType === "DAILY") return s.dailyRecurrence;
  if (s.scheduleType === "WEEKLY") return s.weeklyRecurrence;
  if (s.scheduleType === "MONTHLY") return s.monthlyRecurrence;
  return undefined;
}

const seconds = (hms?: string) => {
  const [h, m, s] = (hms ?? "00:00").split(":").map(Number);
  return (h ?? 0) * 3600 + (m ?? 0) * 60 + (s ?? 0);
};

/** Where a window stands at `now`. */
export function windowState(value: MaintenanceValue, now = Date.now()): WindowState {
  if (value.enabled === false) return "disabled";
  const s = value.schedule;
  if (s?.scheduleType === "ONCE") {
    const o = s.onceRecurrence ?? {};
    const start = zonedToEpoch(o.startTime ?? "", o.timeZone);
    const end = zonedToEpoch(o.endTime ?? "", o.timeZone);
    if (end <= now) return "expired";
    if (start > now) return "upcoming";
    return "active";
  }
  const r = recurrence(value);
  if (!r) return "upcoming";
  const zone = r.timeWindow?.timeZone;
  const today = epochToZoned(now, zone);
  const date = today.slice(0, 10);
  const range = r.recurrenceRange ?? {};
  if (range.scheduleEndDate && range.scheduleEndDate < date) return "expired";
  if (range.scheduleStartDate && range.scheduleStartDate > date) return "upcoming";
  const clock = seconds(today.slice(11));
  const from = seconds(r.timeWindow?.startTime);
  const to = seconds(r.timeWindow?.endTime);
  const day = new Date(`${date}T00:00:00Z`);
  const dayMatches = (offsetDays: number) => {
    const d = new Date(day.getTime() - offsetDays * 86_400_000);
    if (s?.scheduleType === "WEEKLY") return DAYS[d.getUTCDay()] === r.dayOfWeek;
    if (s?.scheduleType === "MONTHLY") return d.getUTCDate() === r.dayOfMonth;
    return true;
  };
  // A window that crosses midnight (22:00–02:00) started on the previous day.
  const inWindow = to > from ? dayMatches(0) && clock >= from && clock < to : (dayMatches(0) && clock >= from) || (dayMatches(1) && clock < to);
  return inWindow ? "active" : "upcoming";
}

const hm = (t?: string) => (t ?? "").slice(0, 5);
const day = (t?: string) => (t ?? "").replace("T", " ").slice(0, 16);

/** "Once · 2026-12-10 22:00 → 2026-12-11 02:00 (Europe/Prague)", "Weekly on Monday 02:00–04:00 until 2027-01-31". */
export function describeSchedule(value: MaintenanceValue): string {
  const s = value.schedule;
  if (!s?.scheduleType) return "";
  if (s.scheduleType === "ONCE") {
    const o = s.onceRecurrence ?? {};
    return `Once · ${day(o.startTime)} → ${day(o.endTime)}${o.timeZone ? ` (${o.timeZone})` : ""}`;
  }
  const r = recurrence(value) ?? {};
  const when =
    s.scheduleType === "WEEKLY" ? `Weekly on ${cap(r.dayOfWeek)}` :
    s.scheduleType === "MONTHLY" ? `Monthly on day ${r.dayOfMonth ?? "?"}` : "Daily";
  const w = r.timeWindow ?? {};
  const until = r.recurrenceRange?.scheduleEndDate ? ` until ${r.recurrenceRange.scheduleEndDate}` : "";
  return `${when} ${hm(w.startTime)}–${hm(w.endTime)}${w.timeZone ? ` (${w.timeZone})` : ""}${until}`;
}

function cap(text?: string): string {
  return text ? text.charAt(0) + text.slice(1).toLowerCase() : "?";
}

/** Each filter as an entity selector, so "what does this window cover" is one entities call per filter. */
export function filterSelector(f: MaintenanceFilter): string | null {
  const parts: string[] = [];
  if (f.entityId) parts.push(`entityId("${f.entityId}")`);
  else if (f.entityType) parts.push(`type("${f.entityType}")`);
  for (const tag of f.entityTags ?? []) parts.push(`tag("${tag.replace(/"/g, '\\"')}")`);
  for (const zone of f.managementZones ?? []) parts.push(`mzId("${zone}")`);
  if (!parts.length) return null;
  // Tags and zones alone still need a type; hosts are what people mean almost every time.
  if (!f.entityId && !f.entityType) parts.unshift('type("HOST")');
  return parts.join(",");
}

/** "Whole environment" or "HOST-1A2B (shop-01); tag env:prod; zone 1234" with names where known. */
export function describeScope(value: MaintenanceValue, names: Map<string, string> = new Map()): string {
  const filters = value.filters ?? [];
  if (!filters.length) return "Whole environment";
  return filters
    .map((f) => {
      const bits: string[] = [];
      if (f.entityId) bits.push(names.get(f.entityId) ?? f.entityId);
      else if (f.entityType) bits.push(`all ${f.entityType.toLowerCase().replace(/_/g, " ")}s`);
      for (const tag of f.entityTags ?? []) bits.push(`tag ${tag}`);
      for (const zone of f.managementZones ?? []) bits.push(`zone ${names.get(zone) ?? zone}`);
      return bits.join(" + ");
    })
    .join("; ");
}

export interface CoveredEntity {
  id: string;
  name: string;
  /** "active" when any window over it is running now. */
  state: WindowState;
  windows: { name: string; state: WindowState; schedule: string }[];
}

/** The windows' entities turned around: one row per entity, with every window over it, running ones first. */
export function byEntity(windows: { name: string; state: WindowState; schedule: string; entities: { entityId: string; displayName: string }[] }[]): CoveredEntity[] {
  const rows = new Map<string, CoveredEntity>();
  const ordered = [...windows].sort((a, b) => Number(b.state === "active") - Number(a.state === "active"));
  for (const { name, state, schedule, entities } of ordered) {
    for (const [id, displayName] of new Map(entities.map((e) => [e.entityId, e.displayName]))) {
      const row = rows.get(id) ?? { id, name: displayName, state, windows: [] };
      row.windows.push({ name, state, schedule });
      rows.set(id, row);
    }
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Looks up pasted names or IDs (one per line, or split by commas or semicolons). A short host name
 * also finds its full one ("shop-01" finds "shop-01.example.com").
 */
export function lookUp(rows: CoveredEntity[], text: string): { found: CoveredEntity[]; missing: string[] } {
  const wanted = [...new Set(text.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean))];
  const found = new Set<CoveredEntity>();
  const missing = wanted.filter((entry) => {
    const needle = entry.toLowerCase();
    const hits = rows.filter((r) => r.id.toLowerCase() === needle || r.name.toLowerCase() === needle || r.name.toLowerCase().startsWith(`${needle}.`));
    for (const hit of hits) found.add(hit);
    return !hits.length;
  });
  return { found: rows.filter((r) => found.has(r)), missing };
}

/** The value with a one-off window cut short at `now`, for "End now". Null if it is not a running one-off window. */
export function endedNow(value: MaintenanceValue, now = Date.now()): MaintenanceValue | null {
  if (value.schedule?.scheduleType !== "ONCE" || windowState(value, now) !== "active") return null;
  const once = value.schedule.onceRecurrence ?? {};
  return { ...value, schedule: { ...value.schedule, onceRecurrence: { ...once, endTime: epochToZoned(now, once.timeZone) } } };
}

/** The value of a one-off window moved `hours` later at the end, for "Extend". */
export function extended(value: MaintenanceValue, hours: number): MaintenanceValue | null {
  if (value.schedule?.scheduleType !== "ONCE") return null;
  const once = value.schedule.onceRecurrence ?? {};
  const end = zonedToEpoch(once.endTime ?? "", once.timeZone);
  if (Number.isNaN(end)) return null;
  return { ...value, schedule: { ...value.schedule, onceRecurrence: { ...once, endTime: epochToZoned(end + hours * 3_600_000, once.timeZone) } } };
}

export const SUPPRESSIONS: [string, string][] = [
  ["DETECT_PROBLEMS_DONT_ALERT", "Detect problems, don't alert"],
  ["DONT_DETECT_PROBLEMS", "Don't detect problems"],
  ["DETECT_PROBLEMS_AND_ALERT", "Detect problems and alert"],
];

/** A one-off window from `start` (wall clock in `timeZone`) for `hours`, over the given entities (none: the whole environment). */
export function oneOffWindow(opts: { name: string; description?: string; start: string; hours: number; timeZone: string; suppression: string; planned?: boolean; disableSynthetic?: boolean; entityIds: string[] }): MaintenanceValue {
  const from = zonedToEpoch(opts.start, opts.timeZone);
  return {
    enabled: true,
    generalProperties: {
      name: opts.name,
      description: opts.description ?? "",
      maintenanceType: opts.planned === false ? "UNPLANNED" : "PLANNED",
      suppression: opts.suppression,
      disableSyntheticMonitorExecution: Boolean(opts.disableSynthetic),
    },
    schedule: {
      scheduleType: "ONCE",
      onceRecurrence: { startTime: epochToZoned(from, opts.timeZone), endTime: epochToZoned(from + opts.hours * 3_600_000, opts.timeZone), timeZone: opts.timeZone },
    },
    filters: opts.entityIds.map((entityId) => ({ entityId, entityTags: [], managementZones: [] })),
  };
}
