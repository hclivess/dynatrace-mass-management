/** Pure helpers for the API explorer page (kept apart from the page so tests need no browser state). */
import type { Query } from "./http";

/** {id} names in a documented path, in order. */
export function pathParameters(path: string): string[] {
  return [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1] ?? "");
}

/** The path with each {name} replaced by its URL-encoded value. */
export function fillPath(path: string, values: Record<string, string>): string {
  return path.replace(/\{([^}]+)\}/g, (_, name: string) => encodeURIComponent((values[name] ?? "").trim()));
}

/** name=value lines → query. Dynatrace takes lists comma-separated, so a repeated name is refused. */
export function parseQuery(text: string): Query {
  const query: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const at = trimmed.indexOf("=");
    if (at < 1) throw new Error(`Query line "${trimmed}" needs the form name=value.`);
    const name = trimmed.slice(0, at).trim();
    if (name in query) throw new Error(`Query parameter "${name}" appears twice: give one line with the values comma-separated.`);
    query[name] = trimmed.slice(at + 1).trim();
  }
  return query;
}

/** Where a Platform call for one environment goes, or why it cannot. */
export type PlatformTarget = { root: string; token: string } | { error: string };

/** The Platform root and bearer token of an environment (its platform token, or its main token when that is one). */
export function platformTarget(env: { url: string; token: string; platformUrl?: string; platformToken?: string }, rootOf: (env: { url: string; platformUrl?: string }) => string | undefined): PlatformTarget {
  let root: string | undefined;
  try {
    root = rootOf(env);
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  if (!root) return { error: "No platform URL: Managed has none; for other domains enter it under Environments → Platform APIs." };
  const token = env.platformToken?.trim() || (/^dt0s\d{2}\./.test(env.token.trim()) ? env.token.trim() : "");
  if (!token) return { error: "Platform APIs take a platform token (dt0s16.…) or an OAuth bearer token, not a classic API token: add one under Environments → Platform APIs." };
  return { root, token };
}

export interface CurlInput {
  method: string;
  /** Full URL with query. */
  url: string;
  /** Header value with the token left as a shell variable, e.g. "Bearer $DT_PLATFORM_TOKEN". */
  authorization: string;
  accept: string;
  body?: { kind: "json" | "text"; text: string; contentType: string } | { kind: "binary"; fileName: string; contentType: string } | { kind: "multipart"; field: string; fileName: string; fields: Record<string, string> };
}

/** POSIX shell single-quoting. */
export function shellQuote(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

/** A curl command for one call; the token stays a shell variable so the command can be shared. */
export function curlCommand(input: CurlInput): string {
  const lines = [`curl -sS -X ${input.method} ${shellQuote(input.url)}`, `-H "Authorization: ${input.authorization}"`, `-H ${shellQuote(`Accept: ${input.accept}`)}`];
  const body = input.body;
  let heredoc = "";
  if (body?.kind === "json" || body?.kind === "text") {
    lines.push(`-H ${shellQuote(`Content-Type: ${body.contentType}`)}`, "--data-binary @-");
    let marker = "DMM_BODY";
    while (body.text.split("\n").includes(marker)) marker += "_";
    heredoc = ` <<'${marker}'\n${body.text}\n${marker}`;
  } else if (body?.kind === "binary") {
    lines.push(`-H ${shellQuote(`Content-Type: ${body.contentType}`)}`, `--data-binary @${shellQuote(body.fileName)}`);
  } else if (body?.kind === "multipart") {
    for (const [name, value] of Object.entries(body.fields)) lines.push(`--form-string ${shellQuote(`${name}=${value}`)}`);
    lines.push(`-F ${shellQuote(`${body.field}=@${body.fileName}`)}`);
  }
  return lines.join(" \\\n  ") + heredoc;
}
