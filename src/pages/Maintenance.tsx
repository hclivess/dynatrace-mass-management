import { useState } from "preact/hooks";
import {
  byEntity, describeSchedule, describeScope, endedNow, epochToZoned, extended, filterSelector, lookUp, MAINTENANCE_SCHEMA, oneOffWindow, SUPPRESSIONS, windowState,
  type MaintenanceValue, type WindowState,
} from "../api/maintenance";
import { attempt, settingsOutcomes, settingsResults } from "../api/outcomes";
import type { Entity, SettingsObject } from "../api/types";
import { useCurrent } from "../store/state";
import { confirm, Dialog, download, JsonView, showResults, useBusy } from "../ui/feedback";
import { useAsync } from "../ui/hooks";
import { Async, Badge, humanize, PageHead } from "../ui/Page";
import { Table } from "../ui/Table";

interface Row {
  object: SettingsObject;
  value: MaintenanceValue;
  name: string;
  state: WindowState;
  schedule: string;
  scope: string;
  /** Names of the entities the filters point at, shared by all rows. */
  names: Map<string, string>;
}

const STATE_BADGE: Record<WindowState, "ok" | "bad" | "warn" | undefined> = { active: "warn", upcoming: "ok", expired: undefined, disabled: "bad" };

/**
 * Maintenance windows with what the Dynatrace UI does not show in one place: whether each is
 * running, coming or expired, what it covers by name, and bulk clean-up of the expired ones.
 */
export function Maintenance() {
  const { client } = useCurrent()!;
  const state = useAsync(async (signal): Promise<Row[]> => {
    const objects = await client.settings(MAINTENANCE_SCHEMA, undefined, signal);
    const values = objects.map((o) => o.value as MaintenanceValue);
    // Name the entities that filters point at, 100 IDs per call.
    const ids = [...new Set(values.flatMap((v) => (v.filters ?? []).map((f) => f.entityId).filter((id): id is string => Boolean(id))))];
    const names = new Map<string, string>();
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100);
      const found = await client.entities(`entityId(${chunk.map((id) => `"${id}"`).join(",")})`, "", "now-365d", signal).catch(() => [] as Entity[]);
      for (const e of found) names.set(e.entityId, e.displayName);
    }
    const now = Date.now();
    return objects.map((object, i) => {
      const value = values[i]!;
      return { object, value, name: value.generalProperties?.name ?? object.summary ?? object.objectId, state: windowState(value, now), schedule: describeSchedule(value), scope: describeScope(value, names), names };
    });
  }, [client]);
  const [busy, run] = useBusy();
  const [show, setShow] = useState<WindowState | "">("");
  const [viewing, setViewing] = useState<Row | null>(null);
  const [creating, setCreating] = useState(false);
  const [listing, setListing] = useState(false);

  const update = (title: string, rows: Row[], change: string, next: (r: Row) => MaintenanceValue | null, done?: () => void, danger = false) =>
    run(async () => {
      const targets = rows.map((r) => ({ r, value: next(r) })).filter((t): t is { r: Row; value: MaintenanceValue } => t.value !== null);
      if (!targets.length) return void showResults(title, rows.map((r) => ({ name: r.name, ok: false, detail: "does not apply to this window" })));
      if (!(await confirm({ title: `${title}: ${targets.length} window(s)?`, preview: targets.map((t) => ({ name: t.r.name, change })), action: title, danger }))) return;
      showResults(title, await attempt(targets, (t) => t.r.name, (t) => client.updateSetting(t.r.object.objectId, t.value, t.r.object.schemaVersion)));
      done?.();
      state.reload();
    });

  const remove = (rows: Row[], done?: () => void) =>
    run(async () => {
      if (!rows.length) return;
      if (!(await confirm({ title: `Delete ${rows.length} maintenance window(s)?`, body: <p>This cannot be undone. Select them and Export first if you may want them back; Settings 2.0 imports that file.</p>, preview: rows.map((r) => ({ name: r.name, change: `${r.state} → deleted` })), action: "Delete", danger: true }))) return;
      showResults("Maintenance windows deleted", await attempt(rows, (r) => r.name, (r) => client.deleteSetting(r.object.objectId)));
      done?.();
      state.reload();
    });

  const extend = (rows: Row[], done: () => void) => {
    const hours = Number(prompt("Extend one-off windows by how many hours?", "2"));
    if (!hours || hours < 0) return;
    void update("Extend", rows, `end + ${hours} h`, (r) => extended(r.value, hours), done);
  };

  return (
    <>
      <PageHead title="Maintenance windows" reload={state.reload} loading={state.loading}>
        <select aria-label="Show" value={show} onChange={(e) => setShow(e.currentTarget.value as WindowState | "")}>
          <option value="">All ({state.data?.length ?? 0})</option>
          {(["active", "upcoming", "expired", "disabled"] as WindowState[]).map((s) => <option key={s} value={s}>{humanize(s)} ({state.data?.filter((r) => r.state === s).length ?? 0})</option>)}
        </select>
        {(state.data?.filter((r) => r.state === "expired").length ?? 0) > 0 && (
          <button type="button" class="danger-outline" disabled={busy} onClick={() => remove(state.data!.filter((r) => r.state === "expired"))}>
            Delete {state.data!.filter((r) => r.state === "expired").length} expired…
          </button>
        )}
        <button type="button" disabled={!state.data} onClick={() => setListing(true)}>Entities in maintenance…</button>
        <button type="button" class="primary" onClick={() => setCreating(true)}>New window…</button>
      </PageHead>
      <Async state={state} what="Loading maintenance windows">
        {(all) => {
          const rows = show ? all.filter((r) => r.state === show) : all;
          return (
            <Table name="maintenance-windows" rows={rows} rowKey={(r) => r.object.objectId} selectable empty={show ? `No ${show} windows.` : "No maintenance windows."}
              onRowClick={setViewing}
              columns={[
                { key: "name", label: "Window", value: (r) => r.name },
                { key: "state", label: "State", value: (r) => r.state, render: (r) => <Badge kind={STATE_BADGE[r.state]}>{humanize(r.state)}</Badge> },
                { key: "schedule", label: "Schedule", wrap: true, value: (r) => r.schedule },
                { key: "scope", label: "Covers", truncate: true, value: (r) => r.scope },
                { key: "suppression", label: "During the window", value: (r) => r.value.generalProperties?.suppression ?? "", render: (r) => SUPPRESSIONS.find(([k]) => k === r.value.generalProperties?.suppression)?.[1] ?? humanize(r.value.generalProperties?.suppression) },
                { key: "type", label: "Type", value: (r) => r.value.generalProperties?.maintenanceType ?? "", render: (r) => humanize(r.value.generalProperties?.maintenanceType) },
              ]}
              bulk={(selected, clear) => (<>
                <button type="button" disabled={busy || !selected.some((r) => r.value.enabled === false)} onClick={() => update("Enable", selected.filter((r) => r.value.enabled === false), "disabled → enabled", (r) => ({ ...r.value, enabled: true }), clear)}>Enable</button>
                <button type="button" disabled={busy || !selected.some((r) => r.value.enabled !== false)} onClick={() => update("Disable", selected.filter((r) => r.value.enabled !== false), "enabled → disabled", (r) => ({ ...r.value, enabled: false }), clear, true)}>Disable</button>
                <button type="button" disabled={busy} onClick={() => update("End now", selected, "ends now", (r) => endedNow(r.value), clear)}>End now</button>
                <button type="button" disabled={busy} onClick={() => extend(selected, clear)}>Extend…</button>
                <button type="button" disabled={busy} onClick={() => download(`maintenance-windows-${selected.length}.json`, JSON.stringify(selected.map((r) => r.object), null, 2))}>Export</button>
                <button type="button" class="danger-outline" disabled={busy} onClick={() => remove(selected, clear)}>Delete</button>
              </>)} />
          );
        }}
      </Async>
      {viewing && <CoverageDialog row={viewing} onClose={() => setViewing(null)} />}
      {listing && state.data && <EntitiesDialog rows={state.data} onClose={() => setListing(false)} />}
      {creating && <NewWindowDialog onClose={() => setCreating(false)} onDone={state.reload} />}
    </>
  );
}

/** What a window covers right now: each filter resolved to the entities it matches. */
function CoverageDialog({ row, onClose }: { row: Row; onClose: () => void }) {
  const { client } = useCurrent()!;
  const filters = row.value.filters ?? [];
  const covered = useAsync(
    (signal) => Promise.all(filters.map((f) => {
      const selector = filterSelector(f);
      return selector ? client.entities(selector, "", "now-72h", signal).catch((e: Error) => e) : Promise.resolve([] as Entity[]);
    })),
    [row],
  );
  return (
    <Dialog wide title={row.name} onClose={onClose}>
      <p><Badge kind={STATE_BADGE[row.state]}>{humanize(row.state)}</Badge> {row.schedule}</p>
      {filters.length === 0 ? <p>Covers the whole environment.</p> : (
        <Async state={covered} what="Resolving what it covers">
          {(lists) => (
            <ul>
              {filters.map((f, i) => {
                const list = lists[i];
                return (
                  <li key={i}>
                    <code>{filterSelector(f) ?? "(empty filter)"}</code>{" "}
                    {list instanceof Error ? <span class="muted">{list.message}</span> : <span>{list!.length} entit{list!.length === 1 ? "y" : "ies"}: {list!.slice(0, 50).map((e) => e.displayName).join(", ")}{list!.length > 50 ? ", …" : ""}</span>}
                  </li>
                );
              })}
            </ul>
          )}
        </Async>
      )}
      <details><summary>Settings object</summary><JsonView value={row.object} /></details>
    </Dialog>
  );
}

/** The question turned around: which entities are in maintenance now or later, and by which windows. */
function EntitiesDialog({ rows, onClose }: { rows: Row[]; onClose: () => void }) {
  const { client } = useCurrent()!;
  const [show, setShow] = useState<"" | "active" | "upcoming">("");
  const [wanted, setWanted] = useState("");
  const relevant = rows.filter((r) => r.state === "active" || r.state === "upcoming");
  const everywhere = relevant.filter((r) => !r.value.filters?.length);
  const state = useAsync(async (signal) => {
    const problems: string[] = [];
    // Windows often share a filter; each selector is asked once.
    const asked = new Map<string, Promise<Entity[]>>();
    const windows = await Promise.all(relevant.map(async (r) => {
      const lists = await Promise.all((r.value.filters ?? []).map(async (f): Promise<{ entityId: string; displayName: string }[]> => {
        // A filter on one entity alone needs no request; its name is known from the page.
        if (f.entityId && !f.entityTags?.length && !f.managementZones?.length) return [{ entityId: f.entityId, displayName: r.names.get(f.entityId) ?? f.entityId }];
        const selector = filterSelector(f);
        if (!selector) return [];
        if (!asked.has(selector)) asked.set(selector, client.entities(selector, "", "now-72h", signal));
        return asked.get(selector)!.catch((e: Error) => { problems.push(`${r.name}: ${e.message}`); return []; });
      }));
      return { name: r.name, state: r.state, schedule: r.schedule, entities: lists.flat() };
    }));
    return { windows, problems };
  }, [rows]);
  return (
    <Dialog wide title="Entities in maintenance" onClose={onClose}>
      <p class="muted">Entities covered by windows that are running now or still to come. Filters by tag, type or zone are resolved to what they match today.</p>
      {everywhere.length > 0 && (
        <div class="notice warn">Covering the whole environment, so every entity: {everywhere.map((r) => `${r.name} (${r.state}, ${r.schedule})`).join("; ")}</div>
      )}
      <Async state={state} what="Resolving what the windows cover">
        {({ windows, problems }) => {
          const all = byEntity(show ? windows.filter((w) => w.state === show) : windows);
          const { found, missing } = lookUp(all, wanted);
          return (
            <>
              {problems.length > 0 && <div class="notice warn">Some filters could not be resolved, so the list is incomplete: {problems.join("; ")}</div>}
              <div class="row" style={{ gap: "0.8rem", alignItems: "start" }}>
                <label class="field"><span>Windows</span>
                  <select value={show} onChange={(e) => setShow(e.currentTarget.value as typeof show)}>
                    <option value="">Active and upcoming</option>
                    <option value="active">Active now</option>
                    <option value="upcoming">Upcoming</option>
                  </select>
                </label>
                <label class="field" style={{ flex: 1 }}><span>Only these (names or IDs, one per line; empty for all)</span>
                  <textarea rows={2} style={{ minHeight: 0, height: "4.5rem" }} value={wanted} onInput={(e) => setWanted(e.currentTarget.value)} />
                </label>
              </div>
              {missing.length > 0 && <p role="status">Not covered by name, tag, type or zone: {missing.join(", ")}</p>}
              <Table name="entities-in-maintenance" rows={wanted.trim() ? found : all} rowKey={(r) => r.id} empty="No entities."
                columns={[
                  { key: "name", label: "Entity", value: (r) => r.name },
                  { key: "id", label: "ID", value: (r) => r.id, render: (r) => <code>{r.id}</code> },
                  { key: "state", label: "State", value: (r) => r.state, render: (r) => <Badge kind={STATE_BADGE[r.state]}>{r.state === "active" ? "In maintenance" : "Upcoming"}</Badge> },
                  { key: "windows", label: "Windows", wrap: true, value: (r) => r.windows.map((w) => `${w.name} (${w.state}): ${w.schedule}`).join("; ") },
                ]} />
            </>
          );
        }}
      </Async>
    </Dialog>
  );
}

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/**
 * A one-off window over the given entities (from the Hosts page) or over whatever an entity
 * selector matches when it is written; with neither, the whole environment.
 */
export function NewWindowDialog(props: { entities?: Entity[]; onClose: () => void; onDone?: () => void }) {
  const { client } = useCurrent()!;
  const zone = browserZone();
  const [name, setName] = useState("");
  const [start, setStart] = useState(epochToZoned(Date.now() + 5 * 60_000, zone).slice(0, 16));
  const [hours, setHours] = useState("2");
  const [timeZone, setTimeZone] = useState(zone);
  const [suppression, setSuppression] = useState(SUPPRESSIONS[0]![0]);
  const [selector, setSelector] = useState("");
  const [noSynthetic, setNoSynthetic] = useState(false);
  const [busy, run] = useBusy();
  const go = () =>
    run(async () => {
      const entities = props.entities ?? (selector.trim() ? await client.entities(selector.trim(), "", "now-72h") : []);
      if (selector.trim() && !entities.length) return void showResults("No window created", [{ name: selector, ok: false, detail: "The selector matches no entities." }]);
      const value = oneOffWindow({ name: name.trim(), start, hours: Number(hours), timeZone, suppression, disableSynthetic: noSynthetic, entityIds: entities.map((e) => e.entityId) });
      const covers = entities.length ? `${entities.length} entit${entities.length === 1 ? "y" : "ies"}` : "the whole environment";
      if (!(await confirm({
        title: `Create “${name.trim()}”?`,
        body: <p>{describeSchedule(value)}, covering {covers}. {SUPPRESSIONS.find(([k]) => k === suppression)?.[1]}.</p>,
        preview: entities.length ? entities.map((e) => ({ name: e.displayName, change: "in maintenance" })) : [{ name: "Whole environment", change: "in maintenance" }],
        action: "Create",
      }))) return;
      const results = await settingsResults(() => client.writeSettings([{ schemaId: MAINTENANCE_SCHEMA, scope: "environment", value }]));
      props.onClose();
      showResults("Maintenance window created", settingsOutcomes([name.trim()], results, "created"));
      props.onDone?.();
    });
  return (
    <Dialog title={props.entities ? `Maintenance window for ${props.entities.length} entit${props.entities.length === 1 ? "y" : "ies"}` : "New maintenance window"} onClose={props.onClose}>
      <label class="field"><span>Name</span><input autoFocus value={name} onInput={(e) => setName(e.currentTarget.value)} placeholder="OS patching" /></label>
      <div class="row" style={{ gap: "0.8rem", alignItems: "end" }}>
        <label class="field"><span>Starts</span><input type="datetime-local" value={start} onInput={(e) => setStart(e.currentTarget.value)} /></label>
        <label class="field"><span>Hours</span><input type="number" min="0.25" step="0.25" value={hours} onInput={(e) => setHours(e.currentTarget.value)} style={{ width: "6rem" }} /></label>
        <label class="field"><span>Time zone</span><input value={timeZone} onInput={(e) => setTimeZone(e.currentTarget.value)} /></label>
      </div>
      <label class="field"><span>During the window</span>
        <select value={suppression} onChange={(e) => setSuppression(e.currentTarget.value)}>{SUPPRESSIONS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select>
      </label>
      {!props.entities && (
        <label class="field"><span>Covers (entity selector; empty for the whole environment)</span>
          <input value={selector} onInput={(e) => setSelector(e.currentTarget.value)} placeholder={'type("HOST"),tag("site:prague")'} style={{ fontFamily: "var(--mono)" }} />
        </label>
      )}
      <label class="row"><input type="checkbox" checked={noSynthetic} onChange={() => setNoSynthetic(!noSynthetic)} /> Pause synthetic monitors during the window</label>
      <div class="actions">
        <button type="button" onClick={props.onClose}>Cancel</button>
        <button type="button" class="primary" disabled={busy || !name.trim() || !start || !(Number(hours) > 0)} onClick={go}>Create…</button>
      </div>
    </Dialog>
  );
}
