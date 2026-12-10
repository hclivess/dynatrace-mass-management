import { useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import type { Dynatrace } from "../api/dynatrace";
import type { Outcome } from "../api/outcomes";
import { clientFor, useAppState, useCurrent } from "../store/state";
import type { Environment } from "../store/vault";
import { confirm, Dialog, showResults, useBusy } from "./feedback";

/**
 * "Copy to environments…" for objects that are not Settings 2.0 (dashboards, synthetic monitors):
 * pick target environments, choose whether same-name objects there are replaced or skipped, see a
 * preview, then one result list for every environment.
 */
export function CopyToEnvironments(props: {
  /** "dashboard(s)", "monitor(s)". */
  noun: string;
  names: string[];
  note?: ComponentChildren;
  onClose: () => void;
  copy: (target: Dynatrace, overwrite: boolean) => Promise<Outcome[]>;
}) {
  const { environments } = useAppState();
  const { env: source } = useCurrent()!;
  const targets = environments.filter((e) => e.id !== source.id);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [overwrite, setOverwrite] = useState(false);
  const [busy, run] = useBusy();

  const go = () =>
    run(async () => {
      const picked = targets.filter((e) => chosen.has(e.id));
      const into = picked.map((e) => e.name).join(", ");
      if (!(await confirm({
        title: `Copy ${props.names.length} ${props.noun} to ${picked.length} environment(s)?`,
        body: <p>The originals stay. {overwrite ? "Same-name objects in a target are replaced and keep their ID." : "Same-name objects in a target are left alone and reported as skipped."}</p>,
        preview: props.names.map((name) => ({ name, change: `→ ${into}` })),
        action: "Copy",
        danger: overwrite,
      }))) return;
      const outcomes: Outcome[] = [];
      for (const env of picked) outcomes.push(...(await copyInto(env, props.copy, overwrite)));
      props.onClose();
      showResults(`Copied from ${source.name}`, outcomes);
    });

  return (
    <Dialog title={`Copy ${props.names.length} ${props.noun} from ${source.name}`} onClose={props.onClose}>
      {targets.length === 0 ? (
        <p>Add another environment first.</p>
      ) : (
        <>
          <p>Copy to:</p>
          {targets.map((env) => (
            <label key={env.id} class="row" style={{ padding: "0.2rem 0" }}>
              <input type="checkbox" checked={chosen.has(env.id)} onChange={() => {
                const next = new Set(chosen);
                if (next.has(env.id)) next.delete(env.id);
                else next.add(env.id);
                setChosen(next);
              }} />
              {env.name}
            </label>
          ))}
          <label class="row" style={{ marginTop: "0.6rem" }}>
            <input type="checkbox" checked={overwrite} onChange={() => setOverwrite(!overwrite)} />
            Replace objects with the same name in the target
          </label>
          {props.note && <p class="muted">{props.note}</p>}
        </>
      )}
      <div class="actions">
        <button type="button" onClick={props.onClose}>Cancel</button>
        <button type="button" class="primary" disabled={busy || chosen.size === 0} onClick={go}>Copy</button>
      </div>
    </Dialog>
  );
}

async function copyInto(env: Environment, copy: (target: Dynatrace, overwrite: boolean) => Promise<Outcome[]>, overwrite: boolean): Promise<Outcome[]> {
  try {
    return (await copy(clientFor(env), overwrite)).map((o) => ({ ...o, name: `${env.name} · ${o.name}` }));
  } catch (error) {
    return [{ name: env.name, ok: false, detail: (error as Error).message }];
  }
}
