import { useMemo, useState } from "preact/hooks";
import { ENDPOINTS, type Endpoint } from "../api/catalog";
import { parseEnvironmentUrl, platformRootOf } from "../api/environment";
import { curlCommand, fillPath, parseQuery, pathParameters, platformTarget, type CurlInput } from "../api/explorer";
import { authorization, Http, type CallResult, type Query } from "../api/http";
import { clientFor, useAppState, useCurrent } from "../store/state";
import type { Environment } from "../store/vault";
import { confirm, download, JsonView, pickFile, useBusy } from "../ui/feedback";
import { Badge, PageHead } from "../ui/Page";
import { Table } from "../ui/Table";

/**
 * Every documented endpoint of the Environment API v1/v2, the Configuration API and the Platform
 * APIs (the catalogue in src/api/catalog.ts, built from docs/api/*.md), callable against one or
 * many environments, or copied as curl. The platform domain refuses browser calls from other sites,
 * so Platform calls go through scripts/platform-proxy.mjs on the user's machine.
 */

const PROXY_KEY = "dmm.platformProxy";
const DEFAULT_PROXY = "http://127.0.0.1:8790";

function savedProxy(): string {
  try {
    return localStorage.getItem(PROXY_KEY) || DEFAULT_PROXY;
  } catch {
    return DEFAULT_PROXY;
  }
}
export function Api() {
  const [chosen, setChosen] = useState<Endpoint | null>(null);
  return (
    <>
      <PageHead title="API explorer" />
      <p class="intro">
        All {ENDPOINTS.length} documented endpoints of the Environment API (v2 and v1), the Configuration API and the Platform APIs.
        Pick one, fill in its parameters and send it to one or several environments, or copy it as curl. The token needs the
        scope the row names. Platform calls need the local proxy (<code>npm run proxy</code>) and a platform token.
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
  const [formFields, setFormFields] = useState("");
  const [proxy, setProxy] = useState(savedProxy);
  const platform = endpoint.api === "Platform API";
  const [targets, setTargets] = useState<Set<string>>(new Set([current.id]));
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const [busy, run] = useBusy();

  const missing = names.filter((n) => !params[n]?.trim());
  const changes = endpoint.method !== "GET";

  const send = () =>
    run(async () => {
      const options = buildOptions(endpoint, query, accept, body, file, field, formFields);
      const path = fillPath(endpoint.path, params);
      const envs = environments.filter((e) => targets.has(e.id));
      if (changes && !(await confirm({ title: `${endpoint.method} ${path}`, body: `Send this ${endpoint.method} to ${envs.map((e) => e.name).join(", ")}?`, action: "Send", danger: endpoint.method === "DELETE" }))) return;
      setOutcomes([]);
      const done: Outcome[] = [];
      for (const env of envs) {
        try {
          done.push({ env, path, result: await (platform ? platformHttp(env, proxy) : clientFor(env).http).call(endpoint.method, path, options) });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          done.push({ env, path, error: platform && message.startsWith("Cannot reach") ? `Cannot reach the DMM platform proxy at ${proxy}. Start it on this machine with npm run proxy (see the README).` : message });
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
      {platform && (
        <div class="notice">
          Dynatrace's platform domain refuses calls from web pages on other sites, so DMM sends this through the proxy you run
          yourself: <code>npm run proxy</code> in a DMM checkout (Node.js only, listens on 127.0.0.1). Or copy the curl command below.
        </div>
      )}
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
          <>
            <label>
              Form field name for the file (see the docs page)
              <input value={field} onInput={(e) => setField(e.currentTarget.value)} />
            </label>
            <label>
              <span>Other form fields, one <code>name=value</code> per line (see the docs page)</span>
              <textarea aria-label="Other form fields" rows={3} style={{ fontFamily: "var(--mono)", minHeight: "4.5rem" }} value={formFields} onInput={(e) => setFormFields(e.currentTarget.value)} />
            </label>
          </>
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
        {platform && (
          <label>
            Platform proxy
            <input
              value={proxy}
              onInput={(e) => setProxy(e.currentTarget.value)}
              onChange={(e) => {
                try {
                  localStorage.setItem(PROXY_KEY, e.currentTarget.value.trim());
                } catch {
                  // Private mode: the setting lasts for this page only.
                }
              }}
            />
          </label>
        )}
        <p>
          <button type="submit" class="primary" disabled={busy || targets.size === 0 || missing.length > 0 || ((endpoint.request === "binary" || endpoint.request === "multipart") && !file)}>
            {busy ? "Sending…" : `Send to ${targets.size} environment${targets.size === 1 ? "" : "s"}`}
          </button>
        </p>
      </form>
      <CurlView endpoint={endpoint} envs={environments.filter((e) => targets.has(e.id))} params={params} query={query} accept={accept} body={body} file={file} field={field} formFields={formFields} />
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

/** Http for the Platform APIs of one environment, through the local proxy. */
function platformHttp(env: Environment, proxy: string): Http {
  const target = platformTarget(env, platformRootOf);
  if ("error" in target) throw new Error(target.error);
  return new Http(proxy.trim().replace(/\/+$/, ""), target.token, undefined, env.readOnly === true, { headers: { "X-DMM-Target": target.root } });
}

interface CurlProps {
  endpoint: Endpoint;
  envs: Environment[];
  params: Record<string, string>;
  query: string;
  accept: string;
  body: string;
  file: File | null;
  field: string;
  formFields: string;
}

/** The call as curl, per environment; tokens stay shell variables, never the real value. */
function CurlView(props: CurlProps) {
  const { endpoint } = props;
  const [copied, setCopied] = useState("");
  if (props.envs.length === 0) return null;
  const commands = props.envs.map((env) => {
    try {
      return { env, command: curlCommand(curlInput(props, env)) };
    } catch (error) {
      return { env, error: error instanceof Error ? error.message : String(error) };
    }
  });
  const variable = endpoint.api === "Platform API" ? "DT_PLATFORM_TOKEN" : "DT_API_TOKEN";
  return (
    <details class="api-curl">
      <summary>Copy as curl</summary>
      <p class="muted">
        Set the token first, e.g. <code>read -rs {variable}</code>; the command never contains it.
      </p>
      {commands.map((c) => (
        <div key={c.env.id}>
          <h4>
            {c.env.name}{" "}
            {"command" in c && (
              <button type="button" onClick={() => void navigator.clipboard.writeText(c.command ?? "").then(() => setCopied(c.env.id))}>
                {copied === c.env.id ? "Copied" : "Copy"}
              </button>
            )}
          </h4>
          {"command" in c ? <pre class="json">{c.command}</pre> : <div class="notice bad">{c.error}</div>}
        </div>
      ))}
    </details>
  );
}

function curlInput(props: CurlProps, env: Environment): CurlInput {
  const { endpoint } = props;
  const platform = endpoint.api === "Platform API";
  let root: string;
  let auth: string;
  if (platform) {
    const target = platformTarget(env, platformRootOf);
    if ("error" in target) throw new Error(target.error);
    root = target.root;
    auth = "Bearer $DT_PLATFORM_TOKEN";
  } else {
    root = parseEnvironmentUrl(env.url).apiRoot;
    auth = `${authorization(env.token).split(" ")[0]} $DT_API_TOKEN`;
  }
  const url = new Http(root, "", undefined).url(fillPath(endpoint.path, props.params), parseQuery(props.query));
  const input: CurlInput = { method: endpoint.method, url, authorization: auth, accept: props.accept };
  const fileName = props.file?.name ?? "FILE";
  if (endpoint.request === "json" && props.body.trim()) input.body = { kind: "json", text: props.body, contentType: "application/json" };
  else if (endpoint.request === "text") input.body = { kind: "text", text: props.body, contentType: "text/plain; charset=utf-8" };
  else if (endpoint.request === "binary") input.body = { kind: "binary", fileName, contentType: endpoint.contentType ?? "application/octet-stream" };
  else if (endpoint.request === "multipart") input.body = { kind: "multipart", field: props.field.trim() || "file", fileName, fields: formFieldsOf(props.formFields) };
  return input;
}

function formFieldsOf(text: string): Record<string, string> {
  return Object.fromEntries(Object.entries(parseQuery(text)).map(([k, v]) => [k, String(v ?? "")]));
}

function buildOptions(endpoint: Endpoint, query: string, accept: string, body: string, file: File | null, field: string, formFields: string) {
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
    for (const [name, value] of Object.entries(formFieldsOf(formFields))) form.append(name, value);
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
