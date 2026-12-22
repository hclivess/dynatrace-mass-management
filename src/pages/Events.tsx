import { useState } from "preact/hooks";
import type { DtEvent } from "../api/types";
import { useCurrent } from "../store/state";
import { attempt } from "../api/outcomes";
import { confirm, Dialog, showResults, useBusy, type PreviewItem } from "../ui/feedback";
import { useAsync } from "../ui/hooks";
import { Async, ListLimit, PageHead, RangeSelect, time } from "../ui/Page";
import { Table, type Column } from "../ui/Table";

const INGEST_TYPES = ["CUSTOM_DEPLOYMENT", "CUSTOM_ANNOTATION", "CUSTOM_CONFIGURATION", "CUSTOM_INFO", "MARKED_FOR_TERMINATION", "AVAILABILITY_EVENT", "ERROR_EVENT", "PERFORMANCE_EVENT", "RESOURCE_CONTENTION_EVENT", "CUSTOM_ALERT"];

export function Events() {
  const { client } = useCurrent()!;
  const [from, setFrom] = useState("now-24h");
  const [selector, setSelector] = useState("");
  const [applied, setApplied] = useState("");
  const [ingesting, setIngesting] = useState(false);
  const state = useAsync((signal) => client.events({ from, eventSelector: applied || undefined }, signal), [client, from, applied]);

  const columns: Column<DtEvent>[] = [
    { key: "type", label: "Type", value: (e) => e.eventType },
    { key: "title", label: "Title", value: (e) => e.title, wrap: true },
    { key: "entity", label: "Entity", value: (e) => e.entityId?.name ?? "" },
    { key: "status", label: "Status", value: (e) => e.status ?? "" },
    { key: "start", label: "Start", value: (e) => e.startTime, render: (e) => time(e.startTime) },
  ];

  return (
    <>
      <PageHead title="Events" reload={state.reload} loading={state.loading}>
        <button type="button" class="primary" onClick={() => setIngesting(true)}>
          Send event…
        </button>
        <RangeSelect value={from} onChange={setFrom} />
      </PageHead>
      <form class="inline" style={{ marginBottom: "0.8rem" }} onSubmit={(e) => { e.preventDefault(); setApplied(selector.trim()); }}>
        <input style={{ flex: 1 }} placeholder='Event selector, e.g. eventType("CUSTOM_DEPLOYMENT")' value={selector} onInput={(e) => setSelector(e.currentTarget.value)} />
        <button type="submit">Apply</button>
      </form>
      <Async state={state} what="Loading events">
        {(events) => <><ListLimit rows={events} /><Table name="events" rows={events} columns={columns} rowKey={(e) => e.eventId} empty="No events in this range." /></>}
      </Async>
      {ingesting && <IngestDialog onClose={() => setIngesting(false)} onSent={state.reload} />}
    </>
  );
}

function IngestDialog(props: { onClose: () => void; onSent: () => void }) {
  const { client } = useCurrent()!;
  const [eventType, setType] = useState("CUSTOM_DEPLOYMENT");
  const [title, setTitle] = useState("");
  const [entitySelector, setSelector] = useState('type("HOST"),tag("env:prod")');
  const [properties, setProperties] = useState("");
  const [busy, run] = useBusy();

  return (
    <Dialog title="Send an event" onClose={props.onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            const props_ = Object.fromEntries(
              properties.split("\n").map((l) => l.split("=")).filter((p) => p.length >= 2 && p[0]!.trim()).map(([k, ...v]) => [k!.trim(), v.join("=").trim()]),
            );
            // The entities the selector matches now, so nobody sends an event to the wrong hosts.
            const selector = entitySelector.trim();
            let targets: PreviewItem[] = [{ name: "The whole environment", change: "no entity selector" }];
            if (selector) {
              try {
                targets = (await client.entities(selector)).map((en) => ({ name: en.displayName, change: en.entityId }));
              } catch (err) {
                targets = [{ name: selector, change: `could not list the entities: ${(err as Error).message}` }];
              }
            }
            const extra = Object.entries(props_).map(([k, v]) => `${k}=${v}`).join(", ");
            if (!(await confirm({ title: `Send ${eventType} “${title}”?`, body: <p>{extra ? `Properties: ${extra}` : "No properties."}{selector && !targets.length && " The selector matches no entity (seen in the last 72 hours)."}</p>, preview: targets, action: "Send" }))) return;
            const event = { eventType, title, entitySelector: selector || undefined, properties: props_ };
            showResults("Event sent", await attempt([event], (ev) => `${ev.eventType} “${ev.title}”`, (ev) => client.ingestEvent(ev), (r) => {
              const answer = r as { reportCount?: number; eventIngestResults?: { status: string }[] };
              const statuses = [...new Set((answer.eventIngestResults ?? []).map((x) => x.status))].join(", ");
              return `Dynatrace accepted it for ${answer.reportCount ?? "?"} entit${answer.reportCount === 1 ? "y" : "ies"}${statuses ? ` (status ${statuses})` : ""}`;
            }));
            props.onSent();
            props.onClose();
          });
        }}
      >
        <label class="field"><span>Type</span>
          <select value={eventType} onChange={(e) => setType(e.currentTarget.value)}>
            {INGEST_TYPES.map((t) => <option key={t}>{t}</option>)}
          </select>
        </label>
        <label class="field"><span>Title</span><input required value={title} onInput={(e) => setTitle(e.currentTarget.value)} placeholder="Release 4.2 to production" /></label>
        <label class="field"><span>Entity selector</span><input value={entitySelector} onInput={(e) => setSelector(e.currentTarget.value)} /><small>Empty sends an environment-wide event.</small></label>
        <label class="field"><span>Properties (one key=value per line)</span><textarea value={properties} onInput={(e) => setProperties(e.currentTarget.value)} placeholder={"dt.event.deployment.version=4.2\ndt.event.deployment.release_stage=production"} /></label>
        <div class="actions">
          <button type="button" onClick={props.onClose}>Cancel</button>
          <button type="submit" class="primary" disabled={busy || !title}>{busy ? "Sending…" : "Send"}</button>
        </div>
      </form>
    </Dialog>
  );
}
