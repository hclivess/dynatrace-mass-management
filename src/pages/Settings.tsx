import { useMemo, useState } from "preact/hooks";
import { cellValue, fieldKind, fieldPaths, getAll, getPath, parseField, replaceText, show, updatePath, type FieldKind } from "../api/fieldedit";
import { SCHEMA_PRESETS } from "../api/schemas";
import { parseBackup, planRestore, readSchemas, restoreObject, type RestoreItem, type SettingsBackup } from "../api/backup";
import { copyToScope, parseScopes, SCOPE_LABELS, scopeNoun, type ScopeCopyResult, type ScopeKind } from "../api/scopecopy";
import type { SettingsObject, SettingsWrite } from "../api/types";
import { clientFor, useAppState, useCurrent } from "../store/state";
import type { Environment } from "../store/vault";
import { attempt, settingsOutcomes, settingsResults } from "../api/outcomes";
import { confirm, Dialog, download, JsonView, notify, readFile, showResults, useBusy } from "../ui/feedback";
import { navigate, useAsync, useRoute } from "../ui/hooks";
import { Async, PageHead, time } from "../ui/Page";
import { Table, type Column } from "../ui/Table";

/**
 * Settings 2.0, the configuration API Dynatrace keeps. Browse any schema, export and import its
 * objects, delete them, and copy them to other environments — the mass part of DMM.
 */
export function Settings() {
  const { client, env } = useCurrent()!;
  const { params } = useRoute();
  const schemaId = params.get("schema") ?? SCHEMA_PRESETS[0]!.schemaId;
  const [viewing, setViewing] = useState<SettingsObject | null>(null);
  const [copying, setCopying] = useState<SettingsObject[] | null>(null);
  const [scoping, setScoping] = useState<SettingsObject[] | null>(null);
  const [editing, setEditing] = useState<SettingsObject[] | null>(null);
  const [restoring, setRestoring] = useState<SettingsBackup | null>(null);
  const [progress, setProgress] = useState("");
  const [busy, run] = useBusy();

  const backUp = () =>
    run(async () => {
      try {
        setProgress("Listing schemas…");
        const ids = (await client.schemas()).map((s) => s.schemaId);
        const read = await readSchemas(client, ids, (done, total) => setProgress(`Backing up ${done}/${total} schemas…`));
        const backup: SettingsBackup = { kind: "dmm-settings-backup", version: 1, created: new Date().toISOString(), environment: env.name, ...read };
        download(`settings-backup-${env.name.replace(/[^a-z0-9.-]+/gi, "_")}-${backup.created.slice(0, 10)}.json`, JSON.stringify(backup, null, 2));
        if (read.failed.length) showResults("Backup saved, but some schemas are missing or incomplete", read.failed.map((f) => ({ name: f.schemaId, ok: false, detail: f.message })));
        else notify(`Backed up ${read.objects.length} objects from ${ids.length} schemas.`);
      } finally {
        setProgress("");
      }
    });

  const openBackup = () =>
    run(async () => {
      const text = await readFile();
      if (text) setRestoring(parseBackup(text));
    });

  const schemas = useAsync((signal) => client.schemas(signal), [client]);
  const objects = useAsync((signal) => client.settings(schemaId, undefined, signal), [client, schemaId]);
  const paths = useMemo(() => fieldPaths((objects.data ?? []).map((o) => o.value)), [objects.data]);
  const shown = (params.get("columns") ?? "").split(",").filter(Boolean);
  const showColumns = (next: string[]) => navigate("/settings", { schema: schemaId, ...(next.length ? { columns: next.join(",") } : {}) });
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
      if ((parsed as { kind?: unknown } | null)?.kind === "dmm-settings-backup") throw new Error("This is a backup of all settings. Use Restore backup…");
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
    ...shown.map((path): Column<SettingsObject> => ({ key: `value:${path}`, label: path, truncate: true, value: (o) => cellValue(o.value, path) })),
    { key: "modified", label: "Modified", value: (o) => o.modificationInfo?.lastModifiedTime, render: (o) => time(o.modificationInfo?.lastModifiedTime) },
    { key: "by", label: "By", value: (o) => o.modificationInfo?.lastModifiedBy ?? "" },
  ];

  return (
    <>
      <PageHead title={preset?.label ?? "Settings"} reload={objects.reload} loading={objects.loading}>
        <button type="button" disabled={busy} onClick={backUp}>{progress || "Back up all settings"}</button>
        <button type="button" disabled={busy} onClick={openBackup}>Restore backup…</button>
        <button type="button" disabled={busy} onClick={importObjects}>Import JSON…</button>
      </PageHead>
      <div class="row" style={{ marginBottom: "0.8rem" }}>
        <SchemaPicker value={schemaId} schemas={schemas.data?.map((s) => ({ id: s.schemaId, name: s.displayName })) ?? []} onChange={(id) => navigate("/settings", { schema: id })} />
        {preset?.replaces && <span class="muted">Replaces the deprecated <code>{preset.replaces}</code></span>}
        {paths.some((p) => !shown.includes(p)) && (
          <select aria-label="Add a column" value="" onChange={(e) => showColumns([...shown, e.currentTarget.value])}>
            <option value="">Add a column…</option>
            {paths.filter((p) => !shown.includes(p)).map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        )}
        {shown.map((p) => <button key={p} type="button" class="small" aria-label={`Remove column ${p}`} onClick={() => showColumns(shown.filter((s) => s !== p))}>{p} ×</button>)}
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
                <button type="button" class="primary" onClick={() => setCopying(selected)}>Copy to environments…</button>
                <button type="button" onClick={() => setEditing(selected)}>Edit field…</button>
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
      {editing && <EditFieldDialog objects={editing} onClose={() => setEditing(null)} onDone={objects.reload} />}
      {restoring && <RestoreDialog backup={restoring} onClose={() => { setRestoring(null); objects.reload(); }} />}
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

type CopyResult = ScopeCopyResult & { env: Environment };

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
        body: <p>Dynatrace validates them first. The originals stay.{skipExisting ? " Objects that already exist in a target are skipped: the same name, or a schema that allows only one object." : " Where a schema allows only one object, the copy overwrites the target's own."}</p>,
        preview: portable.map((o) => ({ name: stripHtml(o.summary) || o.objectId, change: `→ ${into}` })),
        action: "Copy",
      }))) return;
      setResults([]);
      for (const env of targets.filter((e) => chosen.has(e.id))) {
        const result = { env, ...(await copyToScope(clientFor(env), portable, "environment", skipExisting, false)) };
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

/** Compares a backup with the environment and writes back the chosen differences. Deletes nothing. */
function RestoreDialog({ backup, onClose }: { backup: SettingsBackup; onClose: () => void }) {
  const { client, env } = useCurrent()!;
  const [progress, setProgress] = useState("");
  const [busy, run] = useBusy();
  const state = useAsync(async (signal) => {
    const now = await readSchemas(client, [...new Set(backup.objects.map((o) => o.schemaId))], (done, total) => setProgress(`${done}/${total} schemas`), signal);
    // An object in a schema that cannot be read is unknown, not missing.
    const unread = new Set(now.failed.map((f) => f.schemaId));
    return { ...planRestore(backup.objects.filter((o) => !unread.has(o.schemaId)), now.objects), failed: now.failed };
  }, [backup]);
  const nameOf = (i: RestoreItem) => stripHtml(i.saved.summary) || objectName(i.saved.value, i.saved.schemaId);
  const restore = (selected: RestoreItem[], clear: () => void) =>
    run(async () => {
      const targets = selected.filter((i) => !i.masked);
      if (!(await confirm({
        title: `Restore ${targets.length} object(s) in ${env.name}?`,
        body: <p>Changed objects get their saved value back; missing ones are created again with a new ID, so settings that refer to the old ID need a look.</p>,
        preview: targets.map((i) => ({ name: nameOf(i), change: i.current ? "back to the saved value" : `created in ${i.saved.scope}` })),
        action: "Restore",
        danger: true,
      }))) return;
      showResults("Objects restored", await attempt(targets, nameOf, (i) => restoreObject(client, i)));
      clear();
      state.reload();
    });
  return (
    <Dialog wide title="Restore from backup" onClose={onClose}>
      <p>
        Backup of <strong>{backup.environment || "an unnamed environment"}</strong>{backup.created && ` from ${new Date(backup.created).toLocaleString()}`}, compared with <strong>{env.name}</strong>. Objects created since the backup are left alone.
      </p>
      {backup.environment !== env.name && <div class="notice warn">This backup comes from another environment. IDs of hosts, zones and profiles differ there, so objects that refer to them may fail or point nowhere.</div>}
      {backup.failed.length > 0 && <div class="notice warn">The backup itself lacks or has only part of: {backup.failed.map((f) => f.schemaId).join(", ")}</div>}
      <Async state={state} what={`Comparing ${progress}`}>
        {({ items, unchanged, failed }) => (
          <>
            {failed.length > 0 && <div class="notice warn">Not compared, because {env.name} did not return them completely: {failed.map((f) => `${f.schemaId} (${f.message})`).join("; ")}</div>}
            <p role="status">{unchanged} unchanged, {items.filter((i) => i.current).length} changed, {items.filter((i) => !i.current).length} missing.</p>
            <Table name="restore" rows={items} rowKey={(i) => i.saved.objectId ?? JSON.stringify(i.saved)} selectable empty="Nothing differs from the backup."
              columns={[
                { key: "name", label: "Object", truncate: true, value: nameOf },
                { key: "schema", label: "Schema", value: (i) => i.saved.schemaId },
                { key: "scope", label: "Scope", value: (i) => i.saved.scope },
                { key: "state", label: "Now", value: (i) => (i.current ? "changed" : "missing") },
                { key: "note", label: "Note", wrap: true, value: (i) => (i.masked ? "holds a hidden secret; restore by hand" : "") },
              ]}
              bulk={(selected, clear) => <button type="button" class="primary" disabled={busy || selected.every((i) => i.masked)} onClick={() => restore(selected, clear)}>Restore…</button>} />
          </>
        )}
      </Async>
    </Dialog>
  );
}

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
      const where = kind === "environment" ? `the whole environment ${env.name}` : `${scopes.length} ${scopeNoun(kind)}(s) in ${env.name}`;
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

/**
 * Sets one field, or replaces text in it, across every selected object of a schema: the same
 * change on 40 alerting profiles without opening each. Shows old → new per object before writing.
 */
function EditFieldDialog(props: { objects: SettingsObject[]; onClose: () => void; onDone: () => void }) {
  const { client } = useCurrent()!;
  const paths = useMemo(() => fieldPaths(props.objects.map((o) => o.value)), [props.objects]);
  const [path, setPathName] = useState(paths[0] ?? "");
  const [chosenMode, setMode] = useState<"set" | "replace">("set");
  const [text, setText] = useState("");
  const [find, setFind] = useState("");
  const [busy, run] = useBusy();

  const current = props.objects.map((o) => getPath(o.value, path));
  const kind: FieldKind = fieldKind(props.objects.flatMap((o) => getAll(o.value, path)));
  // Only text can be searched; any other kind of field is set, whatever was chosen before.
  const mode = kind === "string" ? chosenMode : "set";
  const holding = props.objects.filter((o) => getAll(o.value, path).some((v) => v !== undefined)).length;

  let error = "";
  let next: unknown;
  if (mode === "set") {
    try {
      next = parseField(text, kind);
    } catch (e) {
      error = (e as Error).message;
    }
  }
  const plan = props.objects.map((o, i) => {
    const before = current[i];
    const entered = mode === "set" ? text !== "" : find !== "";
    const value = entered && !error ? updatePath(o.value, path, (v) => (mode === "set" ? next : replaceText(v, find, text))) : o.value;
    const after = getPath(value, path);
    return { object: o, value, before, after, changes: JSON.stringify(before) !== JSON.stringify(after) };
  });
  const changing = plan.filter((p) => p.changes);
  const name = (o: SettingsObject) => stripHtml(o.summary) || o.objectId;

  const apply = () =>
    run(async () => {
      if (!(await confirm({
        title: `Change ${path} on ${changing.length} object(s)?`,
        body: <p>Each object is saved on its own; Dynatrace validates it and the results list any it rejects. Export them first if you may want the old values back.</p>,
        preview: changing.map((p) => ({ name: name(p.object), change: `${show(p.before)} → ${show(p.after)}` })),
        action: "Save changes",
      }))) return;
      showResults(
        `${path} changed`,
        await attempt(changing, (p) => name(p.object), (p) => client.updateSetting(p.object.objectId, p.value, p.object.schemaVersion), (_, p) => `${show(p.before)} → ${show(p.after)}`),
      );
      props.onDone();
      props.onClose();
    });

  return (
    <Dialog wide title={`Edit a field on ${props.objects.length} object(s)`} onClose={props.onClose}>
      {paths.length === 0 ? (
        <p>These objects have no fields that can be edited here.</p>
      ) : (
        <>
          <label class="field">
            <span>Field</span>
            <select value={path} onChange={(e) => { setPathName(e.currentTarget.value); setText(""); setFind(""); }}>
              {paths.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            <small>Set in {holding} of {props.objects.length} selected · {kind === "json" ? "list or mixed values, written as JSON" : kind}{path.includes("[]") ? " · changes every entry of the list" : ""}</small>
          </label>
          {kind === "string" && (
            <div class="row" style={{ gap: "1rem", margin: "0.4rem 0" }}>
              <label class="row"><input type="radio" name="mode" checked={mode === "set"} onChange={() => setMode("set")} /> Set to a value</label>
              <label class="row"><input type="radio" name="mode" checked={mode === "replace"} onChange={() => setMode("replace")} /> Replace text</label>
            </div>
          )}
          {mode === "replace" && kind === "string" ? (
            <div class="row" style={{ gap: "0.6rem" }}>
              <label class="field" style={{ flex: 1 }}><span>Find</span><input aria-label="Find" value={find} onInput={(e) => setFind(e.currentTarget.value)} /></label>
              <label class="field" style={{ flex: 1 }}><span>Replace with</span><input aria-label="Replace with" value={text} onInput={(e) => setText(e.currentTarget.value)} /></label>
            </div>
          ) : kind === "boolean" ? (
            <label class="field"><span>New value</span>
              <select aria-label="New value" value={text} onChange={(e) => setText(e.currentTarget.value)}>
                <option value="">Choose…</option>
                <option value="true">true</option>
                <option value="false">false</option>
              </select>
            </label>
          ) : kind === "json" ? (
            <label class="field"><span>New value (JSON)</span><textarea aria-label="New value" rows={3} style={{ fontFamily: "var(--mono)" }} value={text} onInput={(e) => setText(e.currentTarget.value)} placeholder='["value"]' /></label>
          ) : (
            <label class="field"><span>New value</span>{kind === "number" ? <input aria-label="New value" type="number" value={text} onInput={(e) => setText(e.currentTarget.value)} /> : <input aria-label="New value" value={text} onInput={(e) => setText(e.currentTarget.value)} />}</label>
          )}
          {error && text !== "" && <div class="notice warn">{error}</div>}
          <table class="compact" style={{ marginTop: "0.6rem" }}>
            <thead><tr><th>Object</th><th>Now</th><th>After</th></tr></thead>
            <tbody>
              {plan.map((p) => (
                <tr key={p.object.objectId}>
                  <td>{name(p.object)}</td>
                  <td><code>{show(p.before)}</code></td>
                  <td>{p.changes ? <code>{show(p.after)}</code> : <span class="muted">no change</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <div class="actions">
        <button type="button" onClick={props.onClose}>Cancel</button>
        <button type="button" class="primary" disabled={busy || !changing.length} onClick={apply}>
          {busy ? "Saving…" : `Change ${changing.length} object(s)`}
        </button>
      </div>
    </Dialog>
  );
}
