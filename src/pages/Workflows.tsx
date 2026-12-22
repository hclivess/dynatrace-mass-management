import { useState } from "preact/hooks";
import { attempt } from "../api/outcomes";
import type { Http } from "../api/http";
import {
  cancelExecution,
  createWorkflow,
  durationSeconds,
  exportWorkflow,
  listExecutions,
  listWorkflows,
  parseWorkflowFile,
  planAccess,
  portable,
  runWorkflow,
  setAccess,
  setDeployed,
  sinceOf,
  splitByTitle,
  startedMs,
  STATE_KIND,
  trashWorkflow,
  type Execution,
  type Workflow,
  type WorkflowExport,
} from "../api/workflows";
import { explainProxy, platformHttp, savedProxy } from "../store/platform";
import { useAppState, useCurrent } from "../store/state";
import type { Environment } from "../store/vault";
import { confirm, Dialog, download, readFile, showResults, useBusy } from "../ui/feedback";
import { useAsync } from "../ui/hooks";
import { Ago, Async, Badge, PageHead, RangeSelect, time } from "../ui/Page";
import { Table, type Column } from "../ui/Table";

/** The platform client of an environment, with the proxy hint in the error when it cannot be reached. */
async function withPlatform<T>(env: Environment, work: (http: Http) => Promise<T>, admin = false): Promise<T> {
  const proxy = savedProxy();
  try {
    return await work(platformHttp(env, proxy, admin ? { adminAccess: true } : undefined));
  } catch (e) {
    throw new Error(explainProxy(e instanceof Error ? e.message : String(e), proxy));
  }
}

/** Dynatrace makes whoever updates a workflow its actor, except in Workflow admin mode. */
const ACTOR_NOTE = "Dynatrace also makes the token's user the actor, the user the workflow runs as. Workflow admin mode avoids that.";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * Workflows (AutomationEngine) of the current environment through the Platform API and the local
 * proxy: run, activate or deactivate, export, import, copy to other environments, move to trash,
 * and the executions of a time range.
 */
export function Workflows() {
  const { env } = useCurrent()!;
  const [range, setRange] = useState("now-24h");
  const [only, setOnly] = useState<Workflow | null>(null);
  const [copying, setCopying] = useState<Workflow[] | null>(null);
  const [access, setAccessFor] = useState<Workflow[] | null>(null);
  const [admin, setAdmin] = useState(false);
  const [busy, run] = useBusy();
  const here = <T,>(work: (http: Http) => Promise<T>) => withPlatform(env, work, admin);

  const workflows = useAsync((signal) => here((http) => listWorkflows(http, signal)), [env, admin]);
  const executions = useAsync((signal) => here((http) => listExecutions(http, sinceOf(range), only?.id, signal)), [env, range, only?.id, admin]);
  const reload = () => {
    workflows.reload();
    executions.reload();
  };

  const runNow = (rows: Workflow[]) =>
    run(async () => {
      if (!(await confirm({ title: `Run ${plural(rows.length, "workflow")} now?`, body: <p>Each one starts once, as if run by hand, also when it is deactivated.</p>, preview: rows.map((w) => ({ name: w.title, change: "runs now" })), action: "Run" }))) return;
      const outcomes = await here((http) => attempt(rows, (w) => w.title, (w) => runWorkflow(http, w.id), (r) => `started execution ${(r as Execution).id}`));
      showResults("Workflows started", outcomes);
      reload();
    });

  const deploy = (rows: Workflow[], on: boolean, done: () => void) =>
    run(async () => {
      const verb = on ? "Activate" : "Deactivate";
      if (!(await confirm({ title: `${verb} ${plural(rows.length, "workflow")}?`, body: <p>{on ? "Their triggers (schedule, event) start firing." : "Their triggers stop firing. Running them by hand still works."}{!admin && ` ${ACTOR_NOTE}`}</p>, preview: rows.map((w) => ({ name: w.title, change: on ? "activated" : "deactivated" })), action: verb }))) return;
      showResults(`Workflows ${on ? "activated" : "deactivated"}`, await here((http) => attempt(rows, (w) => w.title, (w) => setDeployed(http, w.id, on), () => (on ? "activated" : "deactivated"))));
      done();
      reload();
    });

  const exportRows = (rows: Workflow[]) =>
    run(async () => {
      const list = await here((http) => Promise.all(rows.map((w) => exportWorkflow(http, w.id))));
      download(rows.length === 1 ? `workflow-${rows[0]!.title.replace(/[^a-z0-9.-]+/gi, "_")}.json` : `workflows-${env.name.replace(/[^a-z0-9.-]+/gi, "_")}.json`, JSON.stringify(list, null, 2));
    });

  const importFile = () =>
    run(async () => {
      const text = await readFile();
      if (text === null) return;
      const incoming = parseWorkflowFile(text);
      const titles = new Set((workflows.data?.items ?? []).map((w) => w.title.trim().toLowerCase()));
      if (!(await confirm({
        title: `Import ${plural(incoming.length, "workflow")}?`,
        body: <p>They arrive deactivated and owned by the token's user; activate them once you have checked them.</p>,
        preview: incoming.map((w) => ({ name: w.title, change: titles.has(w.title.trim().toLowerCase()) ? "new, a workflow with this title already exists" : "new, deactivated" })),
        action: "Import",
      }))) return;
      showResults("Workflows imported", await here((http) => attempt(incoming, (w) => w.title, (w) => createWorkflow(http, portable(w)), (r) => `created ${(r as Workflow).id}`)));
      reload();
    });

  const trash = (rows: Workflow[], done: () => void) =>
    run(async () => {
      if (!(await confirm({ title: `Move ${plural(rows.length, "workflow")} to the trash?`, body: <p>They stop running. Dynatrace keeps them in the trash of the Workflows app, where they can be restored.</p>, preview: rows.map((w) => ({ name: w.title, change: "moved to trash" })), action: "Move to trash", danger: true }))) return;
      showResults("Workflows moved to trash", await here((http) => attempt(rows, (w) => w.title, (w) => trashWorkflow(http, w.id), () => "moved to trash")));
      if (only && rows.some((w) => w.id === only.id)) setOnly(null);
      done();
      reload();
    });

  const cancel = (rows: Execution[], done: () => void) =>
    run(async () => {
      if (!(await confirm({ title: `Cancel ${plural(rows.length, "execution")}?`, preview: rows.map((x) => ({ name: x.title, change: `cancelled (started ${time(startedMs(x))})` })), action: "Cancel executions", danger: true }))) return;
      showResults("Executions cancelled", await here((http) => attempt(rows, (x) => x.title, (x) => cancelExecution(http, x.id), () => "cancelled")));
      done();
      reload();
    });

  const columns: Column<Workflow>[] = [
    { key: "title", label: "Title", value: (w) => w.title, wrap: true },
    { key: "active", label: "Status", value: (w) => (w.isDeployed ? "active" : "inactive"), render: (w) => (w.isDeployed ? <Badge kind="ok">active</Badge> : <Badge>inactive</Badge>) },
    { key: "trigger", label: "Trigger", value: (w) => w.triggerType },
    { key: "last", label: "Last run", value: (w) => (w.lastExecution ? startedMs(w.lastExecution) : null), render: (w) => w.lastExecution && <><Badge kind={STATE_KIND[w.lastExecution.state]}>{w.lastExecution.state.toLowerCase()}</Badge> <Ago ms={startedMs(w.lastExecution)} /></> },
    { key: "owner", label: "Owner", value: (w) => w.owner ?? "", render: (w) => w.owner && <>{w.owner}{w.ownerType === "GROUP" && <> <Badge>group</Badge></>}</> },
    { key: "visibility", label: "Visibility", value: (w) => (w.isPrivate === undefined ? "" : w.isPrivate ? "private" : "public") },
    { key: "modified", label: "Modified", value: (w) => (w.modificationInfo ? Date.parse(w.modificationInfo.lastModifiedTime) : null), render: (w) => w.modificationInfo && time(Date.parse(w.modificationInfo.lastModifiedTime)) },
  ];

  const executionColumns: Column<Execution>[] = [
    { key: "title", label: "Workflow", value: (x) => x.title, wrap: true },
    { key: "state", label: "State", value: (x) => x.state, render: (x) => <Badge kind={STATE_KIND[x.state]}>{x.state.toLowerCase()}</Badge> },
    { key: "started", label: "Started", value: (x) => startedMs(x), render: (x) => time(startedMs(x)) },
    { key: "duration", label: "Duration (s)", value: (x) => durationSeconds(x), align: "right" },
    { key: "trigger", label: "Trigger", value: (x) => x.triggerType },
    { key: "info", label: "Details", value: (x) => x.stateInfo ?? "", wrap: true },
  ];

  return (
    <>
      <PageHead title="Workflows" reload={reload} loading={workflows.loading || executions.loading}>
        <label class="row"><input type="checkbox" checked={admin} onChange={(e) => setAdmin(e.currentTarget.checked)} /> Workflow admin mode</label>
        <button type="button" disabled={busy} onClick={importFile}>Import JSON…</button>
      </PageHead>
      <p class="intro">
        Workflows of the AutomationEngine. They live on the Platform API, so this page needs the local proxy (<code>npm run proxy</code>) and a
        platform token with <code>automation:workflows:read</code>, <code>:write</code> and <code>:run</code>. Copies and imports arrive deactivated.
        Workflow admin mode shows everyone's workflows and needs <code>automation:workflows:admin</code> as well.
      </p>
      <Async state={workflows} what="Loading workflows">
        {({ items, truncated }) => (
          <>
            {truncated && <div class="notice warn">Only the first {items.length} workflows are shown.</div>}
            <Table
              name={`workflows-${env.name}`}
              rows={items}
              columns={columns}
              rowKey={(w) => w.id}
              selectable
              onRowClick={setOnly}
              empty="No workflows in this environment, or the token may not see them."
              bulk={(selected, clear) => (
                <>
                  <button type="button" class="primary" disabled={busy} onClick={() => runNow(selected)}>Run now</button>
                  <button type="button" disabled={busy} onClick={() => deploy(selected, true, clear)}>Activate</button>
                  <button type="button" disabled={busy} onClick={() => deploy(selected, false, clear)}>Deactivate</button>
                  <button type="button" disabled={busy} onClick={() => exportRows(selected)}>Export</button>
                  <button type="button" onClick={() => setAccessFor(selected)}>Owner and visibility…</button>
                  <button type="button" onClick={() => setCopying(selected)}>Copy to environments…</button>
                  <button type="button" class="danger-outline" disabled={busy} onClick={() => trash(selected, clear)}>Move to trash</button>
                </>
              )}
            />
          </>
        )}
      </Async>
      <div class="row" style={{ margin: "1.4rem 0 0.6rem" }}>
        <h2 style={{ margin: 0 }}>Executions{only && <> of “{only.title}”</>}</h2>
        <RangeSelect value={range} onChange={setRange} />
        {only && <button type="button" onClick={() => setOnly(null)}>Show all workflows</button>}
      </div>
      <Async state={executions} what="Loading executions">
        {(rows) => (
          <Table
            name={`workflow-executions-${env.name}`}
            rows={rows}
            columns={executionColumns}
            rowKey={(x) => x.id}
            selectable
            empty="No executions in this time range."
            bulk={(selected, clear) => {
              const running = selected.filter((x) => x.state === "RUNNING" || x.state === "PAUSED");
              return (
                <>
                  <button type="button" class="danger-outline" disabled={busy || !running.length} onClick={() => cancel(running, clear)}>
                    Cancel {running.length ? plural(running.length, "running execution") : "(none running)"}
                  </button>
                </>
              );
            }}
          />
        )}
      </Async>
      {access && <AccessDialog workflows={access} all={workflows.data?.items ?? access} admin={admin} onClose={() => setAccessFor(null)} onDone={reload} />}
      {copying && <CopyDialog workflows={copying} admin={admin} onClose={() => { setCopying(null); reload(); }} />}
    </>
  );
}

/** Hands the chosen workflows to another user or group, makes them public or private, or both. */
function AccessDialog(props: { workflows: Workflow[]; all: Workflow[]; admin: boolean; onClose: () => void; onDone: () => void }) {
  const { env } = useCurrent()!;
  const [ownerType, setOwnerType] = useState<"" | "USER" | "GROUP">("");
  const [owner, setOwner] = useState("");
  const [visibility, setVisibility] = useState<"" | "public" | "private">("");
  const [busy, run] = useBusy();
  const known = [...new Set(props.all.filter((w) => w.owner && w.ownerType === ownerType).map((w) => w.owner!))].sort();
  const plan = planAccess(props.workflows, {
    ...(ownerType && owner.trim() ? { owner: owner.trim(), ownerType } : {}),
    ...(visibility ? { isPrivate: visibility === "private" } : {}),
  });
  const go = () =>
    run(async () => {
      const warnings = [
        plan.some((p) => p.change.owner) && !props.admin && "You may lose sight of private workflows you hand over; Workflow admin mode still shows them.",
        plan.some((p) => p.change.isPrivate === false) && "Everyone with workflow permissions sees a public workflow.",
        !props.admin && ACTOR_NOTE,
      ].filter(Boolean);
      if (!(await confirm({
        title: `Change ${plural(plan.length, "workflow")}?`,
        body: <p>{warnings.join(" ")}</p>,
        preview: plan.map((p) => ({ name: p.workflow.title, change: p.note })),
        action: "Change",
      }))) return;
      const outcomes = await withPlatform(env, (http) => attempt(plan, (p) => p.workflow.title, (p) => setAccess(http, p.workflow.id, p.change), (_, p) => p.note), props.admin);
      props.onClose();
      showResults("Workflows changed", outcomes);
      props.onDone();
    });
  return (
    <Dialog title={`Owner and visibility of ${plural(props.workflows.length, "workflow")}`} onClose={props.onClose}>
      <label class="field"><span>Owner</span>
        <select value={ownerType} onChange={(e) => { setOwnerType(e.currentTarget.value as typeof ownerType); setOwner(""); }}>
          <option value="">Leave as it is</option>
          <option value="GROUP">A group</option>
          <option value="USER">A user</option>
        </select>
      </label>
      {ownerType && (
        <label class="field"><span>{ownerType === "GROUP" ? "Group" : "User"} ID, as Dynatrace shows it on a workflow that has this owner</span>
          <input list="workflow-owners" value={owner} onInput={(e) => setOwner(e.currentTarget.value)} />
          <datalist id="workflow-owners">{known.map((o) => <option key={o} value={o} />)}</datalist>
        </label>
      )}
      <label class="field"><span>Visibility</span>
        <select value={visibility} onChange={(e) => setVisibility(e.currentTarget.value as typeof visibility)}>
          <option value="">Leave as it is</option>
          <option value="public">Public</option>
          <option value="private">Private (only the owner or the owning group)</option>
        </select>
      </label>
      <div class="actions">
        <button type="button" onClick={props.onClose}>Cancel</button>
        <button type="button" class="primary" disabled={busy || !plan.length || (ownerType !== "" && !owner.trim())} onClick={go}>Review…</button>
      </div>
    </Dialog>
  );
}

interface CopyResult {
  env: Environment;
  created: number;
  skipped: number;
  failed: string[];
}

/** Exports the chosen workflows once and creates them, deactivated, in each chosen environment. */
function CopyDialog(props: { workflows: Workflow[]; admin: boolean; onClose: () => void }) {
  const { environments } = useAppState();
  const { env: source } = useCurrent()!;
  const targets = environments.filter((e) => e.id !== source.id);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [skipExisting, setSkipExisting] = useState(true);
  const [results, setResults] = useState<CopyResult[]>([]);
  const [error, setError] = useState("");
  const [busy, run] = useBusy();

  const copy = () =>
    run(async () => {
      const into = targets.filter((e) => chosen.has(e.id));
      if (!(await confirm({
        title: `Copy ${plural(props.workflows.length, "workflow")} to ${plural(into.length, "environment")}?`,
        body: <p>The copies arrive deactivated and owned by each target token's user. The originals stay.{skipExisting && " Workflows whose title already exists in a target are skipped."}</p>,
        preview: props.workflows.map((w) => ({ name: w.title, change: `→ ${into.map((e) => e.name).join(", ")}` })),
        action: "Copy",
      }))) return;
      setResults([]);
      setError("");
      let exported: WorkflowExport[];
      try {
        exported = await withPlatform(source, (http) => Promise.all(props.workflows.map((w) => exportWorkflow(http, w.id))), props.admin);
      } catch (e) {
        setError(`Export from ${source.name} failed: ${(e as Error).message}`);
        return;
      }
      for (const env of into) {
        const result: CopyResult = { env, created: 0, skipped: 0, failed: [] };
        try {
          await withPlatform(env, async (http) => {
            const existing = skipExisting ? (await listWorkflows(http)).items.map((w) => w.title) : [];
            const { create, skipped } = splitByTitle(exported, existing, skipExisting);
            result.skipped = skipped.length;
            for (const w of create) {
              try {
                await createWorkflow(http, portable(w));
                result.created++;
              } catch (e) {
                result.failed.push(`${w.title}: ${(e as Error).message}`);
              }
            }
          });
        } catch (e) {
          result.failed.push((e as Error).message);
        }
        setResults((r) => [...r, result]);
      }
    });

  return (
    <Dialog title={`Copy ${plural(props.workflows.length, "workflow")} from ${source.name}`} onClose={props.onClose}>
      {targets.length === 0 ? (
        <p>Add another environment first.</p>
      ) : (
        <>
          <p>Copy to:</p>
          {targets.map((env) => (
            <label key={env.id} class="row" style={{ padding: "0.2rem 0" }}>
              <input
                type="checkbox"
                checked={chosen.has(env.id)}
                onChange={() => {
                  const next = new Set(chosen);
                  if (next.has(env.id)) next.delete(env.id);
                  else next.add(env.id);
                  setChosen(next);
                }}
              />
              {env.name}
            </label>
          ))}
          <label class="row" style={{ marginTop: "0.6rem" }}>
            <input type="checkbox" checked={skipExisting} onChange={() => setSkipExisting(!skipExisting)} />
            Skip workflows whose title already exists in the target
          </label>
          <p class="muted">Each target needs a platform URL and token. Connections, credentials and entity IDs a task refers to belong to the source environment; check the copies before you activate them.</p>
        </>
      )}
      {error && <div class="notice bad">{error}</div>}
      {results.length > 0 && (
        <ul>
          {results.map((r) => (
            <li key={r.env.id}>
              <strong>{r.env.name}</strong>: {r.created} created, {r.skipped} skipped{r.failed.length ? `, ${r.failed.length} failed` : ""}
              {r.failed.length > 0 && (
                <ul class="muted">
                  {r.failed.map((f, i) => <li key={i}>{f}</li>)}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      <div class="actions">
        <button type="button" onClick={props.onClose}>Close</button>
        <button type="button" class="primary" disabled={busy || !chosen.size} onClick={copy}>
          {busy ? "Copying…" : `Copy to ${plural(chosen.size, "environment")}`}
        </button>
      </div>
    </Dialog>
  );
}
