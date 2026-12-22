import { useState } from "preact/hooks";
import type { Dynatrace } from "../api/dynatrace";
import { limiter } from "../api/limiter";
import {
  compareVersions, configEnabled, configFeatureSets, configName, configVersion, groupOf, moveConfig, newestVersion, secretFields, withSecrets, withVersion,
  type ExtensionConfig, type SecretField,
} from "../api/extensions";
import { attempt } from "../api/outcomes";
import { clientFor, selectEnvironment, useAppState, useCurrent } from "../store/state";
import type { Environment } from "../store/vault";
import { confirm, Dialog, JsonView, showResults, useBusy } from "../ui/feedback";
import { navigate, useAsync, useRoute } from "../ui/hooks";
import { Async, Badge, PageHead } from "../ui/Page";
import { Table, type Column } from "../ui/Table";

/** Calls in flight at once per environment. */
const PARALLEL = 5;

const names = (list: { extensionName: string }[]): string[] => [...new Set(list.map((e) => e.extensionName))].sort();

// ---------------------------------------------------------------------------
// Versions across environments
// ---------------------------------------------------------------------------

interface VersionCell {
  /** Null when the extension is installed but not enabled. */
  active: string | null;
  newest: string | null;
  /** Null when the token cannot read monitoring configurations. */
  configs: string[] | null;
  why?: string;
}

type Cell = VersionCell | { error: string };
type EnvVersions = { cells: Record<string, Cell> } | { error: string };

async function loadVersions(client: Dynatrace, signal: AbortSignal): Promise<EnvVersions> {
  const limit = limiter(PARALLEL);
  const cells: Record<string, Cell> = {};
  await Promise.all(names(await client.extensions(signal)).map(async (name) => {
    try {
      let why: string | undefined;
      const [versions, active, configs] = await Promise.all([
        limit(() => client.extensionVersions(name, signal)),
        limit(() => client.extensionEnvironmentConfig(name, signal)),
        limit(() => client.extensionConfigs(name, signal)).catch((e: Error) => { why = e.message; return null; }),
      ]);
      cells[name] = { active: active?.version ?? null, newest: newestVersion(versions.map((v) => v.version)), configs: configs && configs.map(configVersion), why };
    } catch (error) {
      cells[name] = { error: (error as Error).message };
    }
  }));
  return { cells };
}

interface VersionRow {
  name: string;
  newest: string | null;
}

/** Which version of every extension each environment runs, and the configurations left on an older one. */
export function ExtensionVersions() {
  const { environments } = useAppState();
  const [loaded, setLoaded] = useState<Record<string, EnvVersions>>({});
  const state = useAsync(async (signal) => {
    setLoaded({});
    await Promise.all(environments.map(async (env) => {
      let result: EnvVersions;
      try {
        result = await loadVersions(clientFor(env), signal);
      } catch (error) {
        result = { error: (error as Error).message };
      }
      if (!signal.aborted) setLoaded((all) => ({ ...all, [env.id]: result }));
    }));
    return true;
  }, [environments]);

  const cellOf = (env: Environment, name: string): Cell | "loading" | undefined => {
    const result = loaded[env.id];
    if (!result) return "loading";
    return "error" in result ? result : result.cells[name];
  };
  const all = [...new Set(Object.values(loaded).flatMap((r) => ("cells" in r ? Object.keys(r.cells) : [])))].sort();
  const rows: VersionRow[] = all.map((name) => ({
    name,
    newest: newestVersion(environments.flatMap((env) => {
      const cell = cellOf(env, name);
      return typeof cell === "object" && "newest" in cell && cell.newest ? [cell.newest] : [];
    })),
  }));

  const open = (env: Environment, name: string) => {
    selectEnvironment(env.id);
    navigate("/extension-configs", { extension: name });
  };

  return (
    <>
      <PageHead global title="Extension versions" reload={state.reload} loading={state.loading} />
      <p class="intro">The active version of every installed extension in each environment. Orange means a newer version is installed there or in another environment. Click a version to see its monitoring configurations.</p>
      {environments.map((env) => {
        const result = loaded[env.id];
        return result && "error" in result ? <p class="notice warn" key={env.id}>{env.name}: {result.error}</p> : null;
      })}
      {state.loading && !rows.length ? <p class="muted loading">Reading extensions…</p> : (
        <Table name="extension-versions" rows={rows} rowKey={(r) => r.name} empty="No extensions installed."
          columns={[
            { key: "name", label: "Extension", value: (r) => r.name },
            { key: "newest", label: "Newest installed", value: (r) => r.newest },
            ...environments.map((env): Column<VersionRow> => ({
              key: env.id,
              label: env.name,
              value: (r) => cellText(cellOf(env, r.name), r.newest),
              render: (r) => <VersionCellView cell={cellOf(env, r.name)} newest={r.newest} open={() => open(env, r.name)} label={`${r.name} in ${env.name}`} />,
            })),
          ]} />
      )}
    </>
  );
}

/** "2 of 5 configurations older", or "" when none is behind the newest. */
function behind(cell: VersionCell, newest: string | null): string {
  const configs = cell.configs ?? [];
  const older = configs.filter((v) => v && newest && compareVersions(v, newest) < 0).length;
  return older ? `${older} of ${configs.length} configurations older` : "";
}

/** "2.1.0: 4, 2.0.4: 1", the configurations counted by version, newest first. */
function countsByVersion(cell: VersionCell): string {
  const counts = new Map<string, number>();
  for (const v of cell.configs ?? []) counts.set(v || "unknown", (counts.get(v || "unknown") ?? 0) + 1);
  return [...counts].sort(([a], [b]) => compareVersions(b, a)).map(([v, n]) => `${v}: ${n}`).join(", ");
}

function cellText(cell: Cell | "loading" | undefined, newest: string | null): string {
  if (cell === "loading") return "";
  if (!cell) return "not installed";
  if ("error" in cell) return "n/a";
  return [cell.active ?? "not enabled", behind(cell, newest), countsByVersion(cell) && `configurations ${countsByVersion(cell)}`].filter(Boolean).join(", ");
}

function VersionCellView(props: { cell: Cell | "loading" | undefined; newest: string | null; open: () => void; label: string }) {
  const { cell, newest } = props;
  if (cell === "loading") return <span class="muted">…</span>;
  if (!cell) return <span class="muted">not installed</span>;
  if ("error" in cell) return <span class="badge" title={cell.error}>n/a</span>;
  const old = cell.active !== null && newest !== null && compareVersions(cell.active, newest) < 0;
  const older = behind(cell, newest);
  return (
    <>
      <button type="button" class="link" aria-label={`Configurations of ${props.label}`} onClick={props.open}>
        {cell.active === null ? <Badge>not enabled</Badge> : <Badge kind={old ? "warn" : "ok"}>{cell.active}</Badge>}
      </button>
      {cell.configs === null ? <div class="muted" title={cell.why}>configurations n/a</div> : (
        <>
          {older && <div class="muted">{older}</div>}
          {cell.configs.length > 0 && <div class="muted" title="Configurations by version">{countsByVersion(cell)}</div>}
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Monitoring configurations of one environment
// ---------------------------------------------------------------------------

interface Row extends ExtensionConfig {
  extension: string;
  active: string | null;
}

const runsOn = (c: ExtensionConfig): string => {
  const group = groupOf(c.scope);
  return group === null ? (c.scope ?? "unknown") : `ActiveGate group ${group}`;
};

const rowName = (c: Row): string => `${c.extension} · ${configName(c)}`;

/** Every extension's monitoring configurations, with bulk changes of their version and ActiveGate group. */
export function ExtensionConfigs() {
  const { client } = useCurrent()!;
  const only = useRoute().params.get("extension");
  const [viewing, setViewing] = useState<Row | null>(null);
  const [upgrading, setUpgrading] = useState<Row[] | null>(null);
  const [moving, setMoving] = useState<Row[] | null>(null);
  const state = useAsync(async (signal) => {
    const limit = limiter(PARALLEL);
    const list = names(await client.extensions(signal));
    const results = await Promise.allSettled(list.map(async (extension): Promise<Row[]> => {
      const [configs, active] = await Promise.all([
        limit(() => client.extensionConfigs(extension, signal)),
        limit(() => client.extensionEnvironmentConfig(extension, signal)).catch(() => null),
      ]);
      return configs.map((c) => ({ ...c, extension, active: active?.version ?? null }));
    }));
    const failures = results.flatMap((r, i) => (r.status === "rejected" ? [{ name: list[i]!, error: r.reason as Error }] : []));
    if (list.length && failures.length === list.length) throw failures[0]!.error;
    return { rows: results.flatMap((r) => (r.status === "fulfilled" ? r.value : [])), failures };
  }, [client]);

  return (
    <>
      <PageHead title="Extension configurations" reload={state.reload} loading={state.loading} />
      <p class="intro">The monitoring configurations of every Extensions 2.0 extension here. Select some to move them to another version or another ActiveGate group. Orange means the configuration is not on the extension's active version.</p>
      {only && <p class="notice">Showing {only}. <button type="button" class="link" onClick={() => navigate("/extension-configs")}>Show all extensions</button></p>}
      <Async state={state} what="Loading monitoring configurations">
        {({ rows, failures }) => (
          <>
            {failures.map((f) => <p class="notice warn" key={f.name}>{f.name}: {f.error.message}</p>)}
            <Table name="extension-configurations" rows={only ? rows.filter((r) => r.extension === only) : rows} rowKey={(r) => `${r.extension}/${r.objectId}`} selectable
              empty="No monitoring configurations."
              onRowClick={setViewing}
              columns={[
                { key: "name", label: "Configuration", value: configName },
                { key: "extension", label: "Extension", value: (r) => r.extension },
                { key: "version", label: "Version", value: configVersion, render: (r) => <Badge kind={r.active && configVersion(r) !== r.active ? "warn" : undefined}>{configVersion(r) || "unknown"}</Badge> },
                { key: "scope", label: "Runs on", value: runsOn },
                { key: "enabled", label: "State", value: (r) => (configEnabled(r) ? "enabled" : "disabled"), render: (r) => <Badge kind={configEnabled(r) ? "ok" : "bad"}>{configEnabled(r) ? "enabled" : "disabled"}</Badge> },
                { key: "sets", label: "Feature sets", truncate: true, value: (r) => configFeatureSets(r).join(", ") },
              ]}
              bulk={(selected) => (<>
                <button type="button" onClick={() => setUpgrading(selected)}>Change version…</button>
                <button type="button" onClick={() => setMoving(selected)}>ActiveGate group…</button>
              </>)} />
          </>
        )}
      </Async>
      {viewing && <Dialog wide title={configName(viewing)} onClose={() => setViewing(null)}><JsonView value={{ objectId: viewing.objectId, scope: viewing.scope, value: viewing.value }} /></Dialog>}
      {upgrading && <VersionDialog configs={upgrading} onClose={() => setUpgrading(null)} onDone={state.reload} />}
      {moving && <GroupDialog configs={moving} onClose={() => setMoving(null)} onDone={state.reload} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Passwords
// ---------------------------------------------------------------------------

/** The password fields of each configuration, by objectId. Reads each used version's schema once. */
async function findSecrets(client: Dynatrace, configs: Row[], signal: AbortSignal): Promise<Map<string, SecretField[]>> {
  const limit = limiter(PARALLEL);
  const schemas = new Map<string, Promise<unknown>>();
  const entries = await Promise.all(configs.map(async (c): Promise<[string, SecretField[]]> => {
    const key = `${c.extension}@${configVersion(c)}`;
    // Without the schema, secretFields goes by field names and masks.
    if (!schemas.has(key)) schemas.set(key, limit(() => client.extensionSchema(c.extension, configVersion(c), signal)).catch(() => undefined));
    return [c.objectId, secretFields(c.value, await schemas.get(key))];
  }));
  return new Map(entries);
}

type Typed = Record<string, string>;

const secretKey = (c: Row, f: SecretField, shared: boolean): string => JSON.stringify([c.extension, shared ? "" : c.objectId, f.path]);

const typedFor = (c: Row, fields: SecretField[], typed: Typed, shared: boolean) => fields.map((f) => ({ path: f.path, secret: typed[secretKey(c, f, shared)] ?? "" }));

function Secrets(props: { configs: Row[]; fields: Map<string, SecretField[]>; typed: Typed; setTyped: (t: Typed) => void; shared: boolean; setShared: (s: boolean) => void; note: string }) {
  const { configs, fields, typed, shared } = props;
  const inputs = new Map<string, { label: string; optional: boolean }>();
  for (const c of configs) {
    for (const f of fields.get(c.objectId) ?? []) {
      const key = secretKey(c, f, shared);
      const label = `${shared ? c.extension : configName(c)}: ${f.label}`;
      inputs.set(key, { label, optional: !f.required && (inputs.get(key)?.optional ?? true) });
    }
  }
  if (!inputs.size) return null;
  return (
    <>
      <p class="notice warn">{props.note}</p>
      {configs.length > 1 && (
        <label class="row" style={{ marginBottom: "0.6rem", flexWrap: "nowrap" }}>
          <input type="checkbox" checked={shared} onChange={() => { props.setShared(!shared); props.setTyped({}); }} />
          Configurations of the same extension share their passwords
        </label>
      )}
      {[...inputs].map(([key, { label, optional }]) => (
        <label class="field" key={key}>
          <span>{label}</span>
          <input type="password" autocomplete="new-password" value={typed[key] ?? ""} onInput={(e) => props.setTyped({ ...typed, [key]: e.currentTarget.value })} />
          {optional && <small>Dynatrace returned no value. Fill it in if the configuration uses one.</small>}
        </label>
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// Another version
// ---------------------------------------------------------------------------

function VersionDialog(props: { configs: Row[]; onClose: () => void; onDone: () => void }) {
  const { client } = useCurrent()!;
  const [busy, run] = useBusy();
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [turnOn, setTurnOn] = useState<Set<string>>(new Set());
  const [dropMissing, setDropMissing] = useState(true);
  const [typed, setTyped] = useState<Typed>({});
  const [shared, setShared] = useState(false);
  const extensions = [...new Set(props.configs.map((c) => c.extension))];

  const data = useAsync(async (signal) => {
    const limit = limiter(PARALLEL);
    const [versions, secrets] = await Promise.all([
      Promise.all(extensions.map(async (name) => {
        const installed = (await limit(() => client.extensionVersions(name, signal))).map((v) => v.version).sort((a, b) => compareVersions(b, a));
        return [name, installed] as const;
      })),
      findSecrets(client, props.configs, signal),
    ]);
    return { versions: new Map(versions), secrets };
  }, [client, props.configs]);

  // Feature sets of each version in play; undefined when Dynatrace does not say.
  const wanted = extensions.flatMap((name) => {
    const target = chosen[name];
    return target ? [...new Set([target, ...props.configs.filter((c) => c.extension === name).map(configVersion)])].map((version) => ({ name, version })) : [];
  });
  const sets = useAsync(async (signal) => {
    const limit = limiter(PARALLEL);
    return new Map(await Promise.all(wanted.map(async ({ name, version }) => {
      const featureSets = await limit(() => client.extension(name, version, signal)).then((d) => d.featureSets, () => undefined);
      return [`${name}@${version}`, featureSets] as const;
    })));
  }, [client, JSON.stringify(wanted)]);
  const setsOf = (name: string, version: string) => sets.data?.get(`${name}@${version}`);

  const newSets = extensions.flatMap((name) => {
    const target = chosen[name] ? setsOf(name, chosen[name]) : undefined;
    if (!target) return [];
    const before = new Set(props.configs.filter((c) => c.extension === name).flatMap((c) => [...(setsOf(name, configVersion(c)) ?? target), ...configFeatureSets(c)]));
    return target.filter((f) => !before.has(f)).map((f) => ({ name, set: f, key: JSON.stringify([name, f]) }));
  });

  const plan = props.configs.map((config) => {
    const target = chosen[config.extension];
    if (!target) return { config, note: "no version chosen", next: null, change: "" };
    if (configVersion(config) === target) return { config, note: "already on it", next: null, change: "" };
    try {
      const add = newSets.filter((s) => s.name === config.extension && turnOn.has(s.key)).map((s) => s.set);
      const next = withVersion(config.value, target, dropMissing ? setsOf(config.extension, target) : undefined, add);
      const change = [
        `${configVersion(config) || "unknown"} → ${target}`,
        next.dropped.length ? `feature sets off: ${next.dropped.join(", ")}` : "",
        next.added.length ? `on: ${next.added.join(", ")}` : "",
      ].filter(Boolean).join("; ");
      return { config, note: "", next: next.value, change };
    } catch (e) {
      return { config, note: (e as Error).message, next: null, change: "" };
    }
  });
  const changing = plan.filter((p) => p.next);

  const apply = () =>
    run(async () => {
      const limit = limiter(PARALLEL);
      if (!(await confirm({
        title: `Change the version of ${changing.length} configuration(s)?`,
        body: <p>Dynatrace checks each configuration against the new version and refuses those that do not fit; these keep running as they are.</p>,
        preview: changing.map((p) => ({ name: rowName(p.config), change: p.change })),
        action: "Change version",
      }))) return;
      const outcomes = await attempt(changing, (p) => rowName(p.config), (p) => {
        const value = withSecrets(p.next, typedFor(p.config, data.data!.secrets.get(p.config.objectId) ?? [], typed, shared));
        return limit(() => client.updateExtensionConfig(p.config.extension, p.config.objectId, value));
      }, (_, p) => p.change);
      props.onClose();
      props.onDone();
      showResults("Extension configurations changed", outcomes);
    });

  return (
    <Dialog wide title={`Version of ${props.configs.length} configuration(s)`} onClose={props.onClose}>
      <Async state={data} what="Reading versions">
        {({ versions, secrets }) => (
          <>
            {extensions.map((name) => (
              <label class="field" key={name}>
                <span>{name}</span>
                <select aria-label={`Version of ${name}`} value={chosen[name] ?? ""} onChange={(e) => { setChosen({ ...chosen, [name]: e.currentTarget.value }); setTurnOn(new Set()); }}>
                  <option value="">Keep as is</option>
                  {(versions.get(name) ?? []).map((v) => <option key={v} value={v}>{v}</option>)}
                </select>
              </label>
            ))}
            <p class="muted">Only versions installed in this environment are listed. Upload others on the Extensions page first.</p>
            {sets.error && <p class="notice warn">{sets.error.message}</p>}
            {changing.length > 0 && (
              <label class="row" style={{ marginBottom: "0.6rem", flexWrap: "nowrap" }}>
                <input type="checkbox" checked={dropMissing} onChange={() => setDropMissing(!dropMissing)} />
                Turn off feature sets the new version does not have
              </label>
            )}
            {newSets.map((s) => (
              <label class="row" key={s.key} style={{ marginBottom: "0.6rem", flexWrap: "nowrap" }}>
                <input type="checkbox" checked={turnOn.has(s.key)} onChange={() => {
                  const next = new Set(turnOn);
                  if (!next.delete(s.key)) next.add(s.key);
                  setTurnOn(next);
                }} />
                Turn on new feature set {s.set}{extensions.length > 1 ? ` (${s.name})` : ""}
              </label>
            ))}
            <table class="compact">
              <thead><tr><th>Configuration</th><th>Change</th></tr></thead>
              <tbody>
                {plan.map((p) => (
                  <tr key={p.config.objectId}><td>{rowName(p.config)}</td><td>{p.next ? p.change : <span class="muted">{p.note}</span>}</td></tr>
                ))}
              </tbody>
            </table>
            <Secrets configs={changing.map((p) => p.config)} fields={secrets} typed={typed} setTyped={setTyped} shared={shared} setShared={setShared}
              note="These configurations have passwords, which Dynatrace may hide. Left empty, each is sent back as Dynatrace returned it. We could not confirm that extensions then keep the stored password, so change one configuration first and check it still collects data, or type the passwords here." />
          </>
        )}
      </Async>
      <div class="actions">
        <button type="button" onClick={props.onClose}>Cancel</button>
        <button type="button" class="primary" disabled={busy || !data.data || sets.loading || !changing.length} onClick={apply}>{`Change ${changing.length} configuration(s)…`}</button>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Another ActiveGate group
// ---------------------------------------------------------------------------

function GroupDialog(props: { configs: Row[]; onClose: () => void; onDone: () => void }) {
  const { client } = useCurrent()!;
  const [busy, run] = useBusy();
  const [group, setGroup] = useState("");
  const [typed, setTyped] = useState<Typed>({});
  const [shared, setShared] = useState(false);
  const data = useAsync(async (signal) => {
    const [gates, secrets] = await Promise.all([
      client.activeGates(signal).catch((e: Error) => e),
      findSecrets(client, props.configs, signal),
    ]);
    if (gates instanceof Error) return { groups: null, why: gates.message, secrets };
    const groups = new Map<string, { online: number; total: number }>();
    for (const gate of gates) {
      const name = gate.group || "default";
      const count = groups.get(name) ?? { online: 0, total: 0 };
      groups.set(name, { online: count.online + (gate.offlineSince ? 0 : 1), total: count.total + 1 });
    }
    return { groups: [...groups].sort(([a], [b]) => a.localeCompare(b)), why: "", secrets };
  }, [client, props.configs]);

  const target = group.trim();
  const movable = props.configs.filter((c) => groupOf(c.scope) !== null && groupOf(c.scope) !== target);
  const plan = props.configs.map((config) => {
    const from = groupOf(config.scope);
    const fields = data.data?.secrets.get(config.objectId) ?? [];
    const secrets = typedFor(config, fields, typed, shared);
    let note = "";
    if (from === null) note = "runs on hosts, not on an ActiveGate group";
    else if (!target) note = "no group chosen";
    else if (from === target) note = "already there";
    else if (typeof config.value !== "object" || config.value === null) note = "Dynatrace returned no settings to copy";
    else if (fields.some((f, i) => f.required && !secrets[i]!.secret)) note = "left out until its password is typed below";
    return { config, secrets, note, change: `${from} → ${target}` };
  });
  const moving = plan.filter((p) => !p.note);

  const apply = () =>
    run(async () => {
      const limit = limiter(PARALLEL);
      if (!(await confirm({
        title: `Move ${moving.length} configuration(s) to ${target}?`,
        body: <p>Dynatrace cannot change the group of an existing configuration. Each one is created again in {target}, and the original is deleted once Dynatrace confirms the copy. The copies get new IDs, so anything that refers to the old IDs needs updating. Deleting cannot be undone.</p>,
        preview: moving.map((p) => ({ name: rowName(p.config), change: p.change })),
        action: "Move",
        danger: true,
      }))) return;
      const outcomes = await attempt(moving, (p) => rowName(p.config), (p) =>
        limit(() => moveConfig(client, p.config.extension, p.config, withSecrets(p.config.value, p.secrets), target)), (r) => String(r));
      props.onClose();
      props.onDone();
      showResults("ActiveGate group changed", outcomes);
    });

  return (
    <Dialog wide title={`ActiveGate group of ${props.configs.length} configuration(s)`} onClose={props.onClose}>
      <Async state={data} what="Reading ActiveGate groups">
        {({ groups, why, secrets }) => (
          <>
            <label class="field">
              <span>Move to</span>
              {groups ? (
                <select aria-label="Move to" value={group} onChange={(e) => setGroup(e.currentTarget.value)}>
                  <option value="">Choose…</option>
                  {groups.map(([name, n]) => <option key={name} value={name}>{`${name} (${n.online} of ${n.total} ActiveGates online)`}</option>)}
                </select>
              ) : (
                <>
                  <input aria-label="Move to" value={group} onInput={(e) => setGroup(e.currentTarget.value)} />
                  <small>The groups could not be read, so type the exact name. {why}</small>
                </>
              )}
            </label>
            <p class="muted">The group's ActiveGates must reach the monitored devices. Try one configuration first.</p>
            <table class="compact">
              <thead><tr><th>Configuration</th><th>Change</th></tr></thead>
              <tbody>
                {plan.map((p) => (
                  <tr key={p.config.objectId}><td>{rowName(p.config)}</td><td>{p.note ? <span class="muted">{p.note}</span> : p.change}</td></tr>
                ))}
              </tbody>
            </table>
            {target && (
              <Secrets configs={movable} fields={secrets} typed={typed} setTyped={setTyped} shared={shared} setShared={setShared}
                note="These configurations have passwords, and a copy needs them again because Dynatrace may hide them. They go only to Dynatrace. A configuration whose password is empty is left where it is." />
            )}
          </>
        )}
      </Async>
      <div class="actions">
        <button type="button" onClick={props.onClose}>Cancel</button>
        <button type="button" class="primary" disabled={busy || !data.data || !moving.length} onClick={apply}>{`Move ${moving.length} configuration(s)…`}</button>
      </div>
    </Dialog>
  );
}
