import { useState } from "preact/hooks";
import type { DashboardStub } from "../api/types";
import { useCurrent } from "../store/state";
import { attempt, type Outcome } from "../api/outcomes";
import { planCopy, type CopyStep } from "../api/copyplan";
import type { Dynatrace } from "../api/dynatrace";
import { CopyToEnvironments } from "../ui/CopyDialog";
import { confirm, Dialog, download, JsonView, readFile, readFiles, showResults, useBusy } from "../ui/feedback";
import { useAsync } from "../ui/hooks";
import { Async, PageHead } from "../ui/Page";
import { Table } from "../ui/Table";

/** Classic dashboards: export, import, owner change, copy to other environments, delete. New (platform) dashboards are not reachable from a browser. */
export function Dashboards() {
  const { client } = useCurrent()!;
  const state = useAsync((signal) => client.dashboards(signal), [client]);
  const [busy, run] = useBusy();
  const [importing, setImporting] = useState<Record<string, unknown>[] | null>(null);
  const [owning, setOwning] = useState<DashboardStub[] | null>(null);
  const [copying, setCopying] = useState<DashboardStub[] | null>(null);

  const exportRows = (rows: DashboardStub[]) =>
    run(async () => {
      const full = await Promise.all(rows.map((d) => client.dashboard(d.id)));
      download(rows.length === 1 ? `dashboard-${slug(rows[0]!.name)}.json` : `dashboards-${rows.length}.json`, JSON.stringify(rows.length === 1 ? full[0] : full, null, 2));
    });

  const pickImport = () =>
    run(async () => {
      // One file or several; each may hold one dashboard or an array (DMM's multi-dashboard export).
      const texts = await readFiles();
      if (!texts.length) return;
      setImporting(texts.flatMap((text) => { const parsed: unknown = JSON.parse(text); return (Array.isArray(parsed) ? parsed : [parsed]) as Record<string, unknown>[]; }));
    });

  const remove = (rows: DashboardStub[], done: () => void) =>
    run(async () => {
      if (!(await confirm({ title: `Delete ${rows.length} dashboard(s)?`, body: <p>This cannot be undone. Export them first if you may want them back.</p>, preview: rows.map((r) => ({ name: r.name, change: "deleted" })), action: "Delete", danger: true }))) return;
      showResults("Dashboards deleted", await attempt(rows, (r) => r.name, (r) => client.deleteDashboard(r.id)));
      done();
      state.reload();
    });

  return (
    <>
      <PageHead title="Dashboards (classic)" reload={state.reload} loading={state.loading}>
        <button type="button" disabled={busy} onClick={pickImport}>Import JSON…</button>
      </PageHead>
      <Async state={state} what="Loading dashboards">
        {(rows) => (
          <Table name="dashboards" rows={rows} rowKey={(d) => d.id} selectable empty="No classic dashboards."
            columns={[
              { key: "name", label: "Dashboard", value: (d) => d.name, render: (d) => <a href={client.uiUrl(`/#dashboard;id=${d.id}`)} target="_blank" rel="noreferrer">{d.name}</a> },
              { key: "owner", label: "Owner", value: (d) => d.owner ?? "" },
            ]}
            bulk={(selected, clear) => (<>
              <button type="button" disabled={busy} onClick={() => exportRows(selected)}>Export</button>
              <button type="button" disabled={busy} onClick={() => setOwning(selected)}>Change owner…</button>
              <button type="button" disabled={busy} onClick={() => setCopying(selected)}>Copy to environments…</button>
              <button type="button" class="danger-outline" disabled={busy} onClick={() => remove(selected, clear)}>Delete</button>
            </>)} />
        )}
      </Async>
      {importing && <ImportDashboards list={importing} existing={state.data ?? []} onClose={() => setImporting(null)} onDone={state.reload} />}
      {owning && <OwnerDialog dashboards={owning} onClose={() => setOwning(null)} onDone={state.reload} />}
      {copying && (
        <CopyToEnvironments noun="dashboard(s)" names={copying.map((d) => d.name)} onClose={() => setCopying(null)}
          note="Tiles that filter by management zone, entity or application ID point to the source environment and show no data in the target until changed."
          copy={(target, overwrite) => copyDashboards(client, target, copying, overwrite)} />
      )}
    </>
  );
}

const dashName = (d: Record<string, unknown>) => String((d.dashboardMetadata as { name?: unknown } | undefined)?.name ?? "(no name)");

/** Writes one definition into `target`: new, or over the same-name dashboard with its ID kept. */
function writeDashboard(target: Dynatrace, step: CopyStep<Record<string, unknown>>): Promise<string> {
  if (step.action === "skip") return Promise.resolve("exists, skipped");
  if (step.action === "replace") return target.updateDashboard(step.targetId, step.item).then(() => `replaced ${step.targetId}`);
  // The id belongs to the source environment; Dynatrace assigns a new one.
  return target.createDashboard({ ...step.item, id: undefined }).then((r) => `created ${r.id}`);
}

async function copyDashboards(source: Dynatrace, target: Dynatrace, rows: DashboardStub[], overwrite: boolean): Promise<Outcome[]> {
  const [existing, full] = await Promise.all([target.dashboards(), Promise.all(rows.map((d) => source.dashboard(d.id)))]);
  const plan = planCopy(full, dashName, existing, overwrite);
  return attempt(plan, (s) => s.name, (s) => writeDashboard(target, s), (r) => String(r));
}

function ImportDashboards(props: { list: Record<string, unknown>[]; existing: DashboardStub[]; onClose: () => void; onDone: () => void }) {
  const { client } = useCurrent()!;
  const [overwrite, setOverwrite] = useState(false);
  const [busy, run] = useBusy();
  const plan = planCopy(props.list, dashName, props.existing, overwrite);
  const clashes = planCopy(props.list, dashName, props.existing, true).filter((s) => s.action === "replace").length;
  const go = () =>
    run(async () => {
      if (!(await confirm({ title: `Import ${props.list.length} dashboard(s)?`, preview: plan.map((s) => ({ name: s.name, change: s.action === "create" ? "new" : s.action === "replace" ? "replaces the existing one" : "exists, skipped" })), action: "Import", danger: overwrite && clashes > 0 }))) return;
      const outcomes = await attempt(plan, (s) => s.name, (s) => writeDashboard(client, s), (r) => String(r));
      props.onClose();
      showResults("Dashboards imported", outcomes);
      props.onDone();
    });
  return (
    <Dialog title={`Import ${props.list.length} dashboard(s)`} onClose={props.onClose}>
      <p>{clashes ? `${clashes} of them have the same name as a dashboard here.` : "None of them exist here yet."}</p>
      {clashes > 0 && (
        <label class="row">
          <input type="checkbox" checked={overwrite} onChange={() => setOverwrite(!overwrite)} />
          Update those instead of creating duplicates (keeps their ID, links and sharing)
        </label>
      )}
      <div class="actions">
        <button type="button" onClick={props.onClose}>Cancel</button>
        <button type="button" class="primary" disabled={busy} onClick={go}>Import…</button>
      </div>
    </Dialog>
  );
}

function OwnerDialog(props: { dashboards: DashboardStub[]; onClose: () => void; onDone: () => void }) {
  const { client } = useCurrent()!;
  const [owner, setOwner] = useState("");
  const [busy, run] = useBusy();
  const to = owner.trim();
  const targets = props.dashboards.filter((d) => d.owner !== to);
  const go = () =>
    run(async () => {
      if (!(await confirm({ title: `Give ${targets.length} dashboard(s) to ${to}?`, body: <p>The new owner can edit, share and delete them. Sharing settings stay as they are.</p>, preview: targets.map((d) => ({ name: d.name, change: `${d.owner ?? "?"} → ${to}` })), action: "Change owner" }))) return;
      const outcomes = await attempt(targets, (d) => d.name, async (d) => {
        const full = await client.dashboard(d.id);
        const meta = (full.dashboardMetadata as Record<string, unknown> | undefined) ?? {};
        await client.updateDashboard(d.id, { ...full, dashboardMetadata: { ...meta, owner: to } });
        return `owner ${to}`;
      }, (r) => String(r));
      props.onClose();
      showResults("Dashboard owner changed", outcomes);
      props.onDone();
    });
  return (
    <Dialog title={`Change owner of ${props.dashboards.length} dashboard(s)`} onClose={props.onClose}>
      <label class="field"><span>New owner (the user's login, usually an email)</span><input autoFocus value={owner} onInput={(e) => setOwner(e.currentTarget.value)} placeholder="new.owner@example.com" /></label>
      {to && !targets.length && <div class="notice">{to} already owns all of them.</div>}
      <p class="muted">For people who left, or a team account that should own shared dashboards.</p>
      <div class="actions">
        <button type="button" onClick={props.onClose}>Cancel</button>
        <button type="button" class="primary" disabled={busy || !to || !targets.length} onClick={go}>Change owner…</button>
      </div>
    </Dialog>
  );
}

export function RequestNaming() {
  const { client } = useCurrent()!;
  const state = useAsync((signal) => client.requestNamingRules(signal), [client]);
  const [viewing, setViewing] = useState<Record<string, unknown> | null>(null);
  const [busy, run] = useBusy();
  return (
    <>
      <PageHead title="Request naming" reload={state.reload} loading={state.loading}>
        <button type="button" disabled={busy} onClick={() => run(async () => {
          const text = await readFile();
          if (!text) return;
          const parsed: unknown = JSON.parse(text);
          const list = (Array.isArray(parsed) ? parsed : [parsed]) as Record<string, unknown>[];
          if (!(await confirm({ title: `Import ${list.length} rule(s)?`, preview: list.map((rule) => ({ name: String(rule.name ?? rule.namingPattern ?? "(no name)"), change: "new" })), action: "Import" }))) return;
          showResults("Rules imported", await attempt(list, (rule) => String(rule.name ?? rule.namingPattern ?? "(no name)"), (rule) => client.createRequestNamingRule({ ...rule, id: undefined, metadata: undefined })));
          state.reload();
        })}>Import JSON…</button>
      </PageHead>
      <Async state={state} what="Loading rules">
        {(rows) => (
          <Table name="request-naming" rows={rows} rowKey={(r) => r.id} selectable empty="No request naming rules."
            onRowClick={(r) => run(async () => setViewing(await client.requestNamingRule(r.id)))}
            columns={[{ key: "name", label: "Rule", value: (r) => r.name }]}
            bulk={(selected, clear) => (<>
              <button type="button" disabled={busy} onClick={() => run(async () => download(`request-naming-${selected.length}.json`, JSON.stringify(await Promise.all(selected.map((r) => client.requestNamingRule(r.id))), null, 2)))}>Export</button>
              <button type="button" class="danger-outline" disabled={busy} onClick={() => run(async () => {
                if (!(await confirm({ title: `Delete ${selected.length} rule(s)?`, body: <p>This cannot be undone.</p>, preview: selected.map((r) => ({ name: r.name, change: "deleted" })), action: "Delete", danger: true }))) return;
                showResults("Rules deleted", await attempt(selected, (r) => r.name, (r) => client.deleteRequestNamingRule(r.id)));
                clear();
                state.reload();
              })}>Delete</button>
            </>)} />
        )}
      </Async>
      {viewing && <Dialog wide title={String(viewing.namingPattern ?? viewing.id)} onClose={() => setViewing(null)}><JsonView value={viewing} /></Dialog>}
    </>
  );
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "dashboard";
}
