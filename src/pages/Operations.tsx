import { useState } from "preact/hooks";
import { REQUIRED_SCOPES } from "../api/scopes";
import type { ApiToken, AuditEntry, LogRecord, Release } from "../api/types";
import { useCurrent } from "../store/state";
import { planScopes } from "../api/tokenscopes";
import { attempt } from "../api/outcomes";
import { confirm, Dialog, notify, showResults, useBusy } from "../ui/feedback";
import { useAsync } from "../ui/hooks";
import { Async, Badge, PageHead, RangeSelect, time } from "../ui/Page";
import { Table, type Column } from "../ui/Table";

export function Releases() {
  const { client } = useCurrent()!;
  const [from, setFrom] = useState("now-30d");
  const state = useAsync((signal) => client.releases(from, signal), [client, from]);
  const columns: Column<Release>[] = [
    { key: "name", label: "Release", value: (r) => r.name },
    { key: "product", label: "Product", value: (r) => r.product ?? "" },
    { key: "version", label: "Version", value: (r) => r.version },
    { key: "stage", label: "Stage", value: (r) => r.stage ?? "" },
    { key: "instances", label: "Instances", align: "right", value: (r) => r.instances?.length ?? 0 },
    { key: "problems", label: "Problems", align: "right", value: (r) => r.problemCount ?? 0, render: (r) => (r.problemCount ? <Badge kind="bad">{r.problemCount}</Badge> : "0") },
    { key: "vulns", label: "Vulnerabilities", align: "right", value: (r) => r.securityVulnerabilitiesCount ?? 0 },
  ];
  return (
    <>
      <PageHead title="Releases" reload={state.reload} loading={state.loading}><RangeSelect value={from} onChange={setFrom} /></PageHead>
      <Async state={state} what="Loading releases">{(rows) => <Table name="releases" rows={rows} columns={columns} rowKey={(r) => `${r.name}|${r.version}|${r.stage}`} empty="No releases in this range." />}</Async>
    </>
  );
}

export function Logs() {
  const { client } = useCurrent()!;
  const [query, setQuery] = useState('status="ERROR"');
  const [from, setFrom] = useState("now-2h");
  const [applied, setApplied] = useState<{ query: string; from: string } | null>(null);
  const state = useAsync((signal) => (applied ? client.searchLogs(applied.query, applied.from, 1000, signal) : Promise.resolve([] as LogRecord[])), [client, applied]);
  return (
    <>
      <PageHead title="Log search" />
      <p class="intro">Classic log search, deprecated by Dynatrace and working until the end of 2027. Logs on Grail need DQL on the platform domain, which a browser page cannot call.</p>
      <form class="inline" style={{ marginBottom: "0.8rem" }} onSubmit={(e) => { e.preventDefault(); setApplied({ query, from }); }}>
        <input style={{ flex: 1, minWidth: "16rem", fontFamily: "var(--mono)" }} aria-label="Log query" value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
        <RangeSelect value={from} onChange={setFrom} />
        <button type="submit" class="primary">Search</button>
      </form>
      {applied && (
        <Async state={state} what="Searching">
          {(rows) => (
            <Table name="logs" rows={rows} rowKey={(r) => `${r.timestamp}|${r.content.slice(0, 80)}`} empty="No log lines match."
              columns={[
                { key: "time", label: "Time", value: (r) => r.timestamp, render: (r) => time(r.timestamp), width: "11rem" },
                { key: "status", label: "Status", value: (r) => r.status ?? "", width: "6rem" },
                { key: "content", label: "Content", value: (r) => r.content, render: (r) => <code style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{r.content.slice(0, 600)}</code>, wrap: true },
              ]} />
          )}
        </Async>
      )}
    </>
  );
}

export function Audit() {
  const { client } = useCurrent()!;
  const [from, setFrom] = useState("now-7d");
  const state = useAsync((signal) => client.auditLog(from, "", signal), [client, from]);
  const columns: Column<AuditEntry>[] = [
    { key: "time", label: "Time", value: (a) => a.timestamp, render: (a) => time(a.timestamp) },
    { key: "user", label: "User", value: (a) => a.user },
    { key: "type", label: "Event", value: (a) => a.eventType },
    { key: "category", label: "Category", value: (a) => a.category },
    { key: "entity", label: "Target", value: (a) => a.entityId ?? "" },
    { key: "ok", label: "Result", value: (a) => (a.success ? "ok" : "failed"), render: (a) => <Badge kind={a.success ? "ok" : "bad"}>{a.success ? "ok" : "failed"}</Badge> },
  ];
  return (
    <>
      <PageHead title="Audit log" reload={state.reload} loading={state.loading}><RangeSelect value={from} onChange={setFrom} /></PageHead>
      <Async state={state} what="Loading audit log">{(rows) => <Table name="audit-log" rows={rows} columns={columns} rowKey={(a) => a.logId} empty="Nothing logged in this range." />}</Async>
    </>
  );
}

export function Tokens() {
  const { client } = useCurrent()!;
  const state = useAsync((signal) => client.listTokens(signal), [client]);
  const [creating, setCreating] = useState(false);
  const [busy, run] = useBusy();
  const columns: Column<ApiToken>[] = [
    { key: "name", label: "Token", value: (t) => t.name },
    { key: "owner", label: "Owner", value: (t) => t.owner ?? "" },
    { key: "enabled", label: "State", value: (t) => (t.enabled ? "enabled" : "disabled"), render: (t) => <Badge kind={t.enabled ? "ok" : "bad"}>{t.enabled ? "enabled" : "disabled"}</Badge> },
    { key: "scopes", label: "Scopes", align: "right", value: (t) => t.scopes?.length ?? 0 },
    { key: "used", label: "Last used", value: (t) => t.lastUsedDate ?? "", render: (t) => (t.lastUsedDate ? new Date(t.lastUsedDate).toLocaleDateString() : "never") },
    { key: "expires", label: "Expires", value: (t) => t.expirationDate ?? "", render: (t) => {
      const days = daysLeft(t.expirationDate);
      if (days === null) return "never";
      const date = new Date(t.expirationDate!).toLocaleDateString();
      if (days < 0) return <Badge kind="bad">expired {date}</Badge>;
      return days <= 30 ? <Badge kind="warn">{date} ({days} d)</Badge> : date;
    } },
  ];
  const [expiring, setExpiring] = useState(false);
  const [scoping, setScoping] = useState<ApiToken[] | null>(null);
  return (
    <>
      <PageHead title="API tokens" reload={state.reload} loading={state.loading}>
        <label class="row"><input type="checkbox" checked={expiring} onChange={() => setExpiring(!expiring)} /> Expired or expiring within 30 days</label>
        <button type="button" class="primary" onClick={() => setCreating(true)}>New token…</button>
      </PageHead>
      <p class="intro">Classic access tokens. Dynatrace is replacing them with platform tokens, which are managed in Account Management rather than per environment.</p>
      <Async state={state} what="Loading tokens">
        {(rows) => (
          <Table name="api-tokens" rows={expiring ? rows.filter((t) => { const d = daysLeft(t.expirationDate); return d !== null && d <= 30; }) : rows} columns={columns} rowKey={(t) => t.id} selectable
            bulk={(selected, clear) => (<>
              <button type="button" disabled={busy} onClick={() => setScoping(selected)}>Change scopes…</button>
              <button type="button" disabled={busy || selected.every((t) => t.enabled)} onClick={() => run(async () => {
                const targets = selected.filter((t) => !t.enabled);
                if (!(await confirm({ title: `Enable ${targets.length} token(s)?`, body: <p>Whoever has them can use them again.</p>, preview: targets.map((t) => ({ name: t.name, change: "disabled → enabled" })), action: "Enable" }))) return;
                showResults("Tokens enabled", await attempt(targets, (t) => t.name, (t) => client.setTokenEnabled(t.id, true)));
                clear();
                state.reload();
              })}>Enable</button>
              <button type="button" disabled={busy || !selected.some((t) => t.enabled)} onClick={() => run(async () => {
                const targets = selected.filter((t) => t.enabled);
                if (!(await confirm({ title: `Disable ${targets.length} token(s)?`, body: <p>Anything using them stops working until they are enabled again.</p>, preview: targets.map((t) => ({ name: t.name, change: "enabled → disabled" })), action: "Disable", danger: true }))) return;
                showResults("Tokens disabled", await attempt(targets, (t) => t.name, (t) => client.setTokenEnabled(t.id, false)));
                clear();
                state.reload();
              })}>Disable</button>
              <button type="button" class="danger-outline" disabled={busy} onClick={() => run(async () => {
                if (!(await confirm({ title: `Delete ${selected.length} token(s)?`, body: <p>Anything using them stops working immediately. This cannot be undone.</p>, preview: selected.map((t) => ({ name: t.name, change: "deleted" })), action: "Delete", danger: true }))) return;
                showResults("Tokens deleted", await attempt(selected, (t) => t.name, (t) => client.deleteToken(t.id)));
                clear();
                state.reload();
              })}>Delete</button>
            </>)} />
        )}
      </Async>
      {creating && <CreateToken onClose={() => setCreating(false)} onCreated={state.reload} />}
      {scoping && <ScopesDialog tokens={scoping} onClose={() => setScoping(null)} onDone={state.reload} />}
    </>
  );
}

/** Adds scopes to, or removes them from, many tokens at once; the secret stays the same. */
function ScopesDialog(props: { tokens: ApiToken[]; onClose: () => void; onDone: () => void }) {
  const { client } = useCurrent()!;
  const [mode, setMode] = useState<"add" | "remove">("add");
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [other, setOther] = useState("");
  const [busy, run] = useBusy();
  const holders = (scope: string) => props.tokens.filter((t) => t.scopes?.includes(scope)).length;
  const present = [...new Set(props.tokens.flatMap((t) => t.scopes ?? []))];
  const offered = (mode === "remove" ? present : [...new Set([...REQUIRED_SCOPES.map((s) => s.scope), ...present])].filter((s) => holders(s) < props.tokens.length)).sort();
  const scopes = [...new Set([...offered.filter((s) => chosen.has(s)), ...(mode === "add" ? other.split(/[\s,;]+/).filter(Boolean) : [])])];
  const go = () =>
    run(async () => {
      // The write replaces the whole list, so it starts from the scopes as they are now.
      const ids = new Set(props.tokens.map((t) => t.id));
      const plan = planScopes((await client.listTokens()).filter((t) => ids.has(t.id)), mode, scopes);
      const targets = plan.filter((p) => p.next);
      if (!targets.length) return notify(`Nothing to change: ${plan[0]?.note ?? "the tokens are gone"}.`, "error");
      const skipped = plan.filter((p) => !p.next);
      if (!(await confirm({
        title: `Change the scopes of ${targets.length} token(s)?`,
        body: <p>{mode === "add" ? "Whoever has these tokens gets the new permissions at once." : "Anything that needs a removed scope stops working at once."}{skipped.length > 0 && ` Left alone: ${skipped.map((p) => `${p.token.name} (${p.note})`).join(", ")}.`}</p>,
        preview: targets.map((p) => ({ name: p.token.name, change: p.note })),
        action: "Change",
        danger: mode === "remove",
      }))) return;
      const outcomes = await attempt(targets, (p) => p.token.name, (p) => client.setTokenScopes(p.token.id, p.next!));
      props.onClose();
      showResults("Token scopes changed", outcomes);
      props.onDone();
    });
  return (
    <Dialog wide title={`Scopes of ${props.tokens.length} token(s)`} onClose={props.onClose}>
      <label class="field"><span>Change</span>
        <select value={mode} onChange={(e) => { setMode(e.currentTarget.value as typeof mode); setChosen(new Set()); }}>
          <option value="add">Add scopes</option>
          <option value="remove">Remove scopes</option>
        </select>
      </label>
      <div class="field"><span>Scopes, with how many of the selected tokens have each</span>
        <div style={{ columns: 2 }}>{offered.map((s) => (
          <label key={s} class="row" style={{ breakInside: "avoid" }}>
            <input type="checkbox" checked={chosen.has(s)} onChange={() => { const n = new Set(chosen); if (n.has(s)) n.delete(s); else n.add(s); setChosen(n); }} />
            <code>{s}</code> <span class="muted">{holders(s)}/{props.tokens.length}</span>
          </label>
        ))}</div>
      </div>
      {mode === "add" && <label class="field"><span>Other scopes (as the API names them, separated by spaces)</span><input value={other} placeholder="metrics.ingest" onInput={(e) => setOther(e.currentTarget.value)} /></label>}
      <div class="actions">
        <button type="button" onClick={props.onClose}>Cancel</button>
        <button type="button" class="primary" disabled={busy || !scopes.length} onClick={go}>Review…</button>
      </div>
    </Dialog>
  );
}

function CreateToken(props: { onClose: () => void; onCreated: () => void }) {
  const { client } = useCurrent()!;
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<Set<string>>(new Set(["entities.read", "metrics.read"]));
  const [days, setDays] = useState("90");
  const [created, setCreated] = useState<string | null>(null);
  const [busy, run] = useBusy();
  if (created) {
    return (
      <Dialog title="Token created" onClose={props.onClose}>
        <p>Copy it now. Dynatrace shows it only once.</p>
        <input readOnly value={created} style={{ width: "100%", fontFamily: "var(--mono)" }} onFocus={(e) => e.currentTarget.select()} />
        <div class="actions"><button type="button" onClick={() => navigator.clipboard.writeText(created).then(() => notify("Copied."))}>Copy</button><button type="button" class="primary" onClick={props.onClose}>Done</button></div>
      </Dialog>
    );
  }
  return (
    <Dialog title="New API token" onClose={props.onClose}>
      <label class="field"><span>Name</span><input autoFocus value={name} onInput={(e) => setName(e.currentTarget.value)} /></label>
      <label class="field"><span>Expires after (days, empty for never)</span><input type="number" min="1" value={days} onInput={(e) => setDays(e.currentTarget.value)} /></label>
      <div class="field"><span>Scopes</span>
        <div style={{ columns: 2 }}>{REQUIRED_SCOPES.map((s) => (
          <label key={s.scope} class="row" title={s.for} style={{ breakInside: "avoid" }}>
            <input type="checkbox" checked={scopes.has(s.scope)} onChange={() => { const n = new Set(scopes); if (n.has(s.scope)) n.delete(s.scope); else n.add(s.scope); setScopes(n); }} />
            <code>{s.scope}</code>
          </label>
        ))}</div>
      </div>
      <div class="actions">
        <button type="button" onClick={props.onClose}>Cancel</button>
        <button type="button" class="primary" disabled={busy || !name.trim() || !scopes.size} onClick={() => run(async () => {
          const expiration = days ? new Date(Date.now() + Number(days) * 86_400_000).toISOString() : undefined;
          if (!(await confirm({ title: `Create token ${name.trim()}?`, preview: [{ name: name.trim(), change: `new, ${expiration ? `expires ${expiration.slice(0, 10)}` : "never expires"}` }, ...[...scopes].map((s) => ({ name: s, change: "scope" }))], action: "Create" }))) return;
          const result = await client.createToken(name.trim(), [...scopes], expiration);
          setCreated(result.token);
          props.onCreated();
        })}>Create</button>
      </div>
    </Dialog>
  );
}

/** Whole days until `iso`; negative once past, null for tokens that never expire. */
export function daysLeft(iso?: string | null, now = Date.now()): number | null {
  if (!iso) return null;
  const at = Date.parse(iso);
  return Number.isNaN(at) ? null : Math.floor((at - now) / 86_400_000);
}
