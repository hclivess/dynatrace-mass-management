import { useState } from "preact/hooks";
import type { Entity } from "../api/types";
import { useCurrent } from "../store/state";
import { ApiError } from "../api/http";
import { attempt, settingsResults } from "../api/outcomes";
import { PG_ALERTING, pgAlertingValue, planPgAlerting, type PgAlertingMode } from "../api/pgalerting";
import { confirm, Dialog, JsonView, showResults, useBusy } from "../ui/feedback";
import { useAsync } from "../ui/hooks";
import { Async, Badge, PageHead, time } from "../ui/Page";
import { Table, type Column } from "../ui/Table";

/** Query any entity selector; select results to add or remove tags, or set process group availability alerting, in bulk. */
export function Entities() {
  const { client } = useCurrent()!;
  const [selector, setSelector] = useState('type("SERVICE")');
  const [applied, setApplied] = useState('type("SERVICE")');
  const [viewing, setViewing] = useState<Entity | null>(null);
  const [tagging, setTagging] = useState<{ entities: Entity[]; mode: "add" | "remove" } | null>(null);
  const [alerting, setAlerting] = useState<Entity[] | null>(null);
  const types = useAsync((signal) => client.entityTypes(signal), [client]);
  const state = useAsync((signal) => client.entities(applied, "+tags,+managementZones,+lastSeenTms", "now-72h", signal), [client, applied]);

  const columns: Column<Entity>[] = [
    { key: "name", label: "Name", truncate: true, value: (e) => e.displayName },
    { key: "id", label: "Entity ID", value: (e) => e.entityId, render: (e) => <code>{e.entityId}</code> },
    { key: "tags", label: "Tags", value: (e) => (e.tags ?? []).map((t) => t.stringRepresentation).join(" "), render: (e) => <div class="tags">{(e.tags ?? []).slice(0, 5).map((t) => <span class="badge" key={t.stringRepresentation}>{t.stringRepresentation}</span>)}</div> },
    { key: "zones", label: "Management zones", value: (e) => (e.managementZones ?? []).map((z) => z.name).join(", ") },
    { key: "seen", label: "Last seen", value: (e) => e.lastSeenTms, render: (e) => time(e.lastSeenTms) },
  ];

  return (
    <>
      <PageHead title="Entities & tags" reload={state.reload} loading={state.loading} />
      <form class="inline" style={{ marginBottom: "0.8rem" }} onSubmit={(e) => { e.preventDefault(); setApplied(selector.trim()); }}>
        <select aria-label="Entity type" onChange={(e) => { const t = e.currentTarget.value; if (t) { setSelector(`type("${t}")`); setApplied(`type("${t}")`); } }} value="">
          <option value="">Type…</option>
          {(types.data ?? []).map((t) => <option key={t.type} value={t.type}>{t.displayName ?? t.type}</option>)}
        </select>
        <input style={{ flex: 1, minWidth: "16rem", fontFamily: "var(--mono)" }} aria-label="Entity selector" value={selector} onInput={(e) => setSelector(e.currentTarget.value)} />
        <button type="submit" class="primary">Query</button>
      </form>
      <Async state={state} what="Querying entities">
        {(rows) => (
          <Table
            name="entities"
            rows={rows}
            columns={columns}
            rowKey={(e) => e.entityId}
            selectable
            onRowClick={(e) => client.entity(e.entityId).then(setViewing, () => setViewing(e))}
            bulk={(selected) => (
              <>
                <button type="button" onClick={() => setTagging({ entities: selected, mode: "add" })}>Add tag…</button>
                <button type="button" onClick={() => setTagging({ entities: selected, mode: "remove" })}>Remove tag…</button>
                {selected.some(isProcessGroup) && <button type="button" onClick={() => setAlerting(selected.filter(isProcessGroup))}>Availability alerting…</button>}
              </>
            )}
          />
        )}
      </Async>
      {viewing && <Dialog wide title={viewing.displayName} onClose={() => setViewing(null)}><JsonView value={viewing} /></Dialog>}
      {alerting && <AvailabilityDialog groups={alerting} onClose={() => setAlerting(null)} />}
      {tagging && <TagDialog {...tagging} onClose={() => setTagging(null)} onDone={state.reload} />}
    </>
  );
}

function TagDialog(props: { entities: Entity[]; mode: "add" | "remove"; onClose: () => void; onDone: () => void }) {
  const { client } = useCurrent()!;
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [busy, run] = useBusy();
  const ids = props.entities.map((e) => e.entityId);

  return (
    <Dialog title={`${props.mode === "add" ? "Add a tag to" : "Remove a tag from"} ${ids.length} entit${ids.length === 1 ? "y" : "ies"}`} onClose={props.onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            const tag = value.trim() ? `${key.trim()}:${value.trim()}` : key.trim();
            const change = props.mode === "add" ? `+ ${tag}` : value.trim() ? `− ${tag}` : `− every ${key.trim()} tag`;
            if (!(await confirm({ title: `${props.mode === "add" ? "Add" : "Remove"} tag ${tag} on ${ids.length} entit${ids.length === 1 ? "y" : "ies"}?`, preview: props.entities.map((en) => ({ name: en.displayName, change })), action: props.mode === "add" ? "Add tag" : "Remove tag", danger: props.mode === "remove" }))) return;
            // Entity selectors take up to 100 IDs each. The API answers per call with a count, not per entity.
            const batches: string[][] = [];
            for (let i = 0; i < ids.length; i += 100) batches.push(ids.slice(i, i + 100));
            const outcomes = await attempt(
              batches,
              (b) => (batches.length === 1 ? `${b.length} entit${b.length === 1 ? "y" : "ies"}` : `Entities ${batches.indexOf(b) * 100 + 1}–${batches.indexOf(b) * 100 + b.length}`),
              (b) => {
                const selector = `entityId(${b.map((id) => `"${id}"`).join(",")})`;
                return props.mode === "add"
                  ? client.addTags(selector, [{ key: key.trim(), ...(value.trim() ? { value: value.trim() } : {}) }])
                  : client.deleteTag(selector, key.trim(), value.trim() || undefined);
              },
              (r, b) => `Dynatrace matched ${(r as { matchedEntitiesCount?: number }).matchedEntitiesCount ?? "?"} of ${b.length}`,
            );
            showResults(`Tag ${tag} ${props.mode === "add" ? "added" : "removed"}`, outcomes);
            props.onDone();
            props.onClose();
          });
        }}
      >
        <label class="field"><span>Key</span><input required autoFocus value={key} onInput={(e) => setKey(e.currentTarget.value)} placeholder="owner" /></label>
        <label class="field"><span>Value (optional)</span><input value={value} onInput={(e) => setValue(e.currentTarget.value)} placeholder="team-payments" />
          {props.mode === "remove" && <small>Empty removes every tag with this key.</small>}
        </label>
        <p class="muted">Only manual tags (added through the API or UI) can be changed; tags from auto-tag rules or the environment stay.</p>
        <div class="actions">
          <button type="button" onClick={props.onClose}>Cancel</button>
          <button type="submit" class={props.mode === "remove" ? "danger" : "primary"} disabled={busy || !key.trim()}>{props.mode === "add" ? "Add tag" : "Remove tag"}</button>
        </div>
      </form>
    </Dialog>
  );
}

const isProcessGroup = (e: Entity) => e.entityId.startsWith("PROCESS_GROUP-");

/**
 * Turns process group availability alerting on or off for many groups at once; Dynatrace's UI
 * only has it on each group's own settings page. Updates the group's object or creates one.
 */
function AvailabilityDialog(props: { groups: Entity[]; onClose: () => void }) {
  const { client } = useCurrent()!;
  const [mode, setMode] = useState<PgAlertingMode>("ON_PGI_UNAVAILABILITY");
  const [threshold, setThreshold] = useState("1");
  const [busy, run] = useBusy();
  const current = useAsync(async (signal) => {
    const ids = props.groups.map((g) => g.entityId);
    const found = [];
    // Keep the scopes list short enough for a URL.
    for (let i = 0; i < ids.length; i += 50) found.push(...(await client.settings(PG_ALERTING, ids.slice(i, i + 50).join(","), signal)));
    return found;
  }, [client, props.groups]);

  let error = "";
  let value = null;
  try {
    value = pgAlertingValue(mode, Number(threshold));
  } catch (e) {
    error = (e as Error).message;
  }
  const plan = value && current.data ? planPgAlerting(props.groups, current.data, value) : [];
  const changing = plan.filter((p) => p.changes);

  const apply = () =>
    run(async () => {
      if (!value) return;
      if (!(await confirm({ title: `Change availability alerting on ${changing.length} process group(s)?`, preview: changing.map((p) => ({ name: p.entity.displayName, change: `${p.before} → ${p.after}` })), action: "Apply" }))) return;
      const outcomes = await attempt(
        changing,
        (p) => p.entity.displayName,
        async (p) => {
          if (p.existing) return client.updateSetting(p.existing.objectId, value, p.existing.schemaVersion);
          const [r] = await settingsResults(() => client.writeSettings([{ schemaId: PG_ALERTING, scope: p.entity.entityId, value }]));
          if (!r || r.code >= 300) throw new ApiError(r?.error?.message ?? `HTTP ${r?.code ?? "?"}`, r?.code ?? 0, r);
          return r;
        },
        (_, p) => `${p.before} → ${p.after}`,
      );
      showResults("Availability alerting changed", outcomes);
      props.onClose();
    });

  return (
    <Dialog wide title={`Availability alerting for ${props.groups.length} process group(s)`} onClose={props.onClose}>
      <label class="field">
        <span>Alerting</span>
        <select aria-label="Alerting" value={mode} onChange={(e) => setMode(e.currentTarget.value as PgAlertingMode)}>
          <option value="ON_PGI_UNAVAILABILITY">Alert if any process instance becomes unavailable</option>
          <option value="ON_INSTANCE_COUNT_VIOLATION">Alert if fewer than N instances are running</option>
          <option value="off">Off</option>
        </select>
      </label>
      {mode === "ON_INSTANCE_COUNT_VIOLATION" && (
        <label class="field"><span>Minimum running instances</span><input aria-label="Minimum running instances" type="number" min={1} step={1} value={threshold} onInput={(e) => setThreshold(e.currentTarget.value)} /></label>
      )}
      {error && <div class="notice warn">{error}</div>}
      <p class="muted">Problems open as availability problems and follow your alerting profiles like any other.</p>
      <Async state={current} what="Reading current settings">
        {() => (
          <table class="compact">
            <thead><tr><th>Process group</th><th>Now</th><th>After</th></tr></thead>
            <tbody>
              {plan.map((p) => (
                <tr key={p.entity.entityId}>
                  <td>{p.entity.displayName}</td>
                  <td>{p.before === "off" ? <Badge kind="warn">off</Badge> : p.before}</td>
                  <td>{p.changes ? p.after : <span class="muted">no change</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Async>
      <div class="actions">
        <button type="button" onClick={props.onClose}>Cancel</button>
        <button type="button" class="primary" disabled={busy || !changing.length} onClick={apply}>{busy ? "Applying…" : `Apply to ${changing.length} group(s)`}</button>
      </div>
    </Dialog>
  );
}
