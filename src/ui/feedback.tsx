import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Outcome } from "../api/outcomes";

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

interface Toast {
  id: number;
  kind: "ok" | "error";
  text: string;
}

let toasts: Toast[] = [];
let nextToast = 1;
const toastListeners = new Set<() => void>();

export function notify(text: string, kind: Toast["kind"] = "ok"): void {
  const toast = { id: nextToast++, kind, text };
  toasts = [...toasts, toast];
  toastListeners.forEach((l) => l());
  setTimeout(() => dismiss(toast.id), kind === "error" ? 12_000 : 5_000);
}

export function notifyError(error: unknown): void {
  notify(error instanceof Error ? error.message : String(error), "error");
}

function dismiss(id: number): void {
  toasts = toasts.filter((t) => t.id !== id);
  toastListeners.forEach((l) => l());
}

export function Toasts() {
  const [, force] = useState(0);
  useEffect(() => {
    const listener = () => force((n) => n + 1);
    toastListeners.add(listener);
    // A toast raised while the app was mounting (before this listener existed) still shows.
    listener();
    return () => void toastListeners.delete(listener);
  }, []);
  return (
    <div class="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} class={`toast toast-${t.kind}`}>
          <span>{t.text}</span>
          <button type="button" class="link" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
            ×
          </button>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------

export function Dialog(props: { title: string; onClose: () => void; children: ComponentChildren; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} aria-label={props.title} class={props.wide ? "wide" : ""} onClose={props.onClose} onCancel={props.onClose}>
      <header>
        <h2>{props.title}</h2>
        <button type="button" class="link" aria-label="Close" onClick={props.onClose}>
          ×
        </button>
      </header>
      <div class="dialog-body">{props.children}</div>
    </dialog>
  );
}

interface ConfirmRequest {
  title: string;
  body?: ComponentChildren;
  /** What the action changes, one row per object: shown before anything is written. */
  preview?: PreviewItem[];
  action: string;
  danger?: boolean;
  resolve: (ok: boolean) => void;
}

/** One object a change touches: its name, and what happens to it ("enabled → disabled"). */
export interface PreviewItem {
  name: string;
  change?: string;
}

let pendingConfirm: ConfirmRequest | null = null;
const confirmListeners = new Set<() => void>();

/**
 * Promise-based confirmation before every change: `if (!(await confirm({...}))) return;`. Pass
 * `preview` so the person sees each object and what happens to it before anything is written.
 */
export function confirm(request: Omit<ConfirmRequest, "resolve">): Promise<boolean> {
  return new Promise((resolve) => {
    pendingConfirm = { ...request, resolve };
    confirmListeners.forEach((l) => l());
  });
}

export function ConfirmHost() {
  const [, force] = useState(0);
  useEffect(() => {
    const listener = () => force((n) => n + 1);
    confirmListeners.add(listener);
    listener();
    return () => void confirmListeners.delete(listener);
  }, []);
  if (!pendingConfirm) return null;
  const request = pendingConfirm;
  const close = (ok: boolean) => {
    pendingConfirm = null;
    confirmListeners.forEach((l) => l());
    request.resolve(ok);
  };
  return (
    <Dialog title={request.title} onClose={() => close(false)}>
      {request.body && <div class="confirm-body">{request.body}</div>}
      {request.preview && <Preview items={request.preview} />}
      <div class="actions">
        <button type="button" onClick={() => close(false)}>
          Cancel
        </button>
        <button type="button" class={request.danger ? "danger" : "primary"} onClick={() => close(true)}>
          {request.action}
        </button>
      </div>
    </Dialog>
  );
}

/** The list of objects a change touches, scrollable when long. */
export function Preview({ items, head }: { items: PreviewItem[]; head?: string }) {
  const changes = items.some((i) => i.change);
  return (
    <div class="preview" aria-label="Preview of the change">
      <div class="preview-head">{head ?? `${items.length} ${items.length === 1 ? "object" : "objects"} affected`}</div>
      <div class="preview-scroll">
        <table>
          <tbody>
            {items.map((item, i) => (
              <tr key={i}>
                <td>{item.name}</td>
                {changes && <td class="muted">{item.change ?? ""}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Results: what the API answered, object by object
// ---------------------------------------------------------------------------

interface ResultsRequest {
  title: string;
  outcomes: Outcome[];
  note?: ComponentChildren;
}

let pendingResults: ResultsRequest | null = null;
const resultsListeners = new Set<() => void>();

/**
 * Shows what the API answered after a change: one row per object, OK or the API's error message,
 * and the raw responses on request. Also raises a short toast with the counts.
 */
export function showResults(title: string, outcomes: Outcome[], note?: ComponentChildren): void {
  const failed = outcomes.filter((o) => !o.ok).length;
  notify(failed ? `${title}: ${outcomes.length - failed} OK, ${failed} failed.` : `${title}: ${outcomes.length} OK.`, failed ? "error" : "ok");
  pendingResults = { title, outcomes, note };
  resultsListeners.forEach((l) => l());
}

export function ResultsHost() {
  const [, force] = useState(0);
  useEffect(() => {
    const listener = () => force((n) => n + 1);
    resultsListeners.add(listener);
    listener();
    return () => void resultsListeners.delete(listener);
  }, []);
  if (!pendingResults) return null;
  const { title, outcomes, note } = pendingResults;
  const close = () => {
    pendingResults = null;
    resultsListeners.forEach((l) => l());
  };
  const failed = outcomes.filter((o) => !o.ok).length;
  // Failures first: they are what the person has to act on.
  const rows = [...outcomes.filter((o) => !o.ok), ...outcomes.filter((o) => o.ok)];
  return (
    <Dialog wide title={title} onClose={close}>
      <p class={failed ? "notice bad" : "notice good"} role="status">
        {failed ? `${outcomes.length - failed} of ${outcomes.length} OK, ${failed} failed.` : `All ${outcomes.length} OK.`}
      </p>
      {note && <div class="confirm-body">{note}</div>}
      <div class="preview" aria-label="API responses">
        <div class="preview-head">API response per object</div>
        <div class="preview-scroll">
          <table>
            <tbody>
              {rows.map((o, i) => (
                <tr key={i}>
                  <td>{o.name}</td>
                  <td><span class={`badge ${o.ok ? "ok" : "bad"}`}>{o.ok ? "OK" : "Failed"}</span></td>
                  <td class={o.ok ? "muted" : ""}>{o.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {outcomes.some((o) => o.response !== undefined) && (
        <details>
          <summary>Raw API responses</summary>
          <JsonView value={rows.map((o) => ({ object: o.name, response: o.response }))} />
        </details>
      )}
      <div class="actions">
        <button type="button" onClick={() => download(`results-${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}.json`, JSON.stringify(outcomes, null, 2))}>Download</button>
        <button type="button" class="primary" onClick={close}>Close</button>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------------

export function ErrorBox({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  return (
    <div class="error-box" role="alert">
      <p>{error.message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Loading({ what = "Loading" }: { what?: string }) {
  return (
    <p class="loading" aria-busy="true">
      {what}…
    </p>
  );
}

export function JsonView({ value }: { value: unknown }) {
  return <pre class="json">{JSON.stringify(value, null, 2)}</pre>;
}

export function download(filename: string, content: string | Blob, type = "application/json"): void {
  const url = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Lets the person pick a binary file (an extension zip); null when they cancel. */
export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.click();
  });
}

export function readFile(accept = ".json,application/json"): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      file.text().then(resolve, () => resolve(null));
    };
    input.click();
  });
}

/** Like readFile, but the picker allows several files; resolves to their texts (empty if cancelled). */
export function readFiles(accept = ".json,application/json"): Promise<string[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = true;
    input.onchange = () => {
      const files = [...(input.files ?? [])];
      Promise.all(files.map((f) => f.text())).then(resolve, () => resolve([]));
    };
    input.click();
  });
}

/** Runs async work while disabling the trigger, and reports failures as a toast. */
export function useBusy(): [boolean, (work: () => Promise<void>) => Promise<void>] {
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      notifyError(error);
    } finally {
      setBusy(false);
    }
  };
  return [busy, run];
}
