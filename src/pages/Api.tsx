import { useMemo, useState } from "preact/hooks";
import { ENDPOINTS, type Endpoint } from "../api/catalog";
import { fillPath, parseQuery, pathParameters } from "../api/explorer";
import type { CallResult, Query } from "../api/http";
import { clientFor, useAppState, useCurrent } from "../store/state";
import type { Environment } from "../store/vault";
import { confirm, download, JsonView, pickFile, useBusy } from "../ui/feedback";
import { Badge, PageHead } from "../ui/Page";
import { Table } from "../ui/Table";

/**
 * Every documented endpoint of the Environment API v1/v2 and the Configuration API (the catalogue
 * in src/api/catalog.ts, built from docs/api/*.md), callable against one or many environments.
 * Pages with their own screens are friendlier; this one covers everything else.
 */
export function Api() {
  const [chosen, setChosen] = useState<Endpoint | null>(null);
  return (
    <>
      <PageHead title="API explorer" />
      <p class="intro">
        All {ENDPOINTS.length} documented endpoints of the Environment API (v2 and v1) and the Configuration API. Pick one, fill in
        its parameters and send it to one or several environments. The token needs the scope the row names.
      </p>
      {chosen ? (
        <CallForm key={`${chosen.method} ${chosen.path}`} endpoint={chosen} onBack={() => setChosen(null)} />
      ) : (
        <Table
          name="api-endpoints"
          rows={[...ENDPOINTS]}
          rowKey={(e) => `${e.method} ${e.path}`}
          onRowClick={setChosen}
          columns={[
            { key: "api", label: "API", value: (e) => e.api, width: "10rem" },
            { key: "section", label: "Section", value: (e) => e.section, width: "12rem" },
            { key: "method", label: "Method", value: (e) => e.method, render: (e) => <code>{e.method}</code>, width: "5rem" },
            { key: "path", label: "Path", value: (e) => e.path, render: (e) => <code>{e.path}</code> },
            { key: "purpose", label: "Purpose", value: (e) => e.purpose, wrap: true },
            { key: "scope", label: "Scope", value: (e) => e.scope, width: "10rem" },
            { key: "deprecated", label: "", value: (e) => (e.deprecated ? "deprecated" : ""), render: (e) => (e.deprecated ? <Badge kind="warn">deprecated</Badge> : null), width: "7rem" },
          ]}
        />
      )}
    </>
  );
}

interface Outcome {
  env: Environment;
  path: string;
  result?: CallResult;
  error?: string;
}

function CallForm(props: { endpoint: Endpoint; onBack: () => void }) {
  const { endpoint } = props;
  const { environments } = useAppState();
  const { env: current } = useCurrent()!;
  const names = useMemo(() => pathParameters(endpoint.path), [endpoint.path]);
  const [params, setParams] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [accept, setAccept] = useState(endpoint.accept[0] ?? "application/json");
  const [body, setBody] = useState(endpoint.request === "json" ? "{\n}" : "");
  const [file, setFile] = useState<File | null>(null);
  const [field, setField] = useState("file");
  const [targets, setTargets] = useState<Set<string>>(new Set([current.id]));
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const [busy, run] = useBusy();

  const missing = names.filter((n) => !params[n]?.trim());
  const changes = endpoint.method !== "GET";

  const send = () =>
    run(async () => {
      const options = buildOptions(endpoint, query, accept, body, file, field);
      const path = fillPath(endpoint.path, params);
      const envs = environments.filter((e) => targets.has(e.id));
      if (changes && !(await confirm({ title: `${endpoint.method} ${path}`, body: `Send this ${endpoint.method} to ${envs.map((e) => e.name).join(", ")}?`, action: "Send", danger: endpoint.method === "DELETE" }))) return;
      setOutcomes([]);
      const done: Outcome[] = [];
      for (const env of envs) {
        try {
          done.push({ env, path, result: await clientFor(env).http.call(endpoint.method, path, options) });
        } catch (error) {
          done.push({ env, path, error: error instanceof Error ? error.message : String(error) });
        }
        setOutcomes([...done]);
      }
    });

  return (
    <div class="api-call">
      <p>
        <button type="button" onClick={props.onBack}>← All endpoints</button>{" "}
        <a href={endpoint.docs} target="_blank" rel="noreferrer">Dynatrace docs</a>
      </p>
      <h2><code>{endpoint.method} {endpoint.path}</code></h2>
      <p>{endpoint.purpose} <span class="muted">Scope: {endpoint.scope || "not stated"}.</span></p>
      {endpoint.deprecated && <div class="notice warn">Deprecated: {endpoint.deprecated}</div>}
      <form class="stack" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        {names.map((name) => (
          <label key={name}>
            {name}
            <input required value={params[name] ?? ""} onInput={(e) => setParams({ ...params, [name]: e.currentTarget.value })} />
          </label>
        ))}
        <label>
          <span>Query parameters, one <code>name=value</code> per line (see the docs page for the names)</span>
          <textarea rows={3} style={{ fontFamily: "var(--mono)", minHeight: "4.5rem" }} value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
        </label>
        {endpoint.accept.length > 1 && (
          <label>
            Response format
            <select value={accept} onChange={(e) => setAccept(e.currentTarget.value)}>
              {endpoint.accept.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </label>
        )}
        {(endpoint.request === "json" || endpoint.request === "text") && (
          <label>
            Body ({endpoint.request === "json" ? "JSON" : "text/plain"})
            <textarea aria-label="Body" rows={10} style={{ fontFamily: "var(--mono)" }} value={body} onInput={(e) => setBody(e.currentTarget.value)} />
          </label>
        )}
        {endpoint.request === "multipart" && (
          <label>
            Form field name for the file (see the docs page)
            <input value={field} onInput={(e) => setField(e.currentTarget.value)} />
          </label>
        )}
        {(endpoint.request === "binary" || endpoint.request === "multipart") && (
          <p>
            <button type="button" onClick={async () => setFile(await pickFile("*/*"))}>Choose file…</button> {file ? file.name : "No file chosen"}
          </p>
        )}
        <fieldset>
          <legend>Environments</legend>
          {environments.map((env) => (
            <label key={env.id} class="inline">
              <input type="checkbox" checked={targets.has(env.id)} onChange={() => setTargets(toggle(targets, env.id))} /> {env.name}
            </label>
          ))}
        </fieldset>
        <p>
          <button type="submit" class="primary" disabled={busy || targets.size === 0 || missing.length > 0 || ((endpoint.request === "binary" || endpoint.request === "multipart") && !file)}>
            {busy ? "Sending…" : `Send to ${targets.size} environment${targets.size === 1 ? "" : "s"}`}
          </button>
        </p>
      </form>
      {outcomes.map((o) => <OutcomeView key={o.env.id} outcome={o} endpoint={endpoint} />)}
    </div>
  );
}

function OutcomeView({ outcome, endpoint }: { outcome: Outcome; endpoint: Endpoint }) {
  const { env, result, error } = outcome;
  const base = `${env.name}-${endpoint.method}-${decodeURIComponent(outcome.path)}`.replace(/[^\w.-]+/g, "_").replace(/_+$/, "");
  return (
    <section class="api-outcome">
      <h3>
        {env.name} {error ? <Badge kind="bad">failed</Badge> : <Badge kind="ok">{result!.status}</Badge>} {result?.contentType && <span class="muted">{result.contentType}</span>}
      </h3>
      {error && <div class="notice bad">{error}</div>}
      {result && result.body instanceof Blob && (
        <p>
          Binary answer, {result.body.size} bytes.{" "}
          <button type="button" onClick={async () => download(`${base}${await extensionFor(result.body as Blob, result.contentType)}`, result.body as Blob)}>Download</button>
        </p>
      )}
      {result && !(result.body instanceof Blob) && (
        <>
          <p><button type="button" onClick={() => download(`${base}${typeof result.body === "string" ? ".txt" : ".json"}`, typeof result.body === "string" ? result.body : JSON.stringify(result.body, null, 2), result.contentType || "text/plain")}>Download</button></p>
          {typeof result.body === "string" ? <pre class="json">{result.body || "(empty)"}</pre> : <JsonView value={result.body} />}
        </>
      )}
    </section>
  );
}

function buildOptions(endpoint: Endpoint, query: string, accept: string, body: string, file: File | null, field: string) {
  const options: { query: Query; accept: string; body?: unknown; contentType?: string } = { query: parseQuery(query), accept };
  if (endpoint.request === "json" && body.trim()) {
    try {
      options.body = JSON.parse(body);
    } catch (error) {
      throw new Error(`The body is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
  } else if (endpoint.request === "text") {
    options.body = body;
    options.contentType = "text/plain; charset=utf-8";
  } else if (endpoint.request === "binary" && file) {
    options.body = file;
    options.contentType = endpoint.contentType;
  } else if (endpoint.request === "multipart" && file) {
    const form = new FormData();
    form.append(field.trim() || "file", file, file.name);
    options.body = form;
  }
  return options;
}

function toggle(set: Set<string>, id: string): Set<string> {
  const next = new Set(set);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** File extension from the content type, else from the first bytes (Dynatrace sends most binaries as octet-stream). */
async function extensionFor(blob: Blob, contentType: string): Promise<string> {
  if (/zip/i.test(contentType)) return ".zip";
  const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
  const starts = (...bytes: number[]) => bytes.every((b, i) => head[i] === b);
  if (starts(0x50, 0x4b)) return ".zip";
  if (starts(0x1f, 0x8b)) return ".tar.gz";
  if (starts(0x4d, 0x5a)) return ".exe";
  if (starts(0x23, 0x21)) return ".sh";
  return ".bin";
}
