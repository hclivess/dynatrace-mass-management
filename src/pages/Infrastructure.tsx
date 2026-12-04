import { useState } from "preact/hooks";
import type { ActiveGate, Extension, NetworkZone, SyntheticMonitor } from "../api/types";
import { useCurrent } from "../store/state";
import { attempt, failure } from "../api/outcomes";
import { confirm, Dialog, download, JsonView, notify, pickFile, showResults, useBusy } from "../ui/feedback";
import { useAsync } from "../ui/hooks";
import { Async, Badge, humanize, PageHead, time } from "../ui/Page";
import { Table, type Column } from "../ui/Table";

export function ActiveGates() {
  const { client } = useCurrent()!;
  const state = useAsync((signal) => client.activeGates(signal), [client]);
  const columns: Column<ActiveGate>[] = [
    { key: "host", label: "Hostname", value: (a) => a.hostname },
    { key: "state", label: "State", value: (a) => (a.offlineSince ? "offline" : "online"), render: (a) => <Badge kind={a.offlineSince ? "bad" : "ok"}>{a.offlineSince ? `offline since ${time(a.offlineSince)}` : "online"}</Badge> },
    { key: "type", label: "Type", value: (a) => a.type, render: (a) => humanize(a.type) },
    { key: "version", label: "Version", value: (a) => a.version },
    { key: "zone", label: "Network zone", value: (a) => a.networkZone ?? "" },
    { key: "group", label: "Group", value: (a) => a.group ?? "" },
    { key: "update", label: "Auto-update", value: (a) => a.autoUpdateStatus ?? "", render: (a) => (a.autoUpdateStatus === "OUTDATED" ? <Badge kind="warn">Outdated</Badge> : a.autoUpdateStatus === "UP2DATE" ? "Up to date" : humanize(a.autoUpdateStatus)) },
    { key: "modules", label: "Modules", value: (a) => (a.modules ?? []).filter((m) => m.enabled).map((m) => m.type).join(", "), render: (a) => (a.modules ?? []).filter((m) => m.enabled).map((m) => humanize(m.type)).join(", ") },
  ];
  return (
    <>
      <PageHead title="ActiveGates" reload={state.reload} loading={state.loading} />
      <Async state={state} what="Loading ActiveGates">
        {(rows) => <Table name="activegates" rows={rows} columns={columns} rowKey={(a) => a.id} empty="No ActiveGates connected." />}
      </Async>
    </>
  );
}

export function NetworkZones() {
  const { client } = useCurrent()!;
  const state = useAsync((signal) => client.networkZones(signal), [client]);
  const [editing, setEditing] = useState<NetworkZone | null>(null);
  const [busy, run] = useBusy();

  const remove = (zone: NetworkZone) =>
    run(async () => {
      if ((zone.numOfOneAgentsUsing ?? 0) > 0 || (zone.numOfConfiguredActiveGates ?? 0) > 0) {
        notify(`${zone.id} is still used by ${zone.numOfOneAgentsUsing ?? 0} OneAgent(s) and ${zone.numOfConfiguredActiveGates ?? 0} ActiveGate(s). Move them first.`, "error");
        return;
      }
      if (!(await confirm({ title: `Delete network zone ${zone.id}?`, body: <p>No agents use it.</p>, preview: [{ name: zone.id, change: "deleted" }], action: "Delete", danger: true }))) return;
      showResults("Network zone deleted", await attempt([zone], (z) => z.id, (z) => client.deleteNetworkZone(z.id)));
      state.reload();
    });

  const columns: Column<NetworkZone>[] = [
    { key: "id", label: "Zone", value: (z) => z.id, render: (z) => <code>{z.id}</code> },
    { key: "desc", label: "Description", value: (z) => z.description ?? "" },
    { key: "agents", label: "OneAgents", align: "right", value: (z) => z.numOfOneAgentsUsing ?? 0 },
    { key: "ags", label: "ActiveGates", align: "right", value: (z) => z.numOfConfiguredActiveGates ?? 0 },
    { key: "alt", label: "Alternatives", value: (z) => (z.alternativeZones ?? []).join(", ") },
  ];
  return (
    <>
      <PageHead title="Network zones" reload={state.reload} loading={state.loading}>
        <button type="button" class="primary" onClick={() => setEditing({ id: "" })}>New zone…</button>
      </PageHead>
      <Async state={state} what="Loading network zones">
        {(rows) => (
          <Table name="network-zones" rows={rows} columns={columns} rowKey={(z) => z.id} empty="No network zones."
            actions={(z) => (<><button type="button" class="small" onClick={() => setEditing(z)}>Edit</button><button type="button" class="small danger-outline" disabled={busy || z.id === "default"} onClick={() => remove(z)}>Delete</button></>)} />
        )}
      </Async>
      {editing && <ZoneDialog zone={editing} onClose={() => setEditing(null)} onSaved={state.reload} />}
    </>
  );
}

function ZoneDialog(props: { zone: NetworkZone; onClose: () => void; onSaved: () => void }) {
  const { client } = useCurrent()!;
  const isNew = !props.zone.id;
  const [id, setId] = useState(props.zone.id);
  const [description, setDescription] = useState(props.zone.description ?? "");
  const [alternatives, setAlternatives] = useState((props.zone.alternativeZones ?? []).join(", "));
  const [busy, run] = useBusy();
  return (
    <Dialog title={isNew ? "New network zone" : `Edit ${props.zone.id}`} onClose={props.onClose}>
      <label class="field"><span>Zone ID</span><input disabled={!isNew} value={id} onInput={(e) => setId(e.currentTarget.value.toLowerCase())} placeholder="eu.prague" /><small>Lowercase letters, digits, dots, dashes and underscores.</small></label>
      <label class="field"><span>Description</span><input value={description} onInput={(e) => setDescription(e.currentTarget.value)} /></label>
      <label class="field"><span>Alternative zones (comma-separated)</span><input value={alternatives} onInput={(e) => setAlternatives(e.currentTarget.value)} /></label>
      <div class="actions">
        <button type="button" onClick={props.onClose}>Cancel</button>
        <button type="button" class="primary" disabled={busy || !/^[a-z0-9._-]+$/.test(id)} onClick={() => run(async () => {
          const alt = alternatives.split(",").map((s) => s.trim()).filter(Boolean).join(", ");
          const before = isNew ? "" : `description “${props.zone.description ?? ""}”, alternatives “${(props.zone.alternativeZones ?? []).join(", ")}” → `;
          if (!(await confirm({ title: isNew ? `Create network zone ${id}?` : `Save network zone ${id}?`, preview: [{ name: id, change: `${isNew ? "new: " : before}description “${description}”, alternatives “${alt}”` }], action: "Save" }))) return;
          showResults("Network zone saved", await attempt([id], (z) => z, (z) => client.saveNetworkZone(z, description, alternatives.split(",").map((s) => s.trim()).filter(Boolean))));
          props.onSaved();
          props.onClose();
        })}>Save</button>
      </div>
    </Dialog>
  );
}

export function Extensions() {
  const { client } = useCurrent()!;
  const state = useAsync((signal) => client.extensions(signal), [client]);
  const [viewing, setViewing] = useState<{ name: string; data: unknown } | null>(null);
  const [busy, run] = useBusy();
  const columns: Column<Extension>[] = [
    { key: "name", label: "Extension", value: (e) => e.extensionName },
    { key: "version", label: "Version", value: (e) => e.version },
    { key: "author", label: "Author", value: (e) => e.author?.name ?? "" },
  ];
  const upload = () =>
    run(async () => {
      const file = await pickFile(".zip,application/zip");
      if (!file) return;
      let checked: Awaited<ReturnType<typeof client.uploadExtension>>;
      try {
        checked = await client.uploadExtension(file, true);
      } catch (error) {
        // Validation failed: show what Dynatrace said about the zip.
        return showResults("Extension rejected", [failure(file.name, error)]);
      }
      if (!(await confirm({ title: `Upload ${checked?.extensionName ? `${checked.extensionName} ${checked.version}` : file.name}?`, body: <p>Dynatrace validated {file.name}. Uploading adds this version; it does not activate it.</p>, preview: [{ name: checked?.extensionName ? `${checked.extensionName} ${checked.version}` : file.name, change: "new version" }], action: "Upload" }))) return;
      showResults("Extension uploaded", await attempt([file], (f) => f.name, (f) => client.uploadExtension(f), (r) => {
        const added = r as { extensionName?: string; version?: string };
        return `${added.extensionName ?? "?"} ${added.version ?? "?"} uploaded; not activated yet`;
      }));
      state.reload();
    });
  const details = (e: Extension) =>
    run(async () => {
      const [versions, active, configs] = await Promise.all([
        client.extensionVersions(e.extensionName),
        client.extensionEnvironmentConfig(e.extensionName).catch((err: Error) => err.message),
        client.extensionConfigs(e.extensionName).catch((err: Error) => err.message),
      ]);
      setViewing({ name: e.extensionName, data: { activeVersion: active === null ? "not enabled" : active, versions, monitoringConfigurations: configs } });
    });
  return (
    <>
      <PageHead title="Extensions" reload={state.reload} loading={state.loading}>
        <button type="button" class="primary" disabled={busy} onClick={upload}>Upload zip…</button>
      </PageHead>
      <p class="intro">Extensions 2.0 environment API: deprecated by Dynatrace, working until the end of 2027. Download gives the zip exactly as it was uploaded, signature included.</p>
      <Async state={state} what="Loading extensions">
        {(rows) => (
          <Table name="extensions" rows={rows} columns={columns} rowKey={(e) => `${e.extensionName}@${e.version}`}
            onRowClick={details}
            actions={(e) => (<>
              <button type="button" class="small" disabled={busy} onClick={() => run(async () => {
                download(extensionFileName(e.extensionName, e.version), await client.downloadExtension(e.extensionName, e.version));
              })}>Download</button>
              <button type="button" class="small danger-outline" disabled={busy} onClick={() => run(async () => {
                if (!(await confirm({ title: `Remove ${e.extensionName} ${e.version}?`, body: <p>Monitoring configurations using this version stop.</p>, preview: [{ name: `${e.extensionName} ${e.version}`, change: "removed" }], action: "Remove", danger: true }))) return;
                showResults("Extension version removed", await attempt([e], (x) => `${x.extensionName} ${x.version}`, (x) => client.deleteExtensionVersion(x.extensionName, x.version)));
                state.reload();
              })}>Remove</button>
            </>)} />
        )}
      </Async>
      {viewing && <Dialog wide title={viewing.name} onClose={() => setViewing(null)}><JsonView value={viewing.data} /></Dialog>}
    </>
  );
}

/** custom:com.example.x 1.2.0 → custom_com.example.x-1.2.0.zip (no colon: Windows rejects it in file names). */
export function extensionFileName(name: string, version: string): string {
  return `${name.replace(/[^\w.-]/g, "_")}-${version.replace(/[^\w.-]/g, "_")}.zip`;
}

export function Synthetic() {
  const { client } = useCurrent()!;
  const state = useAsync((signal) => client.syntheticMonitors(signal), [client]);
  const [busy, run] = useBusy();
  const toggle = (rows: SyntheticMonitor[], enabled: boolean, done: () => void) =>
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
  return (
    <>
      <PageHead title="Synthetic monitors" reload={state.reload} loading={state.loading} />
      <Async state={state} what="Loading monitors">
        {(rows) => (
          <Table name="synthetic" rows={rows} rowKey={(m) => m.entityId} selectable empty="No synthetic monitors."
            columns={[
              { key: "name", label: "Monitor", value: (m) => m.name },
              { key: "type", label: "Type", value: (m) => m.type, render: (m) => humanize(m.type) },
              { key: "enabled", label: "State", value: (m) => (m.enabled ? "enabled" : "disabled"), render: (m) => <Badge kind={m.enabled ? "ok" : "bad"}>{m.enabled ? "enabled" : "disabled"}</Badge> },
            ]}
            bulk={(selected, clear) => (<><button type="button" disabled={busy} onClick={() => toggle(selected, true, clear)}>Enable</button><button type="button" class="danger-outline" disabled={busy} onClick={() => toggle(selected, false, clear)}>Disable</button></>)} />
        )}
      </Async>
    </>
  );
}
