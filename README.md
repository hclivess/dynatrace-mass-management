# DMM — Dynatrace Mass Management

Manage many Dynatrace environments from one browser tab. Nothing to install, no server: open the page, paste a token, go.

**[Open DMM →](https://hclivess.github.io/dynatrace-mass-management/)**

Try it without a Dynatrace account:

- **[Live on the Dynatrace Playground →](https://hclivess.github.io/dynatrace-mass-management/#/try/playground)** real hosts, problems, SLOs and metrics from Dynatrace's public demo environment, read-only.
- **[With sample data →](https://hclivess.github.io/dynatrace-mass-management/#/try/sample)** three invented environments answered inside the page; every feature works, including bulk changes.

![Hosts page with a host group selected for a bulk action](docs/thumb.png)

![Overview, disabling monitoring on a host group, copying auto-tags to two environments, a metric chart, and a DQL query on two environments through the API explorer](docs/demo.gif)

*Screens recorded against the bundled mock Dynatrace (`mock/`, invented data). DMM is an independent open-source tool, not affiliated with or endorsed by Dynatrace.*

## What it does

1. **Every environment side by side.** Hosts, open problems, critical vulnerabilities, offline ActiveGates and failing SLOs across all your tenants, each figure fetched on its own so one missing scope costs one cell.
2. **Bulk changes the Dynatrace UI makes tedious.** Filter, select all, act:
   - enable or disable OneAgent monitoring, or switch monitoring mode, on hundreds of hosts in one batch;
   - pick hosts from a pasted list or a CSV file (names, short names, FQDNs, IP addresses or entity IDs; in a table, DMM finds the column that holds the hosts and skips the header row);
   - add or remove tags on any entity selector;
   - turn process group availability alerting on or off for many process groups at once;
   - change one field on many Settings 2.0 objects (a delay in every alerting profile's rules, a name prefix, a flag), set to a value or by find and replace;
   - put selected hosts into a maintenance window; end, extend, enable, disable or delete maintenance windows, and clear out the expired ones; list every entity in maintenance now or later, or look up a pasted list;
   - enable or disable synthetic monitors, change how often they run, add or remove their tags and locations, turn their outage alerting on or off;
   - move Extensions 2.0 monitoring configurations to another version or another ActiveGate group;
   - give dashboards a new owner;
   - close problems (and export up to 90 days of them), mute vulnerabilities, enable, disable or delete API tokens and change their scopes.
3. **Copy configuration between environments.** Pick any Settings 2.0 schema (auto-tags, maintenance windows, management zones, alerting profiles, notifications, metric events, …), select objects, choose target environments. Each target validates first, existing names are skipped, and failures are reported per object.
4. **Export everything.** Every table exports to CSV or JSON; all Settings 2.0 objects of an environment back up to one file and restore from it; settings, dashboards and request naming rules export and import as JSON; Extensions 2.0 zips download exactly as uploaded (signature included) and upload after Dynatrace validates them.
5. **See before, check after.** Every change shows a preview of what it will touch and asks first. Afterwards a result window lists what the API answered for each object, with the raw responses to read or download.
6. **Find anything.** Press Ctrl+K (⌘K) or `/` and type what you want to do ("monitoring mode", "csv", "maintenance"); search covers pages, actions, settings types and DQL queries.
7. **Workflows.** List the AutomationEngine workflows of an environment with their last run; run them, activate or deactivate them, export and import them as JSON, copy them to other environments (existing titles skipped, copies arrive deactivated) or move them to the trash. Change their owner or visibility in bulk, and see everyone's in Workflow admin mode. Below, the executions of a time range, with state, duration and the reason a run failed; running ones can be cancelled. Needs the local proxy (see [Platform APIs](#platform-apis)) and a platform token with `automation:workflows:read`, `automation:workflows:write` and `automation:workflows:run`.
8. **Look around.** Metric explorer with charts, entity queries, events (and sending deployment events), logs, releases, SLOs, extensions, network zones, audit log.
9. **Every other endpoint: the API explorer.** All 1305 documented endpoints: 667 of the Environment API v2 and v1 and the Configuration API, and 638 of the Platform APIs (Grail/DQL, Documents, Automation, App Engine, SLOs, …), filterable by section, path, purpose and scope. Pick one, fill in its parameters and body (JSON, text, a file, or multipart), and send it to one or several environments at once. JSON and CSV answers show and download; installers and zips download as files. Changes ask first, and the read-only demo stays read-only. Every call can also be copied as a curl command, with the token left as a shell variable. Platform calls go through a small local proxy (see [Platform APIs](#platform-apis)). The list is generated from the docs tables in `docs/api/` (`node scripts/build-catalog.mjs`), which were read off docs.dynatrace.com page by page; a test fails if the two drift apart or if a path DMM calls is missing.

All requests go **directly from your browser to Dynatrace**. There is no DMM server; the page is static files on GitHub Pages.

## Open it

- **Hosted:** <https://hclivess.github.io/dynatrace-mass-management/>
- **One file, offline:** download `dmm-<version>.html` from the [latest release](https://github.com/hclivess/dynatrace-mass-management/releases/latest) and double-click it. That file is the whole app.
- **Offline / self-hosted:** download `dynatrace-mass-management-<version>-web.zip` from the [latest release](https://github.com/hclivess/dynatrace-mass-management/releases/latest), unzip, and **double-click `index.html`**. The whole app is that one file (under 1 MB): copy it anywhere, mail it, put it on a share or a web server. The release zip has no demo token in it; bring your own token, or use the sample data.
- **From source:** `npm ci && npm run dev`

Then **Environments → Add environment**: the tenant ID or any URL you copy from Dynatrace, and a token.

| You paste | DMM calls |
|---|---|
| `abc12345` | `https://abc12345.live.dynatrace.com` |
| `https://abc12345.apps.dynatrace.com/ui/…` | `https://abc12345.live.dynatrace.com` |
| `https://dynatrace.example.com/e/<env-id>/#…` (Managed) | `https://dynatrace.example.com/e/<env-id>` |

## Tokens

Both kinds work:

- **Classic access token** (`dt0c01.…`), created under *Access tokens* in each environment. Include `apiTokens.read` and DMM shows which other scopes are missing.
- **Personal access token** (also `dt0c01.…`), which any user can create for themselves. Dynatrace offers these only the API v2 scopes: no `ReadConfig`, `WriteConfig`, `auditLogs.read`, `logs.read` or synthetic scopes, however many boxes you tick. With one, Dashboards, Request naming, Log search, Audit log and Synthetic monitors are greyed out in the menu and say why; everything else works.
- **Platform token** (`dt0s16.…`), created in Account Management. Dynatrace is moving everyone to these; their permissions come from the user or service user that owns them.

Scopes for a classic token, by page — give only what you use:

| Page | Read | Write |
|---|---|---|
| Overview, Hosts, Entities & tags | `entities.read`, `problems.read`, `securityProblems.read`, `activeGates.read`, `slo.read`, `oneAgents.read` | `entities.write` |
| Host monitoring, Settings 2.0 | `settings.read` | `settings.write` |
| Problems, Events | `problems.read`, `events.read` | `problems.write`, `events.ingest` |
| Metric explorer | `metrics.read` | |
| Vulnerabilities | `securityProblems.read` | `securityProblems.write` |
| SLOs | `slo.read` | `slo.write` |
| ActiveGates, Network zones | `activeGates.read`, `networkZones.read` | `networkZones.write` |
| Extensions, Extension versions, Extension configurations | `extensions.read`, `extensionConfigurations.read` | `extensions.write`, `extensionConfigurations.write` |
| Dashboards, Request naming | `ReadConfig` | `WriteConfig` |
| Synthetic monitors | `ReadSyntheticData` | `ExternalSyntheticIntegration` |
| Releases, Log search, Audit log | `releases.read`, `logs.read`, `auditLogs.read` | |
| API tokens | `apiTokens.read` | `apiTokens.write` |

## Where your tokens live

- By default, in this browser tab only (`sessionStorage`). Close the tab and they are gone.
- **Remember on this device** stores them in `localStorage`, encrypted with AES-256-GCM under a key derived from your passphrase (PBKDF2-SHA-256, 600,000 iterations, random salt). The passphrase is never stored. You are asked for it when you come back.
- **Export encrypted…** writes the same encrypted format to a file, to move your environment list to another machine. **Import…** also reads the `secrets.json` of DMM 1.x.
- The page's Content-Security-Policy allows scripts only from itself; it loads nothing from third parties. The only network requests are the Dynatrace API calls you trigger.

## What a browser cannot reach

Dynatrace only allows cross-site browser requests on the classic environment domain (`*.live.dynatrace.com`, Managed `/e/<id>`). On the platform domain `*.apps.dynatrace.com` the browser's preflight is answered with 403 and no CORS headers (checked on the Playground tenant). So:

- **Platform APIs** (Grail/DQL, Documents, Automation, App Engine, the new SLO service, …): in the API explorer through the local proxy, or as curl. See [Platform APIs](#platform-apis).
- **Account Management** (users, groups, permissions; `api.dynatrace.com`, `sso.dynatrace.com`): not offered. DMM 1.x had this through its Python server.

## Platform APIs

The API explorer lists every request of Dynatrace's generated platform clients (`@dynatrace-sdk/client-*`, see `docs/api/platform.md`). To send them from the browser, run the proxy on your own machine:

```
git clone https://github.com/hclivess/dynatrace-mass-management && cd dynatrace-mass-management
npm run proxy       # Node.js only, no install needed; listens on http://127.0.0.1:8790
```

It forwards only `/platform/…` paths, only to `https://<tenant>.apps.dynatrace.com` (more with `--allow <url>`), only for DMM's own pages (more with `--origin <url>`), and only the `Authorization`, `Accept` and `Content-Type` headers. It stores nothing and never logs headers, tokens or bodies. Another port: `npm run proxy -- --port 8800`, and set it in the explorer's "Platform proxy" field.

Per environment (Environments → Edit → *Platform APIs*):

- **Platform URL**: empty means `https://<tenant>.apps.dynatrace.com`, derived from a SaaS tenant. Managed has no platform; for other domains enter it.
- **Platform token**: a platform token (`dt0s16.…`) or an OAuth bearer token, sent as `Bearer`. Not needed when the environment's main token is already a platform token. Dynatrace documents these two ways in; whether a classic `dt0c01` token works on the platform domain is not stated, so DMM does not send one there.

Without the proxy, *Copy as curl* gives the same call for a terminal.

Some classic APIs DMM uses are deprecated by Dynatrace but still work, and the page says so where it applies: log search and Extensions 2.0 (end of life end of 2027), classic API tokens, classic SLOs.

## Tips

| Symptom | What to do |
|---|---|
| "The token was rejected (401)" | Token expired, revoked, or pasted into the wrong environment. |
| "The token lacks a permission (403, …)" | Add the scope from the table above, or use *Test* on the Environments page to list what is missing. |
| "n/a" in the overview | Hover it: that figure needs a scope this token does not have. |
| "Cannot reach …" | Most often an ad or privacy blocker: lists such as EasyPrivacy block `*.live.dynatrace.com` because Dynatrace's tracking beacons use it. Allow it for this site. Otherwise the URL is wrong, a VPN is required, or a Managed cluster does not allow cross-site requests (self-host DMM on the cluster's domain). |
| A copied setting fails in the target | It references an ID (management zone, alerting profile, entity) that only exists in the source. Copy the referenced object first, or fix the ID after copying. |
| Bulk host changes on thousands of hosts | Filter by host group first; writes go in batches of 100. |
| A pasted host is "ambiguous" | Two hosts share that short name. Paste the full name or the entity ID instead; DMM never guesses. |
| Saved DQL queries are missing in another browser | They live in this browser only. Use *Export my queries* and *Import…* to move them. |

## Build

```
npm ci
npm test            # unit tests: URL parsing, pagination, retries, errors, vault crypto
npm run build       # → dist/, static files
npx playwright install chromium
npm run e2e         # self-test: the built site against a mock Dynatrace (mock/)
npm run proxy       # local proxy for the Platform APIs (see "Platform APIs")
node scripts/build-catalog.mjs   # rebuild src/api/catalog.ts after editing docs/api/*.md
node scripts/screenshot.mjs   # docs/thumb.png and docs/demo.gif from a real run (mock data)
DT_DEMO_TOKEN=… node scripts/screenshot.mjs           # the same, on the Dynatrace Playground
DT_URL=abc12345 DT_TOKEN=… node scripts/smoke-live.mjs # every page against a real tenant
```

Both live scripts only read: every request that would change something is blocked before it leaves the browser.

The hosted site's "Try it live" uses a read-only Playground token stored as the `DMM_PLAYGROUND_TOKEN` repository secret and injected only into the GitHub Pages build (`VITE_PLAYGROUND_TOKEN`). When the Playground is reset, create a new read-only token there, update the secret, and re-run the workflow on `main`.

`npm run mock` starts the mock on <http://localhost:8787/e/production> (also `staging`, `development`; token `dt0c01.MOCK…`). Its `/platform/…` paths refuse cross-site browser requests like the real platform domain and take `dt0s16.MOCK…` as Bearer. All its data is invented.

Every push runs the tests on Linux, Windows and macOS and the end-to-end self-test. A push to `main` then deploys GitHub Pages; a tag `v*` attaches the zipped site with its `.sha256` to the GitHub release. The version lives only in `package.json`.

## Changes in 2.11.0

- **Owner and visibility of workflows**: select workflows, then *Owner and visibility…* to hand them to a user or group and to make them public or private. Dynatrace takes the owner as an ID; IDs already used by other workflows are suggested.
- **Workflow admin mode** on the Workflows page lists everyone's workflows, private ones included, and changes them without making the token's user the actor. Needs `automation:workflows:admin`.
- **Settings fields as columns**: *Add a column…* on the Settings page shows any field of the objects in the table, to sort, filter and export by. For example, the AWS and Azure connections (`builtin:hyperscaler-authentication.connections.aws` and `.azure`) with their consumers.
- **Extension details** name the minimum Dynatrace and EEC version each installed version declares.
- Activating or deactivating workflows outside admin mode now says that Dynatrace makes the token's user the actor.

## Changes in 2.10.0

Requests from the Dynatrace Community forum.

- **Entities in maintenance**: on the Maintenance windows page, *Entities in maintenance…* lists every entity covered by a window that is running or still to come, with the windows and their schedules. Paste names or IDs to check only those; the ones no window covers are named. Exports to CSV.
- **Back up and restore all settings**: on the Settings page, *Back up all settings* saves every Settings 2.0 object the token can read to one file and names the schemas it could not read. *Restore backup…* compares the file with the environment, shows what changed or is missing, and writes back only what you select. It deletes nothing.
  - Not in the backup: classic dashboards and synthetic monitors (they have their own export), users and permissions, and data on the platform such as documents and workflows.
  - Objects created again get new IDs. Objects holding a secret that Dynatrace hides are listed but have to be restored by hand.
- **Scopes of existing API tokens**: select tokens, then *Change scopes…* to add or remove scopes on all of them; the tokens themselves stay the same. Disabled tokens can be enabled again. Classic tokens only.
- **Copy settings to more scopes**: *Copy to scope…* also takes Kubernetes clusters, Kubernetes namespaces and process groups, for example for OneAgent features. Dynatrace does not offer OneAgent features per host group.
- **Extension versions** shows how many configurations run on each version.

Fixed:

- Requests share one limit per environment, and a request waiting its turn no longer runs into its timeout.
- Copying settings that allow one object per scope to another environment keeps the target's object unless you turn off *Skip objects whose name already exists*.
- *Edit field…* no longer keeps *Replace text* after switching to a field that is not text.
- When Dynatrace rejects every object of a copy, or a new process group availability setting, its reason is shown for each one.
- Problems and Events say when the list stops at 5,000 rows, and buttons that would change nothing are disabled.

## Changes in 2.9.0

- **Extension versions across environments**: one table with the active version of every extension in each environment. It marks versions older than the newest one installed anywhere, and counts the monitoring configurations left behind.
- **Extension configurations in bulk**: a new page lists every monitoring configuration with its version, ActiveGate group and feature sets.
  - *Change version…* moves the selected ones to another installed version. Feature sets the new version no longer has are shown and turned off, and new ones can be turned on.
  - *ActiveGate group…* moves the selected ones to another group. Dynatrace cannot change the group of an existing configuration, so DMM creates a copy and deletes the original only after Dynatrace confirms the copy. The copies get new IDs, and passwords have to be typed again.
- Changing configurations needs the `extensionConfigurations.write` scope.

## Changes in 2.8.0

- **New icon and type**: one icon in the browser tab, the sidebar and the unlock screen; headings and figures use Windows 11's Segoe UI Variable, and the system font elsewhere.
- **Clearer selection**: selected rows are highlighted, and every bulk action bar shows how many are selected and has *Clear selection*.
- **Works on a phone**: the page no longer scrolls sideways, summary tiles sit two to a row, and a tap outside the menu closes it.
- Summary tiles fill the row on wide screens, and host units use the same number format in the table and the tile.

## Changes in 2.7.1

- **Synthetic monitor frequency in bulk**: filter the Synthetic page (for example by a tag), select all, then *Frequency…*. Each monitor shows how often it runs now; pick every 1 minute to every 4 hours, or on demand only. Browser monitors that cannot run that often are left out and say why.

## Changes in 2.7.0

- **Edit a field on many settings objects**: on the Settings page, select objects, then *Edit field…*. Pick any field, including fields inside lists such as `severityRules[].delayInMinutes` of alerting profiles, and set it to a new value or replace text in it. Every object shows its value now and after; only those that change are saved, one by one, with Dynatrace's answer for each.
- **Process group availability alerting in bulk**: on *Entities & tags*, query `type("PROCESS_GROUP")` (narrow it with tags or names), select groups, then *Availability alerting…*: alert when any instance becomes unavailable, alert below N running instances, or off. Each group's setting is updated or created; groups that already have it are left alone.
- **Problems of the last 60 or 90 days** in the range picker, so a longer stretch exports to CSV for Excel in one go (as far back as your environment keeps problems).

## Changes in 2.6.2

- **Synthetic monitor locations in bulk**: select monitors, then *Locations…*. Each public and private location shows how many of the selected monitors use it; add it to all or remove it from all. A monitor is never left without a location, and an "alert if N locations fail" rule is lowered when fewer than N locations remain.

## Changes in 2.6.1

- **Import several dashboards at once**: *Import JSON…* on the Dashboards page now takes several files in one go (each one dashboard, or an array from DMM's export), with the same option to update dashboards that already exist instead of duplicating them.
- **One-file download**: each release now also has `dmm-<version>.html`, the whole app in one file. Download it and double-click.

## Changes in 2.6.0

Requests from the Dynatrace Community forum.

- **Maintenance windows page** (Observe → Maintenance windows): every window with its state (active, upcoming, expired, disabled), its schedule in words, and the hosts and entities it covers, by name. Click one to see every entity its filters match. Enable, disable, end now, extend by hours, export, delete, or delete all expired windows at once.
- **Hosts into maintenance**: select hosts, then *Maintenance window…*: a one-off window starting when you say, for as many hours as you say, in your time zone, optionally pausing synthetic monitors. *New window…* on the Maintenance page does the same for any entity selector.
- **Synthetic monitors**: add or remove tags and turn outage alerting on or off in bulk; export full definitions, import them, and copy monitors to other environments (skip or replace those with the same name). Only manual tags are touched.
- **Dashboards**: change the owner of selected dashboards; copy them to other environments; on import, update dashboards with the same name instead of creating duplicates, so their ID, links and sharing stay.
- **API tokens**: tokens that expired or expire within 30 days are flagged, with a filter to show only those.

## Changes in 2.5.0

- **Workflows page** (Configuration → Workflows): the AutomationEngine workflows of an environment. Run now, activate, deactivate, export, import, copy to other environments and move to trash, each with a preview first and the API's answer per workflow afterwards. Copies and imports arrive deactivated and without the source's id, owner and actor, so a schedule or event trigger fires only after someone activates them. Trash is the restorable delete; DMM never deletes a workflow permanently.
- **Workflow executions** of the last 2 hours to 30 days, for all workflows or the one clicked, with state, duration and failure reason; running or paused executions can be cancelled.
- Search finds the workflow actions.

## Changes in 2.4.0

- **Copy settings to another scope**: from the Settings page to the whole environment, host groups or hosts of the same environment. Validated first; existing names are skipped, and a setting that exists once per scope is never overwritten.
- **DQL queries**: ready-made queries for processes, hosts, problems and logs. Copy them, or run them through `npm run proxy`. Each says whether it ran on a real tenant or comes from the Dynatrace docs.
- **Your own DQL queries**: save, run, delete, export and import them. They stay in this browser (not encrypted: they hold no secrets).
- **Hosts from a pasted list or CSV**: *Select from list…* on the Hosts page, then switch monitoring mode, enable or disable. A preview shows each host found before anything is selected.
- **Search** (Ctrl+K or `/`): pages, actions inside pages, settings types and DQL queries.
- **A preview and a confirmation before every change**, on every page.
- **The API's answer after every change**: one row per object (OK or failed, with Dynatrace's message), plus the raw responses.
- Shortcuts for OS services monitoring and Process availability on the Settings page.

## Changes in 2.3.0

- **Platform APIs in the API explorer**: all 638 requests of Dynatrace's platform clients, sent through `npm run proxy`, a dependency-free local proxy, because the platform domain refuses browser calls from other sites.
- **Copy as curl** for every endpoint and environment, with the token as a shell variable (`$DT_API_TOKEN`, `$DT_PLATFORM_TOKEN`), never its value.
- Environments take an optional platform URL and platform token.
- Multipart bodies take extra form fields (`name=value`), as Documents and lookup uploads need.

## Changes in 2.2.0

- **API explorer**: every documented endpoint of the Environment API v2 and v1 and the Configuration API (667), callable on one or several environments, with JSON, CSV/text and binary answers and JSON, text, binary and multipart bodies.
- **Extensions 2.0**: download a version's zip exactly as uploaded, upload a zip after Dynatrace validates it, and see each extension's active version and monitoring configurations.

## Changes in 2.1.5

- DMM reads the token's scopes once and greys out pages it cannot use, with an explanation on the page instead of a 403. Personal access tokens are told that Dynatrace does not offer them `ReadConfig` and the other older scopes, so ticking every box will not help.

## Changes in 2.1.4

- **DMM is a single `index.html`** with its script, styles and icon inside. It opens even when Windows runs it straight from the zip without extracting the rest. The Content-Security-Policy allows exactly that one script, by its SHA-256 hash.

## Changes in 2.1.3

- **The release zip opens by double-clicking `index.html`.** It used to show a blank page: browsers do not run module scripts from disk. The app is now one classic script, so it runs from `file://`, a web server or GitHub Pages alike. The self-test opens the built `index.html` from disk to keep it that way, and the release fails if a token ever ends up in the zip.

## Changes in 2.1.2

- A connection the browser blocks (typically an ad or privacy blocker filtering `*.live.dynatrace.com`) is now reported as exactly that, with what to allow. The live demo used to blame a Playground reset for any failure.

## Changes in 2.1.1

- Metric charts use [uPlot](https://github.com/leeoniya/uPlot) instead of Chart.js: a crosshair with live values per series in the legend, smooth with many series and thousands of points, and the app download drops from 93 KB to 57 KB (gzipped). Runtime dependencies are now Preact and uPlot, nothing else.

## Changes in 2.1.0

- **Try it live:** the hosted site opens the Dynatrace Playground with one click (or the link above). The demo is read-only twice over: the token it uses has only read scopes, and DMM refuses every change for it before a request leaves the browser. Dynatrace resets the Playground from time to time; if the demo token has expired, DMM says so and opens the sample data instead.
- **New look:** dark navy sidebar with icons, a top bar with the environment switcher, status pills, and **light, dark and system themes** (the switch is top right; your choice is remembered in this browser).
- A welcome screen with the three ways in: the live Playground, sample data, or your own environment.
- Fixed: a message raised while the page was still starting up was never shown.

## Changes in 2.0.1

Fixes found by running every page against a real tenant (the Dynatrace Playground):

- **Problems** failed with "Page size can't be larger than 10 if the fields parameter is set"; **SLOs** failed with "Exceeded the limit of 25 SLOs that can be evaluated at once". Both work now, and the mock enforces both limits so the self-test catches them.
- Problems and events stop at 5,000 rows instead of downloading a whole busy tenant (events: 17 s → 4 s).
- Hosts show when they were last seen; long cloud host names are shortened with the full name on hover; host units say "n/a" instead of 0 when the token cannot read the OneAgent inventory.
- The overview no longer shows 0 while figures are still loading.
- Metric charts are labelled with host and service names instead of entity IDs.
- New `scripts/smoke-live.mjs`: a read-only walk through every page against any tenant.

## Changes in 2.0.0

- **Rewritten as a static browser app** (TypeScript, Preact). Nothing to install: open the GitHub Pages URL, or unzip the release onto any web server. The Python/Tornado server of 1.x is gone. **Not compatible with 1.x**; your 1.x `secrets.json` can be imported once from the Environments page.
- **Current Dynatrace APIs.** Auto-tags, maintenance windows, management zones and host monitoring use Settings 2.0 instead of the deprecated Config API v1. Works with SaaS, the new platform URLs and Managed, with classic or platform tokens.
- **New:** overview across all environments, copy settings between environments (validated, skips duplicates), monitoring-mode switching, entity tagging by selector, vulnerabilities, network zone editing, synthetic monitor toggles, CSV/JSON export on every table, sample data to try it without Dynatrace.
- **Removed:** Account Management (users, groups, permissions). Dynatrace's Account Management API cannot be called from a browser.
- **Security:** tokens no longer sit in a plain JSON file next to a server. They stay in the browser, encrypted with your passphrase if you choose to keep them.

## License

MIT
