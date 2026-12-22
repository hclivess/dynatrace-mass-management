/**
 * The transport every API call goes through: one environment, one token, fetch with a timeout,
 * Dynatrace's rate-limit headers honoured, and errors turned into sentences a person can act on.
 */

import { limiter } from "./limiter";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export type Query = Record<string, string | number | boolean | undefined | null>;

export interface RequestOptions {
  query?: Query;
  /** Sent as JSON, or as-is when it is a Blob (an extension zip). */
  body?: unknown;
  signal?: AbortSignal;
  /** Accept header; defaults to JSON. */
  accept?: string;
  /** Content-Type for a string body sent as-is (metric lines, log text); without it a string is JSON. */
  contentType?: string;
}

/** What any endpoint answered: parsed JSON, text (CSV, plain), or a Blob for binaries. */
export interface CallResult {
  status: number;
  contentType: string;
  body: unknown;
}

export interface Page<T> {
  items: T[];
  totalCount?: number;
}

const TIMEOUT_MS = 30_000;
const MAX_RETRIES = 3;
/** Never let a runaway pagination loop download a whole tenant. */
export const MAX_PAGES = 200;
/** Requests under way at once per host. The rest wait here, where their timeout has not started yet. */
const PARALLEL = 6;
const limits = new Map<string, ReturnType<typeof limiter>>();

/** Shared by host, not by `Http`: platform calls make a new `Http` each time. */
function limitFor(host: string): ReturnType<typeof limiter> {
  let limit = limits.get(host);
  if (!limit) limits.set(host, (limit = limiter(PARALLEL)));
  return limit;
}

export class Http {
  constructor(
    readonly apiRoot: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
    readonly readOnly = false,
    /** Platform calls: always Bearer (OAuth tokens have no dt0s prefix), plus the proxy's target header. */
    private readonly platform?: { headers: Record<string, string>; query?: Query },
  ) {}

  url(path: string, query?: Query): string {
    const url = new URL(this.apiRoot + path);
    for (const [key, value] of Object.entries({ ...this.platform?.query, ...query })) {
      if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
    }
    return url.toString();
  }

  async request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    return parse<T>(await this.send(method, path, options), method, path);
  }

  /** A binary GET (an extension zip): errors are explained like any other call. */
  async download(path: string, query?: Query, signal?: AbortSignal): Promise<Blob> {
    const response = await this.send("GET", path, { query, signal, accept: "application/octet-stream" });
    if (!response.ok) return parse<never>(response, "GET", path);
    return response.blob();
  }

  /** Any endpoint, any payload: the API page. Errors throw ApiError like every other call. */
  async call(method: string, path: string, options: RequestOptions = {}): Promise<CallResult> {
    const response = await this.send(method, path, options);
    if (!response.ok) return parse<never>(response, method, path);
    const contentType = response.headers.get("Content-Type") ?? "";
    if (isText(contentType) || (!contentType && options.accept !== "application/octet-stream")) {
      const text = await response.text();
      let body: unknown = text;
      if (/json/i.test(contentType) && text) {
        try {
          body = JSON.parse(text);
        } catch {
          body = text;
        }
      }
      return { status: response.status, contentType, body };
    }
    return { status: response.status, contentType, body: await response.blob() };
  }

  private async send(method: string, path: string, options: RequestOptions): Promise<Response> {
    const url = this.url(path, options.query);
    if (this.readOnly && method !== "GET" && !path.endsWith("/apiTokens/lookup")) {
      throw new ApiError("This is the public read-only demo, so changes are switched off. Add your own environment to make changes.", 0);
    }
    // A rate-limited call keeps its place while it waits, so the queue slows down with it.
    return limitFor(new URL(url).host)(() => this.sendNow(url, method, options));
  }

  private async sendNow(url: string, method: string, options: RequestOptions): Promise<Response> {
    options.signal?.throwIfAborted();
    for (let attempt = 0; ; attempt++) {
      const timeout = AbortSignal.timeout(TIMEOUT_MS);
      const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          method,
          signal,
          headers: {
            ...this.platform?.headers,
            Authorization: this.platform ? `Bearer ${this.token}` : authorization(this.token),
            Accept: options.accept ?? "application/json",
            ...(options.body === undefined || options.body instanceof FormData ? {} : { "Content-Type": contentTypeOf(options) }),
          },
          body: options.body === undefined ? undefined : options.body instanceof Blob || options.body instanceof FormData || isRawText(options) ? (options.body as BodyInit) : JSON.stringify(options.body),
        });
      } catch (error) {
        if (options.signal?.aborted) throw error;
        if (timeout.aborted) throw new ApiError(`No answer from ${new URL(url).host} within 30 s.`, 0);
        throw new ApiError(
          `Cannot reach ${new URL(url).host}. Ad and privacy blockers often block Dynatrace domains (they carry Dynatrace's own tracking beacons): allow ${new URL(url).host} for this site, or check the URL and your network.`,
          0,
        );
      }

      if (response.status === 429 && attempt < MAX_RETRIES) {
        await sleep(retryDelay(response, attempt), options.signal);
        continue;
      }
      return response;
    }
  }

  get<T>(path: string, query?: Query, signal?: AbortSignal): Promise<T> {
    return this.request<T>("GET", path, { query, signal });
  }

  post<T>(path: string, body?: unknown, query?: Query): Promise<T> {
    return this.request<T>("POST", path, { body, query });
  }

  put<T>(path: string, body?: unknown, query?: Query): Promise<T> {
    return this.request<T>("PUT", path, { body, query });
  }

  delete<T = void>(path: string, query?: Query): Promise<T> {
    return this.request<T>("DELETE", path, { query });
  }

  /**
   * Follows `nextPageKey`. Dynatrace rejects a follow-up request that repeats the original
   * filters, so every page after the first carries the key and nothing else.
   */
  async paginate<T>(path: string, itemsKey: string, query: Query = {}, signal?: AbortSignal, limit = Infinity): Promise<Page<T> & { truncated: boolean }> {
    const items: T[] = [];
    let page = await this.get<Record<string, unknown>>(path, query, signal);
    const totalCount = typeof page.totalCount === "number" ? page.totalCount : undefined;
    for (let n = 1; ; n++) {
      const chunk = page[itemsKey];
      if (Array.isArray(chunk)) items.push(...(chunk as T[]));
      const next = page.nextPageKey;
      if (typeof next !== "string" || !next) break;
      if (items.length >= limit || n >= MAX_PAGES) return { items: items.slice(0, limit), totalCount, truncated: true };
      page = await this.get<Record<string, unknown>>(path, { nextPageKey: next }, signal);
    }
    return { items, totalCount, truncated: false };
  }
}

/**
 * Classic access tokens (dt0c01.…) use the Api-Token scheme; platform tokens (dt0s16.…), which
 * Dynatrace is moving everyone to, are bearer tokens. The classic Environment API takes both.
 */
export function authorization(token: string): string {
  return isPlatformToken(token) ? `Bearer ${token}` : `Api-Token ${token}`;
}

export function isPlatformToken(token: string): boolean {
  return /^dt0s\d{2}\./.test(token.trim());
}

function isRawText(options: RequestOptions): boolean {
  return typeof options.body === "string" && options.contentType !== undefined;
}

function contentTypeOf(options: RequestOptions): string {
  if (options.body instanceof Blob) return options.contentType ?? "application/octet-stream";
  return isRawText(options) ? options.contentType! : "application/json; charset=utf-8";
}

function isText(contentType: string): boolean {
  return /json|text\/|csv|xml|javascript/i.test(contentType);
}

async function parse<T>(response: Response, method: string, path: string): Promise<T> {
  const text = await response.text();
  let body: unknown = undefined;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  if (response.ok) return body as T;
  throw new ApiError(describe(response.status, body, method, path), response.status, body);
}

export function describe(status: number, body: unknown, method: string, path: string): string {
  const detail = errorDetail(body);
  const what = `${method} ${path.split("?")[0]}`;
  switch (status) {
    case 401:
      return `The token was rejected (401). It may be expired, revoked, or for a different environment.${detail ? ` ${detail}` : ""}`;
    case 403:
      return `The token lacks a permission this needs (403, ${what}).${detail ? ` ${detail}` : ""}`;
    case 404:
      return `Not found (404, ${what}).${detail ? ` ${detail}` : ""}`;
    case 429:
      return "Dynatrace is rate-limiting this token (429). Wait a minute and try again.";
    default:
      return `${what} failed with ${status}.${detail ? ` ${detail}` : ""}`;
  }
}

function errorDetail(body: unknown): string {
  if (!body || typeof body !== "object") return typeof body === "string" ? body.slice(0, 300) : "";
  const error = (body as { error?: unknown }).error;
  if (!error || typeof error !== "object") return "";
  const { message, constraintViolations } = error as {
    message?: string;
    constraintViolations?: { path?: string; message?: string }[];
  };
  const violations = (constraintViolations ?? [])
    .map((v) => (v.path ? `${v.path}: ${v.message}` : v.message))
    .filter(Boolean);
  return [message, ...violations].filter(Boolean).join(" · ");
}

/** Dynatrace sends Retry-After (seconds) or X-RateLimit-Reset (microseconds since epoch). */
export function retryDelay(response: Pick<Response, "headers">, attempt: number): number {
  const retryAfter = Number(response.headers.get("Retry-After"));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return Math.min(retryAfter * 1000, 60_000);
  const reset = Number(response.headers.get("X-RateLimit-Reset"));
  if (Number.isFinite(reset) && reset > 0) {
    const wait = reset / 1000 - Date.now();
    if (wait > 0) return Math.min(wait, 60_000);
  }
  return 1000 * 2 ** attempt;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });
}
