import { useMemo, useState } from "preact/hooks";
import { ipAddresses, matchHostList } from "../api/hostlist";
import { HOST_MONITORING, HOST_MONITORING_MODE } from "../api/schemas";
import type { Dynatrace } from "../api/dynatrace";
import type { Entity, SettingsObject, SettingsWrite } from "../api/types";
import { useCurrent } from "../store/state";
import { confirm, Dialog, notify, Preview, readFile, showResults, useBusy } from "../ui/feedback";
import { failure, settingsOutcomes, settingsResults, type Outcome } from "../api/outcomes";
import { navigate, useAsync, useRoute } from "../ui/hooks";
import { Ago, Async, Badge, humanize, PageHead } from "../ui/Page";
import { Table, type Column } from "../ui/Table";
import { NewWindowDialog } from "./Maintenance";

interface HostRow {
  host: Entity;
  monitoring?: SettingsObject;
  enabled: boolean;
  mode: string;
  hostUnits?: number;
  agentVersion: string;
}

/**
 * Host inventory, and bulk enable/disable of OneAgent monitoring. Monitoring is a per-host
 * Settings 2.0 object (builtin:host.monitoring) since Config API v1 hosts/{id}/monitoring was
 * deprecated; one batch write changes hundreds of hosts. Hosts can also be selected from a pasted
 * list (#/hosts?paste=1 opens it), and every bulk action then applies to them.
 */
export function Hosts() {
  const { client } = useCurrent()!;
  const [busy, run] = useBusy();
  const { params } = useRoute();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [maintaining, setMaintaining] = useState<Entity[] | null>(null);
  const pasting = params.get("paste") === "1";
  const state = useAsync(
    async (signal) => {
      // Host units and agent versions come from the OneAgent inventory, which some tokens cannot
      // read; the page still works without them and says so.
      const [hosts, monitoring, agents] = await Promise.all([
        client.hosts(signal),
        client.settings(HOST_MONITORING, undefined, signal).catch(() => [] as SettingsObject[]),
        client.oneAgents(signal).catch(() => null),
      ]);
      const byHost = new Map(monitoring.map((o) => [o.scope, o]));
      const agentByHost = new Map((agents ?? []).map((a) => [a.hostInfo.entityId, a]));
      const rows = hosts.map((host): HostRow => {
        const setting = byHost.get(host.entityId);
        const agent = agentByHost.get(host.entityId);
        const v = agent?.agentVersion;
        return {
          host,
          monitoring: setting,
          enabled: setting ? setting.value.enabled !== false : true,
          mode: String(host.properties?.monitoringMode ?? agent?.hostInfo.monitoringMode ?? ""),
          hostUnits: agent ? Number(agent.hostInfo.consumedHostUnits) || undefined : undefined,
          // installerVersion is "1.345.93.20261014-101500"; the build stamp is noise in a table.
          agentVersion: v ? `${v.major}.${v.minor}.${v.revision}` : String(host.properties?.installerVersion ?? "").split(".").slice(0, 3).join("."),
        };
      });
      return { rows, hostUnitsKnown: agents !== null };
    },
    [client],
  );

  const setMonitoring = (rows: HostRow[], enabled: boolean, done: () => void) =>
    run(async () => {
      const targets = rows.filter((r) => r.enabled !== enabled);
      if (!targets.length) return notify(`All selected hosts are already ${enabled ? "enabled" : "disabled"}.`);
      const ok = await confirm({
        title: `${enabled ? "Enable" : "Disable"} monitoring on ${targets.length} host(s)?`,
        body: enabled ? (
          <p>OneAgent resumes sending data from these hosts.</p>
        ) : (
          <p>OneAgent stops monitoring these hosts. They stop consuming host units and stop raising problems until you enable them again.</p>
        ),
        preview: targets.map((r) => ({ name: r.host.displayName, change: enabled ? "disabled → enabled" : "enabled → disabled" })),
        action: enabled ? "Enable" : "Disable",
        danger: !enabled,
      });
      if (!ok) return;
      const writes: SettingsWrite[] = targets.map((r) => ({
        schemaId: HOST_MONITORING,
        scope: r.host.entityId,
        value: { ...(r.monitoring?.value ?? {}), enabled },
        ...(r.monitoring ? { objectId: r.monitoring.objectId } : {}),
      }));
      const outcomes = await writeInBatches(client, writes, targets.map((r) => r.host.displayName), enabled ? "enabled" : "disabled");
      showResults(`Monitoring ${enabled ? "enabled" : "disabled"}`, outcomes);
      done();
      state.reload();
    });

  const setMode = (rows: HostRow[], mode: string, done: () => void) =>
    run(async () => {
      const targets = rows.filter((r) => r.mode !== mode);
      if (!targets.length) return notify(`All selected hosts are already ${humanize(mode)}.`);
      const already = rows.length - targets.length;
      if (!(await confirm({ title: `Switch ${targets.length} host(s) to ${humanize(mode)}?`, body: <p>Changing monitoring mode changes host-unit consumption. Full-stack restarts of monitored processes may be needed.{already > 0 && ` ${already} selected host(s) already use this mode and stay as they are.`}</p>, preview: targets.map((r) => ({ name: r.host.displayName, change: `${humanize(r.mode) || "unknown"} → ${humanize(mode)}` })), action: "Switch" }))) return;
      const outcomes = await writeInBatches(client, targets.map((r) => ({ schemaId: HOST_MONITORING_MODE, scope: r.host.entityId, value: { monitoringMode: mode } })), targets.map((r) => r.host.displayName), `switched to ${humanize(mode)}`);
      showResults(`Switched to ${humanize(mode)}`, outcomes);
      done();
      state.reload();
    });

  const columns: Column<HostRow>[] = [
    { key: "name", label: "Host", truncate: true, value: (r) => r.host.displayName, render: (r) => <a href={client.uiUrl(`/#newhosts/hostdetails;id=${r.host.entityId}`)} target="_blank" rel="noreferrer">{r.host.displayName}</a> },
    { key: "monitoring", label: "Monitoring", value: (r) => (r.enabled ? "enabled" : "disabled"), render: (r) => <Badge kind={r.enabled ? "ok" : "bad"}>{r.enabled ? "enabled" : "disabled"}</Badge> },
    { key: "mode", label: "Mode", value: (r) => r.mode, render: (r) => humanize(r.mode) },
    { key: "group", label: "Host group", value: (r) => String(r.host.properties?.hostGroupName ?? "") },
    { key: "os", label: "OS", value: (r) => String(r.host.properties?.osType ?? ""), render: (r) => humanize(String(r.host.properties?.osType ?? "")) },
    { key: "units", label: "Host units", align: "right", value: (r) => r.hostUnits },
    { key: "agent", label: "Agent", value: (r) => r.agentVersion },
    { key: "seen", label: "Last seen", value: (r) => r.host.lastSeenTms, render: (r) => <Ago ms={r.host.lastSeenTms} /> },
    { key: "tags", label: "Tags", truncate: true, value: (r) => (r.host.tags ?? []).map((t) => t.stringRepresentation).join(" "), render: (r) => <div class="tags">{(r.host.tags ?? []).slice(0, 1).map((t) => <span class="badge" key={t.stringRepresentation}>{t.stringRepresentation}</span>)}{(r.host.tags?.length ?? 0) > 1 && <span class="muted">+{r.host.tags!.length - 1}</span>}</div> },
  ];

  return (
    <>
      <PageHead title="Hosts" reload={state.reload} loading={state.loading}>
        <button type="button" disabled={!state.data} onClick={() => navigate("/hosts", { paste: "1" })}>Select from list…</button>
      </PageHead>
      <Async state={state} what="Loading hosts">
        {({ rows, hostUnitsKnown }) => (
          <>
            <div class="grid" style={{ marginBottom: "1rem" }}>
              <div class="tile"><div class="label">Hosts</div><div class="value">{rows.length}</div></div>
              <div class="tile"><div class="label">Monitoring disabled</div><div class={`value${rows.some((r) => !r.enabled) ? " bad" : ""}`}>{rows.filter((r) => !r.enabled).length}</div></div>
              <div class="tile" title={hostUnitsKnown ? undefined : "The token cannot read the OneAgent inventory (oneAgents.read)."}><div class="label">Host units</div><div class="value">{hostUnitsKnown ? round(rows.reduce((s, r) => s + (r.hostUnits ?? 0), 0)) : "n/a"}</div></div>
              <div class="tile"><div class="label">Host groups</div><div class="value">{new Set(rows.map((r) => r.host.properties?.hostGroupName).filter(Boolean)).size}</div></div>
            </div>
            <Table
              name="hosts"
              rows={rows}
              columns={hostUnitsKnown ? columns : columns.filter((c) => c.key !== "units")}
              rowKey={(r) => r.host.entityId}
              selectable
              selected={selected}
              onSelectedChange={setSelected}
              empty="No hosts reported in the last 3 days."
              bulk={(selected, clear) => (
                <>
                  <strong>{selected.length} selected</strong>
                  <button type="button" disabled={busy} onClick={() => setMonitoring(selected, true, clear)}>Enable monitoring</button>
                  <button type="button" class="danger-outline" disabled={busy} onClick={() => setMonitoring(selected, false, clear)}>Disable monitoring</button>
                  <select
                    aria-label="Monitoring mode"
                    disabled={busy}
                    value=""
                    onChange={(e) => {
                      const mode = e.currentTarget.value;
                      e.currentTarget.value = "";
                      if (mode) setMode(selected, mode, clear);
                    }}
                  >
                    <option value="">Set mode…</option>
                    <option value="FULL_STACK">Full-stack</option>
                    <option value="INFRA_ONLY">Infrastructure</option>
                    <option value="DISCOVERY">Discovery</option>
                  </select>
                  <button type="button" disabled={busy} onClick={() => setMaintaining(selected.map((r) => r.host))}>Maintenance window…</button>
                  <span class="muted">Tip: filter by host group, then select all.</span>
                </>
              )}
            />
            {maintaining && <NewWindowDialog entities={maintaining} onClose={() => setMaintaining(null)} />}
            {pasting && (
              <PasteDialog
                rows={rows}
                onClose={() => navigate("/hosts")}
                onSelect={(found) => {
                  setSelected(new Set(found.map((r) => r.host.entityId)));
                  navigate("/hosts");
                }}
              />
            )}
          </>
        )}
      </Async>
    </>
  );
}

/** Pasting a list of host names, IDs or IP addresses selects those hosts. */
function PasteDialog(props: { rows: HostRow[]; onClose: () => void; onSelect: (rows: HostRow[]) => void }) {
  const [text, setText] = useState("");
  const candidates = useMemo(() => props.rows.map((row) => ({ row, entityId: row.host.entityId, displayName: row.host.displayName, ipAddresses: ipAddresses(row.host.properties) })), [props.rows]);
  const match = useMemo(() => matchHostList(text, candidates), [text, candidates]);
  const found = match.found.map((c) => c.row);
  return (
    <Dialog title="Select hosts from a list" onClose={props.onClose}>
      <p class="muted" style={{ marginTop: 0 }}>
        Paste host names, host IDs (HOST-…) or IP addresses: one per line, separated by commas, or a whole table (CSV, or cells copied from a
        spreadsheet). In a table, only the columns that name hosts are used. Full and short names match each other. The bulk actions (monitoring
        on or off, monitoring mode) then apply to the hosts found, and each one asks before it changes anything.
      </p>
      <div class="row" style={{ marginBottom: "0.6rem" }}>
        <button type="button" class="small" onClick={async () => {
          const file = await readFile(".csv,.tsv,.txt,text/csv,text/plain");
          if (file !== null) setText(file);
        }}>Load CSV file…</button>
      </div>
      <label class="field">
        <span>Hosts</span>
        <textarea autoFocus value={text} onInput={(e) => setText(e.currentTarget.value)} placeholder={"web01.example.com\nweb02\nHOST-0123456789ABCDEF"} />
      </label>
      {text.trim() && (
        <div aria-live="polite">
          <p>
            <strong>{found.length} found</strong>
            {match.notFound.length > 0 && `, ${match.notFound.length} not found`}
            {match.ambiguous.length > 0 && `, ${match.ambiguous.length} matching several hosts (not selected)`}
          </p>
          {match.table && (
            <p class="muted">
              Read as a table: {match.table.rows} row{match.table.rows === 1 ? "" : "s"}{match.table.header && ", first row skipped as column titles"}. Hosts
              taken from: {match.table.columns.join(", ")}.
            </p>
          )}
          {found.length > 0 && <Preview head={`Hosts that will be selected (${found.length})`} items={found.map((r) => ({ name: r.host.displayName, change: `${r.host.entityId} · ${humanize(r.mode) || "mode unknown"} · ${r.enabled ? "monitored" : "not monitored"}` }))} />}
          {match.notFound.length > 0 && (
            <div class="notice warn">
              <strong>Not found:</strong> {match.notFound.join(", ")}
              <div class="muted">This page lists hosts seen in the last 3 days.</div>
            </div>
          )}
          {match.ambiguous.length > 0 && (
            <div class="notice warn">
              <strong>Several hosts match:</strong>{" "}
              {match.ambiguous.map((a) => `${a.entry} (${a.candidates.join(", ")})`).join("; ")}
              <div class="muted">Paste the host ID (HOST-…) of the one you mean.</div>
            </div>
          )}
        </div>
      )}
      <div class="actions">
        <button type="button" onClick={props.onClose}>Cancel</button>
        <button type="button" class="primary" disabled={!found.length} onClick={() => props.onSelect(found)}>
          Select {found.length} host{found.length === 1 ? "" : "s"}
        </button>
      </div>
    </Dialog>
  );
}

/** Settings writes in batches of 100; returns how many failed. */
/** Writes in batches of 100 and returns the API's answer for each host; a failed batch marks its hosts failed. */
async function writeInBatches(client: Dynatrace, writes: SettingsWrite[], names: string[], okText: string): Promise<Outcome[]> {
  const outcomes: Outcome[] = [];
  for (let i = 0; i < writes.length; i += 100) {
    const batch = names.slice(i, i + 100);
    try {
      outcomes.push(...settingsOutcomes(batch, await settingsResults(() => client.writeSettings(writes.slice(i, i + 100))), okText));
    } catch (error) {
      outcomes.push(...batch.map((name) => failure(name, error)));
    }
  }
  return outcomes;
}

function round(n: number): string {
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}
