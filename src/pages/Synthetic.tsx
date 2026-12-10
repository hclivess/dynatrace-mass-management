import { useState } from "preact/hooks";
import type { Dynatrace } from "../api/dynatrace";
import { planCopy } from "../api/copyplan";
import { attempt, type Outcome } from "../api/outcomes";
import { alertingOn, FREQUENCIES, frequencyLabel, parseTags, portable, tagText, withAlerting, withFrequency, withLocations, withTags } from "../api/synthetic";
import type { SyntheticMonitor } from "../api/types";
import { useCurrent } from "../store/state";
import { CopyToEnvironments } from "../ui/CopyDialog";
import { confirm, Dialog, download, JsonView, readFile, showResults, useBusy } from "../ui/feedback";
import { useAsync } from "../ui/hooks";
import { Async, Badge, humanize, PageHead } from "../ui/Page";
import { Table } from "../ui/Table";

interface Row extends SyntheticMonitor {
  tags: string[];
}

type Definition = Record<string, unknown>;

/**
 * Synthetic monitors: enable or disable, add and remove tags, change frequency and locations, switch outage alerting, export the
 * full definitions (scripts included), import them, and copy them to other environments.
 */
export function Synthetic() {
  const { client, env } = useCurrent()!;
  const state = useAsync(async (signal): Promise<Row[]> => {
    const [monitors, tagged] = await Promise.all([
      client.syntheticMonitors(signal),
      // Tags are not in the monitor list; the entities API has them in one call per type.
      Promise.all(["SYNTHETIC_TEST", "HTTP_CHECK"].map((t) => client.entities(`type("${t}")`, "+tags", "now-30d", signal).catch(() => []))).then((r) => r.flat()),
    ]);
    const tags = new Map(tagged.map((e) => [e.entityId, (e.tags ?? []).map((t) => t.stringRepresentation)]));
    return monitors.map((m) => ({ ...m, tags: tags.get(m.entityId) ?? [] }));
  }, [client]);
  const [busy, run] = useBusy();
  const [viewing, setViewing] = useState<{ name: string; data: unknown } | null>(null);
  const [tagging, setTagging] = useState<Row[] | null>(null);
  const [locating, setLocating] = useState<Row[] | null>(null);
  const [alerting, setAlerting] = useState<Row[] | null>(null);
  const [timing, setTiming] = useState<Row[] | null>(null);
  const [copying, setCopying] = useState<Row[] | null>(null);

  const toggle = (rows: Row[], enabled: boolean, done: () => void) =>
    run(async () => {
      const targets = rows.filter((m) => m.enabled !== enabled);
      if (!targets.length) return;
      if (!(await confirm({
        title: `${enabled ? "Enable" : "Disable"} ${targets.length} monitor(s)?`,
        body: <p>{enabled ? "They start executing again." : "They stop executing until enabled again."}</p>,
        preview: targets.map((m) => ({ name: m.name, change: enabled ? "disabled → enabled" : "enabled → disabled" })),
        action: enabled ? "Enable" : "Disable",
        danger: !enabled,
      }))) return;
      showResults(`Monitors ${enabled ? "enabled" : "disabled"}`, await attempt(targets, (m) => m.name, (m) => client.setSyntheticEnabled(m.entityId, enabled)));
      done();
      state.reload();
    });

  const exportRows = (rows: Row[]) =>
    run(async () => {
      const full = await Promise.all(rows.map((m) => client.syntheticMonitor(m.entityId)));
      download(`synthetic-monitors-${env.name.replace(/\W+/g, "-")}-${rows.length}.json`, JSON.stringify(full, null, 2));
    });

  const importFile = () =>
    run(async () => {
      const text = await readFile();
      if (!text) return;
      const parsed: unknown = JSON.parse(text);
      const list = (Array.isArray(parsed) ? parsed : [parsed]) as Definition[];
      const existing = state.data ?? [];
      const plan = planCopy(list, (d) => String(d.name ?? "(no name)"), existing.map((m) => ({ id: m.entityId, name: m.name })), false);
      if (!(await confirm({
        title: `Import ${plan.filter((s) => s.action === "create").length} monitor(s)?`,
        body: <p>Monitors whose name already exists here are skipped. Private locations must exist in this environment.</p>,
        preview: plan.map((s) => ({ name: s.name, change: s.action === "create" ? "new" : "exists, skipped" })),
        action: "Import",
      }))) return;
      const creates = plan.filter((s) => s.action === "create");
      showResults("Monitors imported", await attempt(creates, (s) => s.name, (s) => client.createSyntheticMonitor(portable(s.item)), (r) => `created ${(r as { entityId?: string }).entityId ?? ""}`));
      state.reload();
    });

  return (
    <>
      <PageHead title="Synthetic monitors" reload={state.reload} loading={state.loading}>
        <button type="button" disabled={busy} onClick={importFile}>Import JSON…</button>
      </PageHead>
      <Async state={state} what="Loading monitors">
        {(rows) => (
          <Table name="synthetic" rows={rows} rowKey={(m) => m.entityId} selectable empty="No synthetic monitors."
            onRowClick={(m) => run(async () => setViewing({ name: m.name, data: await client.syntheticMonitor(m.entityId) }))}
            columns={[
              { key: "name", label: "Monitor", value: (m) => m.name },
              { key: "type", label: "Type", value: (m) => m.type, render: (m) => humanize(m.type) },
              { key: "enabled", label: "State", value: (m) => (m.enabled ? "enabled" : "disabled"), render: (m) => <Badge kind={m.enabled ? "ok" : "bad"}>{m.enabled ? "enabled" : "disabled"}</Badge> },
              { key: "tags", label: "Tags", truncate: true, value: (m) => m.tags.join(" "), render: (m) => <div class="tags">{m.tags.slice(0, 2).map((t) => <span class="badge" key={t}>{t}</span>)}{m.tags.length > 2 && <span class="muted">+{m.tags.length - 2}</span>}</div> },
            ]}
            bulk={(selected, clear) => (<>
              <button type="button" disabled={busy} onClick={() => toggle(selected, true, clear)}>Enable</button>
              <button type="button" class="danger-outline" disabled={busy} onClick={() => toggle(selected, false, clear)}>Disable</button>
              <button type="button" disabled={busy} onClick={() => setTagging(selected)}>Tags…</button>
              <button type="button" disabled={busy} onClick={() => setTiming(selected)}>Frequency…</button>
              <button type="button" disabled={busy} onClick={() => setLocating(selected)}>Locations…</button>
              <button type="button" disabled={busy} onClick={() => setAlerting(selected)}>Outage alerting…</button>
              <button type="button" disabled={busy} onClick={() => exportRows(selected)}>Export</button>
              <button type="button" disabled={busy} onClick={() => setCopying(selected)}>Copy to environments…</button>
            </>)} />
        )}
      </Async>
      {viewing && <Dialog wide title={viewing.name} onClose={() => setViewing(null)}><JsonView value={viewing.data} /></Dialog>}
      {locating && <LocationsDialog monitors={locating} onClose={() => setLocating(null)} />}
      {timing && <FrequencyDialog monitors={timing} onClose={() => setTiming(null)} onDone={state.reload} />}
      {tagging && <TagsDialog monitors={tagging} onClose={() => setTagging(null)} onDone={state.reload} />}
      {alerting && <AlertingDialog monitors={alerting} onClose={() => setAlerting(null)} />}
      {copying && (
        <CopyToEnvironments noun="monitor(s)" names={copying.map((m) => m.name)} onClose={() => setCopying(null)}
          note="Public locations are the same everywhere; private locations, credentials from the vault and applications are per environment, and the target rejects monitors that use ones it does not have."
          copy={async (target, overwrite) => copyMonitors(client, target, copying, overwrite)} />
      )}
    </>
  );
}

async function copyMonitors(source: Dynatrace, target: Dynatrace, rows: Row[], overwrite: boolean): Promise<Outcome[]> {
  const existing = await target.syntheticMonitors();
  const plan = planCopy(rows, (m) => m.name, existing.map((m) => ({ id: m.entityId, name: m.name })), overwrite);
  return attempt(plan, (s) => s.name, async (s) => {
    if (s.action === "skip") return "exists, skipped";
    const definition = portable(await source.syntheticMonitor(s.item.entityId));
    if (s.action === "replace") {
      await target.updateSyntheticMonitor(s.targetId, { ...definition, entityId: s.targetId });
      return `replaced ${s.targetId}`;
    }
    const created = await target.createSyntheticMonitor(definition);
    return `created ${created.entityId}`;
  }, (r) => String(r));
}

function TagsDialog(props: { monitors: Row[]; onClose: () => void; onDone: () => void }) {
  const { client } = useCurrent()!;
  const [add, setAdd] = useState("");
  const [remove, setRemove] = useState("");
  const [busy, run] = useBusy();
  const adding = parseTags(add);
  const removing = parseTags(remove);
  const apply = () =>
    run(async () => {
      const change = [...adding.map((t) => `+${tagText(t)}`), ...removing.map((t) => `−${tagText(t)}`)].join(" ");
      if (!(await confirm({ title: `Change tags on ${props.monitors.length} monitor(s)?`, preview: props.monitors.map((m) => ({ name: m.name, change })), action: "Apply" }))) return;
      const outcomes = await attempt(props.monitors, (m) => m.name, async (m) => {
        const r = withTags(await client.syntheticMonitor(m.entityId), adding, removing);
        if (!r.added.length && !r.removed.length) return "no change";
        await client.updateSyntheticMonitor(m.entityId, r.definition);
        return [r.added.length && `added ${r.added.join(", ")}`, r.removed.length && `removed ${r.removed.join(", ")}`].filter(Boolean).join("; ");
      }, (r) => String(r));
      props.onClose();
      showResults("Monitor tags changed", outcomes);
      props.onDone();
    });
  return (
    <Dialog title={`Tags on ${props.monitors.length} monitor(s)`} onClose={props.onClose}>
      <label class="field"><span>Add (comma separated, key or key:value)</span><input autoFocus value={add} onInput={(e) => setAdd(e.currentTarget.value)} placeholder="team:checkout, critical" /></label>
      <label class="field"><span>Remove (key removes every value; key:value only that one)</span><input value={remove} onInput={(e) => setRemove(e.currentTarget.value)} placeholder="deprecated" /></label>
      <p class="muted">Only manual tags change. Tags from auto-tag rules come back on their own; change the rule instead.</p>
      <div class="actions">
        <button type="button" onClick={props.onClose}>Cancel</button>
        <button type="button" class="primary" disabled={busy || (!adding.length && !removing.length)} onClick={apply}>Apply</button>
      </div>
    </Dialog>
  );
}

type LocationChoice = "" | "add" | "remove";

/** Add a new (e.g. private) location to many monitors at once, or take one out of service. */
function LocationsDialog(props: { monitors: Row[]; onClose: () => void }) {
  const { client } = useCurrent()!;
  const [busy, run] = useBusy();
  const [choice, setChoice] = useState<Record<string, LocationChoice>>({});
  const data = useAsync(async (signal) => {
    const [locations, defs] = await Promise.all([
      client.syntheticLocations(signal),
      Promise.all(props.monitors.map((m) => client.syntheticMonitor(m.entityId))),
    ]);
    const using = (id: string) => defs.filter((d) => Array.isArray(d.locations) && (d.locations as string[]).includes(id)).length;
    return locations
      .map((l) => ({ ...l, using: using(l.entityId) }))
      .sort((a, b) => b.using - a.using || (a.type === "PRIVATE" ? -1 : 1) - (b.type === "PRIVATE" ? -1 : 1) || a.name.localeCompare(b.name));
  }, [props.monitors]);
  const ids = (c: LocationChoice) => Object.entries(choice).filter(([, v]) => v === c).map(([k]) => k);
  const add = ids("add");
  const remove = ids("remove");
  const names = new Map((data.data ?? []).map((l) => [l.entityId, l.name]));
  const label = (list: string[]) => list.map((id) => names.get(id) ?? id).join(", ");
  const apply = () =>
    run(async () => {
      const change = [add.length && `+ ${label(add)}`, remove.length && `− ${label(remove)}`].filter(Boolean).join("; ");
      if (!(await confirm({
        title: `Change locations of ${props.monitors.length} monitor(s)?`,
        body: <p>Monitors left with fewer locations than their "alert if N locations fail" rule get that number lowered to fit. A monitor is never left without a location.</p>,
        preview: props.monitors.map((m) => ({ name: m.name, change })),
        action: "Apply",
      }))) return;
      const outcomes = await attempt(props.monitors, (m) => m.name, async (m) => {
        const r = withLocations(await client.syntheticMonitor(m.entityId), add, remove);
        if (!r.added.length && !r.removed.length) return "no change";
        await client.updateSyntheticMonitor(m.entityId, r.definition);
        return [r.added.length && `added ${label(r.added)}`, r.removed.length && `removed ${label(r.removed)}`, r.threshold && `alert threshold lowered to ${r.threshold}`].filter(Boolean).join("; ");
      }, (r) => String(r));
      props.onClose();
      showResults("Monitor locations changed", outcomes);
    });
  return (
    <Dialog title={`Locations of ${props.monitors.length} monitor(s)`} onClose={props.onClose}>
      <Async state={data}>
        {(locations) => (
          <table class="compact">
            <thead><tr><th>Location</th><th>Type</th><th>Used by</th><th>Change</th></tr></thead>
            <tbody>
              {locations.map((l) => (
                <tr key={l.entityId}>
                  <td>{l.name}</td>
                  <td>{humanize(l.type)}{l.status && l.status !== "ENABLED" ? <> <Badge kind="warn">{humanize(l.status)}</Badge></> : null}</td>
                  <td>{l.using} of {props.monitors.length}</td>
                  <td>
                    <select aria-label={`Change for ${l.name}`} value={choice[l.entityId] ?? ""} onChange={(e) => setChoice({ ...choice, [l.entityId]: e.currentTarget.value as LocationChoice })}>
                      <option value="">keep as is</option>
                      <option value="add" disabled={l.using === props.monitors.length}>add to all</option>
                      <option value="remove" disabled={l.using === 0}>remove from all</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Async>
      <div class="actions">
        <button type="button" onClick={props.onClose}>Cancel</button>
        <button type="button" class="primary" disabled={busy || (!add.length && !remove.length)} onClick={apply}>Apply…</button>
      </div>
    </Dialog>
  );
}

function AlertingDialog(props: { monitors: Row[]; onClose: () => void }) {
  const { client } = useCurrent()!;
  const [busy, run] = useBusy();
  const set = (on: boolean) =>
    run(async () => {
      const word = on ? "on" : "off";
      if (!(await confirm({
        title: `Turn outage alerting ${word} for ${props.monitors.length} monitor(s)?`,
        body: <p>{on ? "A failing monitor opens a problem (global and local outages)." : "Failures are still recorded, but no problem is opened and nobody is notified."}</p>,
        preview: props.monitors.map((m) => ({ name: m.name, change: `alerting ${word}` })),
        action: `Turn ${word}`,
        danger: !on,
      }))) return;
      const outcomes = await attempt(props.monitors, (m) => m.name, async (m) => {
        const def = await client.syntheticMonitor(m.entityId);
        if (alertingOn(def) === on) return `already ${word}`;
        await client.updateSyntheticMonitor(m.entityId, withAlerting(def, on));
        return `alerting ${word}`;
      }, (r) => String(r));
      props.onClose();
      showResults(`Outage alerting ${word}`, outcomes);
    });
  return (
    <Dialog title={`Outage alerting for ${props.monitors.length} monitor(s)`} onClose={props.onClose}>
      <p>Whether a failing monitor opens a problem. Thresholds and retries stay as they are.</p>
      <div class="actions">
        <button type="button" onClick={props.onClose}>Cancel</button>
        <button type="button" class="danger-outline" disabled={busy} onClick={() => set(false)}>Turn off</button>
        <button type="button" class="primary" disabled={busy} onClick={() => set(true)}>Turn on</button>
      </div>
    </Dialog>
  );
}

/** Changes how often the selected monitors run, showing each one's current frequency first. */
function FrequencyDialog(props: { monitors: Row[]; onClose: () => void; onDone: () => void }) {
  const { client } = useCurrent()!;
  const [busy, run] = useBusy();
  const [minutes, setMinutes] = useState("");
  const data = useAsync(() => Promise.all(props.monitors.map((m) => client.syntheticMonitor(m.entityId).then((def) => ({ monitor: m, def })))), [client, props.monitors]);
  const target = minutes === "" ? null : Number(minutes);
  const plan = (data.data ?? []).map(({ monitor, def }) => {
    const before = def.frequencyMin as number | undefined;
    if (target === null) return { monitor, def, before, note: "", next: null as Record<string, unknown> | null };
    if (before === target) return { monitor, def, before, note: "no change", next: null };
    try {
      return { monitor, def, before, note: "", next: withFrequency(def, target) };
    } catch (e) {
      return { monitor, def, before, note: (e as Error).message, next: null };
    }
  });
  const changing = plan.filter((p) => p.next);
  const apply = () =>
    run(async () => {
      if (target === null) return;
      if (!(await confirm({
        title: `Run ${changing.length} monitor(s) ${frequencyLabel(target)}?`,
        body: <p>A shorter interval uses more synthetic actions or requests and so more of your licence.</p>,
        preview: changing.map((p) => ({ name: p.monitor.name, change: `${frequencyLabel(p.before)} → ${frequencyLabel(target)}` })),
        action: "Change frequency",
      }))) return;
      const outcomes = await attempt(changing, (p) => p.monitor.name, (p) => client.updateSyntheticMonitor(p.monitor.entityId, p.next!), (_, p) => `${frequencyLabel(p.before)} → ${frequencyLabel(target)}`);
      props.onClose();
      props.onDone();
      showResults("Monitor frequency changed", outcomes);
    });
  return (
    <Dialog title={`Frequency of ${props.monitors.length} monitor(s)`} onClose={props.onClose}>
      <label class="field">
        <span>Run</span>
        <select aria-label="Run" value={minutes} onChange={(e) => setMinutes(e.currentTarget.value)}>
          <option value="">Choose…</option>
          {FREQUENCIES.map((f) => <option key={f} value={String(f)}>{frequencyLabel(f)}</option>)}
        </select>
      </label>
      <Async state={data} what="Reading monitor definitions">
        {() => (
          <table class="compact">
            <thead><tr><th>Monitor</th><th>Type</th><th>Now</th><th>After</th></tr></thead>
            <tbody>
              {plan.map((p) => (
                <tr key={p.monitor.entityId}>
                  <td>{p.monitor.name}</td>
                  <td>{humanize(String(p.def.type ?? ""))}</td>
                  <td>{frequencyLabel(p.before)}</td>
                  <td>{p.next ? frequencyLabel(target) : <span class="muted">{p.note}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Async>
      <div class="actions">
        <button type="button" onClick={props.onClose}>Cancel</button>
        <button type="button" class="primary" disabled={busy || !changing.length} onClick={apply}>{`Change ${changing.length} monitor(s)`}</button>
      </div>
    </Dialog>
  );
}
