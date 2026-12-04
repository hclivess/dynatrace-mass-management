import { useMemo, useState } from "preact/hooks";
import { SCHEMA_PRESETS } from "../api/schemas";
import { copyToScope, parseScopes, type ScopeCopyResult, type ScopeKind } from "../api/scopecopy";
import type { SettingsObject, SettingsWrite } from "../api/types";
import { clientFor, useAppState, useCurrent } from "../store/state";
import type { Environment } from "../store/vault";
import { attempt, settingsOutcomes, settingsResults } from "../api/outcomes";
import { confirm, Dialog, download, JsonView, readFile, showResults, useBusy } from "../ui/feedback";
import { navigate, useAsync, useRoute } from "../ui/hooks";
import { Async, PageHead, time } from "../ui/Page";
import { Table, type Column } from "../ui/Table";

/**
 * Settings 2.0, the configuration API Dynatrace keeps. Browse any schema, export and import its
 * objects, delete them, and copy them to other environments — the mass part of DMM.
 */
export function Settings() {
  const { client } = useCurrent()!;
  const { params } = useRoute();
  const schemaId = params.get("schema") ?? SCHEMA_PRESETS[0]!.schemaId;
  const [viewing, setViewing] = useState<SettingsObject | null>(null);
  const [copying, setCopying] = useState<SettingsObject[] | null>(null);
  const [scoping, setScoping] = useState<SettingsObject[] | null>(null);
  const [busy, run] = useBusy();

  const schemas = useAsync((signal) => client.schemas(signal), [client]);
  const objects = useAsync((signal) => client.settings(schemaId, undefined, signal), [client, schemaId]);
  const preset = SCHEMA_PRESETS.find((p) => p.schemaId === schemaId);

  const exportObjects = (rows: SettingsObject[]) =>
    download(
      `${schemaId.replace(/[^a-z0-9.-]/gi, "_")}.json`,
      JSON.stringify(rows.map(({ schemaId: s, schemaVersion, scope, value }) => ({ schemaId: s, schemaVersion, scope, value })), null, 2),
    );

  const importObjects = () =>
    run(async () => {
      const text = await readFile();
      if (!text) return;
      const parsed: unknown = JSON.parse(text);
      const list = (Array.isArray(parsed) ? parsed : [parsed]) as Partial<SettingsWrite>[];
      const writes = list.map((o, i) => {
        if (!o || typeof o !== "object" || o.value === undefined) throw new Error(`Entry ${i + 1} has no "value".`);
        return { schemaId: o.schemaId ?? schemaId, scope: o.scope ?? "environment", value: o.value, ...(o.schemaVersion ? { schemaVersion: o.schemaVersion } : {}) };
      });
      if (!(await confirm({ title: `Create ${writes.length} object(s)?`, body: <p>They are validated by Dynatrace first; nothing is written if validation fails.</p>, preview: writes.map((w) => ({ name: objectName(w.value, w.schemaId), change: `new in ${w.scope}` })), action: "Create" }))) return;
      const names = writes.map((w) => objectName(w.value, w.schemaId));
      const check = await settingsResults(() => client.writeSettings(writes, true));
      // Nothing is written unless every object is valid; the dialog shows why each invalid one failed.
      if (check.some((r) => r.code >= 300)) return showResults("Validation failed, nothing created", settingsOutcomes(names, check, "valid"));
      showResults("Objects created", settingsOutcomes(names, await settingsResults(() => client.writeSettings(writes)), "created"));
      objects.reload();
    });

  const remove = (rows: SettingsObject[], done: () => void) =>
    run(async () => {
      if (!(await confirm({ title: `Delete ${rows.length} object(s)?`, body: <p>Export them first if you may want them back. This cannot be undone.</p>, preview: rows.map((r) => ({ name: stripHtml(r.summary) || r.objectId, change: `deleted from ${r.scope}` })), action: "Delete", danger: true }))) return;
      showResults("Objects deleted", await attempt(rows, (r) => stripHtml(r.summary) || r.objectId, (r) => client.deleteSetting(r.objectId)));
      done();
      objects.reload();
    });

  const columns: Column<SettingsObject>[] = [
    { key: "summary", label: "Summary", value: (o) => o.summary || o.objectId, render: (o) => <span>{stripHtml(o.summary) || <code>{o.objectId.slice(0, 24)}…</code>}</span> },
    { key: "scope", label: "Scope", value: (o) => o.scope },
    { key: "modified", label: "Modified", value: (o) => o.modificationInfo?.lastModifiedTime, render: (o) => time(o.modificationInfo?.lastModifiedTime) },
    { key: "by", label: "By", value: (o) => o.modificationInfo?.lastModifiedBy ?? "" },
  ];

  return (
    <>
      <PageHead title={preset?.label ?? "Settings"} reload={objects.reload} loading={objects.loading}>
        <button type="button" disabled={busy} onClick={importObjects}>Import JSON…</button>
      </PageHead>
      <div class="row" style={{ marginBottom: "0.8rem" }}>
        <SchemaPicker value={schemaId} schemas={schemas.data?.map((s) => ({ id: s.schemaId, name: s.displayName })) ?? []} onChange={(id) => navigate("/settings", { schema: id })} />
        {preset?.replaces && <span class="muted">Replaces the deprecated <code>{preset.replaces}</code></span>}
      </div>
      <Async state={objects} what="Loading settings">
        {(rows) => (
          <Table
            name={schemaId}
            rows={rows}
            columns={columns}
            rowKey={(o) => o.objectId}
            selectable
            onRowClick={setViewing}
            empty="No objects for this schema."
            bulk={(selected, clear) => (
              <>
                <strong>{selected.length} selected</strong>
                <button type="button" class="primary" onClick={() => setCopying(selected)}>Copy to environments…</button>
                <button type="button" onClick={() => setScoping(selected)}>Copy to scope…</button>
                <button type="button" onClick={() => exportObjects(selected)}>Export</button>
                <button type="button" class="danger-outline" disabled={busy} onClick={() => remove(selected, clear)}>Delete</button>
              </>
            )}
          />
        )}
      </Async>
      {viewing && (
        <Dialog wide title={stripHtml(viewing.summary) || viewing.objectId} onClose={() => setViewing(null)}>
          <p class="muted">
            <code>{viewing.objectId}</code> · scope <code>{viewing.scope}</code> · schema version {viewing.schemaVersion}
          </p>
          <JsonView value={viewing.value} />
        </Dialog>
      )}
      {scoping && <ScopeDialog objects={scoping} onClose={() => { setScoping(null); objects.reload(); }} />}
      {copying && <CopyDialog objects={copying} onClose={() => setCopying(null)} />}
    </>
  );
}

function SchemaPicker(props: { value: string; schemas: { id: string; name: string }[]; onChange: (id: string) => void }) {
  const others = useMemo(() => props.schemas.filter((s) => !SCHEMA_PRESETS.some((p) => p.schemaId === s.id)).sort((a, b) => a.id.localeCompare(b.id)), [props.schemas]);
  return (
    <select aria-label="Schema" value={props.value} onChange={(e) => props.onChange(e.currentTarget.value)} style={{ maxWidth: "100%" }}>
      <optgroup label="Common">
        {SCHEMA_PRESETS.map((p) => (
          <option key={p.schemaId} value={p.schemaId}>
            {p.label} ({p.schemaId})
          </option>
        ))}
      </optgroup>
      {others.length > 0 && (
        <optgroup label={`All schemas (${others.length})`}>
          {others.map((s) => (
            <option key={s.id} value={s.id}>
              {s.id} · {s.name}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}

interface CopyResult {
  env: Environment;
  created: number;
  skipped: number;
  failed: string[];
}

/**
 * Copies environment-scoped objects to other environments. Validates against each target first
 * (validateOnly), skips objects whose summary already exists there, and reports per environment.
 */
function CopyDialog(props: { objects: SettingsObject[]; onClose: () => void }) {
  const { environments } = useAppState();
  const { env: source } = useCurrent()!;
  const targets = environments.filter((e) => e.id !== source.id);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [skipExisting, setSkipExisting] = useState(true);
  const [results, setResults] = useState<CopyResult[]>([]);
  const [busy, run] = useBusy();

  const portable = props.objects.filter((o) => o.scope === "environment");
  const entityScoped = props.objects.length - portable.length;

  const copy = () =>
    run(async () => {
      const into = targets.filter((e) => chosen.has(e.id)).map((e) => e.name).join(", ");
      if (!(await confirm({
        title: `Copy ${portable.length} object(s) to ${chosen.size} environment(s)?`,
        body: <p>Dynatrace validates them first. The originals stay.{skipExisting && " Objects whose name already exists in a target are skipped."}</p>,
        preview: portable.map((o) => ({ name: stripHtml(o.summary) || o.objectId, change: `→ ${into}` })),
        action: "Copy",
      }))) return;
      setResults([]);
      for (const env of targets.filter((e) => chosen.has(e.id))) {
        const result: CopyResult = { env, created: 0, skipped: 0, failed: [] };
        try {
          const client = clientFor(env);
          const schemaIds = [...new Set(portable.map((o) => o.schemaId))].join(",");
          const existing = skipExisting ? new Set((await client.settings(schemaIds)).map((o) => `${o.schemaId}\n${o.summary}`)) : new Set<string>();
          const sources = portable.filter((o) => {
            const dup = existing.has(`${o.schemaId}\n${o.summary}`);
            if (dup) result.skipped++;
            return !dup;
          });
          const writes = sources.map((o): SettingsWrite => ({ schemaId: o.schemaId, scope: "environment", value: o.value }));
          if (writes.length) {
            // Validate first; write only the objects the target accepts, and say why the rest failed.
            const check = await client.writeSettings(writes, true);
            const valid = writes.filter((_, i) => (check[i]?.code ?? 500) < 300);
            check.forEach((r, i) => {
              if (r.code >= 300) result.failed.push(`${stripHtml(sources[i]?.summary) || "object"}: ${r.error?.message ?? r.code}`);
            });
            if (valid.length) {
              const written = await client.writeSettings(valid);
              result.created = written.filter((r) => r.code < 300).length;
            }
          }
        } catch (error) {
          result.failed.push((error as Error).message);
        }
        setResults((r) => [...r, result]);
      }
    });

  return (
    <Dialog title={`Copy ${portable.length} object(s) from ${source.name}`} onClose={props.onClose}>
      {entityScoped > 0 && <div class="notice warn">{entityScoped} selected object(s) belong to a single host or entity and are left out: entity IDs differ between environments.</div>}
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
            Skip objects whose name already exists in the target
          </label>
          <p class="muted">References to management zones, entities or alerting profiles by ID point to the source environment; Dynatrace rejects them in the target and they are reported below.</p>
        </>
      )}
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
        <button type="button" class="primary" disabled={busy || !chosen.size || !portable.length} onClick={copy}>
          {busy ? "Copying…" : `Copy to ${chosen.size} environment(s)`}
        </button>
      </div>
    </Dialog>
  );
}

const SCOPE_LABELS: Record<ScopeKind, string> = { environment: "Whole environment", HOST_GROUP: "Host groups", HOST: "Hosts" };

/** Copies objects to another scope of the same environment; the originals stay. */
function ScopeDialog(props: { objects: SettingsObject[]; onClose: () => void }) {
  const { client, env } = useCurrent()!;
  const [kind, setKind] = useState<ScopeKind>("HOST_GROUP");
  const [ids, setIds] = useState("");
  const [skipExisting, setSkipExisting] = useState(true);
  const [results, setResults] = useState<ScopeCopyResult[]>([]);
  const [busy, run] = useBusy();

  const copy = () =>
    run(async () => {
      const scopes = parseScopes(kind, ids);
      if (!scopes.length) throw new Error("Enter at least one ID.");
      const where = kind === "environment" ? `the whole environment ${env.name}` : `${scopes.length} ${kind === "HOST" ? "host" : "host group"}(s) in ${env.name}`;
      if (!(await confirm({ title: `Copy ${props.objects.length} object(s) to ${where}?`, body: <p>Dynatrace validates them first. The originals stay.{skipExisting && " Objects that already exist there are skipped."}</p>, preview: props.objects.map((o) => ({ name: stripHtml(o.summary) || o.objectId, change: `→ ${scopes.join(", ")}` })), action: "Copy" }))) return;
      setResults([]);
      for (const scope of scopes) {
        const result = await copyToScope(client, props.objects, scope, skipExisting);
        setResults((r) => [...r, result]);
      }
    });

  return (
    <Dialog title={`Copy ${props.objects.length} object(s) to another scope`} onClose={props.onClose}>
      <p class="muted">Within {env.name}. Dynatrace refuses a scope the settings do not support.</p>
      <label>
        Scope
        <select value={kind} onChange={(e) => setKind(e.currentTarget.value as ScopeKind)}>
          {(Object.keys(SCOPE_LABELS) as ScopeKind[]).map((k) => <option key={k} value={k}>{SCOPE_LABELS[k]}</option>)}
        </select>
      </label>
      {kind !== "environment" && (
        <label>
          IDs, one per line
          <textarea rows={4} value={ids} placeholder={`${kind}-0123456789ABCDEF`} onInput={(e) => setIds(e.currentTarget.value)} />
        </label>
      )}
      <label class="row" style={{ marginTop: "0.6rem" }}>
        <input type="checkbox" checked={skipExisting} onChange={() => setSkipExisting(!skipExisting)} />
        Skip objects whose name already exists in the target
      </label>
      {results.length > 0 && (
        <ul>
          {results.map((r) => (
            <li key={r.scope}>
              <strong>{r.scope}</strong>: {r.created} created, {r.skipped} skipped{r.failed.length ? `, ${r.failed.length} failed` : ""}
              {r.failed.length > 0 && <ul class="muted">{r.failed.map((f, i) => <li key={i}>{f}</li>)}</ul>}
            </li>
          ))}
        </ul>
      )}
      <div class="actions">
        <button type="button" onClick={props.onClose}>Close</button>
        <button type="button" class="primary" disabled={busy || (kind !== "environment" && !ids.trim())} onClick={copy}>{busy ? "Copying…" : "Copy"}</button>
      </div>
    </Dialog>
  );
}

function stripHtml(text?: string): string {
  return (text ?? "").replace(/<[^>]*>/g, "").trim();
}

/** A readable name for a settings value about to be written. */
function objectName(value: unknown, schemaId: string): string {
  const v = (value ?? {}) as { name?: unknown; generalProperties?: { name?: unknown } };
  return String(v.name ?? v.generalProperties?.name ?? `${schemaId} object`);
}
