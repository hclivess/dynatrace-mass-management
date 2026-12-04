import { useEffect, useState } from "preact/hooks";
import { cellOf, columnsOf, MAX_RECORDS, runDql, type DqlRecord, type DqlResult } from "../api/dql";
import { DQL_PRESETS, DQL_SOURCES } from "../api/dqlpresets";
import { explainProxy, platformHttp, savedProxy } from "../store/platform";
import { useCurrent } from "../store/state";
import { loadMyQueries, parseMyQueries, storeMyQueries, withQuery, type MyQuery } from "../api/myqueries";
import { confirm, download, notify, readFile, useBusy } from "../ui/feedback";
import { Badge, PageHead } from "../ui/Page";
import { Table } from "../ui/Table";
import { useRoute } from "../ui/hooks";

interface Row {
  id: string;
  record: DqlRecord;
}

const MINE = "mine:";

/** Ready-made DQL queries: copy them into a Notebook, or run them here through the local proxy. */
export function Dql() {
  const { env } = useCurrent()!;
  const [id, setId] = useState(DQL_PRESETS[0]!.id);
  const [query, setQuery] = useState(DQL_PRESETS[0]!.query);
  const [mine, setMine] = useState<MyQuery[]>(loadMyQueries);
  const [result, setResult] = useState<DqlResult | null>(null);
  const [error, setError] = useState("");
  const [busy, run] = useBusy();
  // A ready-made query has its preset id; one of the person's own has "mine:" and its name.
  const preset = DQL_PRESETS.find((p) => p.id === id);
  const own = mine.find((q) => `${MINE}${q.name}` === id);

  const choose = (next: string) => {
    setId(next);
    setQuery(DQL_PRESETS.find((p) => p.id === next)?.query ?? mine.find((q) => `${MINE}${q.name}` === next)?.query ?? "");
    setResult(null);
    setError("");
  };

  // Search opens a query with #/dql?preset=<id>, also while this page is already open.
  const wanted = useRoute().params.get("preset");
  useEffect(() => {
    if (wanted && wanted !== id && (DQL_PRESETS.some((p) => p.id === wanted) || mine.some((q) => `${MINE}${q.name}` === wanted))) choose(wanted);
  }, [wanted]);

  const execute = () =>
    run(async () => {
      setResult(null);
      setError("");
      const proxy = savedProxy();
      try {
        setResult(await runDql(platformHttp(env, proxy), query));
      } catch (e) {
        setError(explainProxy(e instanceof Error ? e.message : String(e), proxy));
      }
    });

  const update = (list: MyQuery[]) => {
    storeMyQueries(list);
    setMine(list);
  };

  const save = () =>
    run(async () => {
      const name = prompt("Name for this query:", own?.name ?? "");
      if (name === null) return;
      const next = withQuery(mine, name, query);
      const replaced = mine.find((q) => q.name.toLowerCase() === name.trim().toLowerCase());
      if (!(await confirm({
        title: `Save “${name.trim()}”?`,
        body: <p>Saved in this browser only. Use Export to move your queries to another browser or share them.</p>,
        preview: [{ name: name.trim(), change: replaced ? "replaces the saved query with this name" : "new" }],
        action: "Save",
      }))) return;
      update(next);
      setId(`${MINE}${name.trim()}`);
      notify(`Saved “${name.trim()}”.`);
    });

  const remove = () =>
    run(async () => {
      if (!own) return;
      if (!(await confirm({ title: `Delete “${own.name}”?`, body: <p>This removes it from this browser. It cannot be undone.</p>, preview: [{ name: own.name, change: "deleted" }], action: "Delete", danger: true }))) return;
      update(mine.filter((q) => q !== own));
      choose(DQL_PRESETS[0]!.id);
      notify(`Deleted “${own.name}”.`);
    });

  const importFile = () =>
    run(async () => {
      const text = await readFile();
      if (text === null) return;
      const incoming = parseMyQueries(text);
      const names = new Set(mine.map((q) => q.name.toLowerCase()));
      if (!(await confirm({
        title: `Import ${incoming.length} quer${incoming.length === 1 ? "y" : "ies"}?`,
        preview: incoming.map((q) => ({ name: q.name, change: names.has(q.name.toLowerCase()) ? "replaces the saved query with this name" : "new" })),
        action: "Import",
      }))) return;
      update(incoming.reduce((list, q) => withQuery(list, q.name, q.query), mine));
      notify(`Imported ${incoming.length} quer${incoming.length === 1 ? "y" : "ies"}.`);
    });

  const copy = () =>
    run(async () => {
      await navigator.clipboard.writeText(query);
      notify("Query copied.");
    });

  return (
    <>
      <PageHead title="DQL queries" />
      <p class="intro">
        Pick a ready-made query or write your own, then run it here or copy it into a Dynatrace Notebook. Save your own queries with
        "Save as my query…": they stay in this browser, and Export / Import move them elsewhere. Running a query here needs the local proxy
        (<code>npm run proxy</code>) and a platform token.
      </p>
      <form class="stack" onSubmit={(e) => { e.preventDefault(); void execute(); }}>
        <label>
          Query
          <select value={id} onChange={(e) => choose(e.currentTarget.value)}>
            {[...new Set(DQL_PRESETS.map((p) => p.group))].map((group) => (
              <optgroup key={group} label={group}>
                {DQL_PRESETS.filter((p) => p.group === group).map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
              </optgroup>
            ))}
            {mine.length > 0 && (
              <optgroup label="My queries">
                {mine.map((q) => <option key={q.name} value={`${MINE}${q.name}`}>{q.name}</option>)}
              </optgroup>
            )}
          </select>
        </label>
        {preset && (
          <p style={{ margin: 0 }}>
            {preset.hint} <Badge kind={preset.source === "adapted" ? "warn" : "ok"}>{DQL_SOURCES[preset.source]}</Badge>
          </p>
        )}
        {own && <p class="muted" style={{ margin: 0 }}>Your query{own.saved && `, saved ${new Date(own.saved).toLocaleString()}`}.</p>}
        <textarea aria-label="DQL" rows={9} spellcheck={false} style={{ fontFamily: "var(--mono)" }} value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
        <p>
          <button type="submit" class="primary" disabled={busy || !query.trim()}>{busy ? "Running…" : `Run on ${env.name}`}</button>{" "}
          <button type="button" disabled={busy} onClick={copy}>Copy</button>{" "}
          <button type="button" disabled={busy || !query.trim()} onClick={save}>Save as my query…</button>{" "}
          {own && <><button type="button" class="danger-outline" disabled={busy} onClick={remove}>Delete</button>{" "}</>}
          <button type="button" disabled={busy} onClick={importFile}>Import…</button>{" "}
          <button type="button" disabled={busy || !mine.length} onClick={() => download("dmm-dql-queries.json", JSON.stringify(mine, null, 2))}>Export my queries</button>
        </p>
      </form>
      {error && <div class="notice bad">{error}</div>}
      {result?.notes.map((n) => <div class="notice warn" key={n}>{n}</div>)}
      {result && result.records.length >= MAX_RECORDS && <div class="notice warn">Only the first {MAX_RECORDS} rows are shown.</div>}
      {result && (
        <Table<Row>
          name={`dql-${id}`}
          rows={result.records.map((record, i) => ({ id: String(i), record }))}
          rowKey={(r) => r.id}
          empty="The query found nothing."
          columns={columnsOf(result.records).map((c) => ({ key: c, label: c, value: (r: Row) => cellOf(r.record[c]), wrap: true }))}
        />
      )}
    </>
  );
}
