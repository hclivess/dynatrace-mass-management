import { readFileSync } from "node:fs";
import { ENVIRONMENTS, expect, MOCK, test, withEnvironments } from "./fixtures";

test("adds an environment through the form and checks its token", async ({ app }) => {
  await app.goto("/");
  await app.getByRole("button", { name: /Add your environment/ }).click();
  await app.getByLabel("Environment URL or tenant ID").fill(`${MOCK}/production`);
  await app.getByLabel("Name").fill("Production");
  await app.getByLabel("API token").fill("dt0c01.MOCK.production");
  await app.getByRole("button", { name: "Add and test" }).click();
  await expect(app.getByText("Connected")).toBeVisible();
  await expect(app.getByText(/token “dmm”/)).toBeVisible();
});

test("rejects a bad token with a sentence, not a stack trace", async ({ app }) => {
  await withEnvironments(app, [{ id: "bad", name: "Broken", url: `${MOCK}/production`, token: "dt0c01.WRONG" }]);
  await app.goto("/#/environments");
  await app.getByRole("button", { name: "Test" }).click();
  await expect(app.getByText(/token was rejected \(401\)/)).toBeVisible();
});

test("overview sums every environment", async ({ app }) => {
  await withEnvironments(app);
  await app.goto("/");
  await expect(app.getByRole("heading", { name: "All environments" })).toBeVisible();
  const hosts = app.locator(".tile", { hasText: /^Hosts/ }).locator(".value");
  await expect(hosts).toHaveText("38");
  await expect(app.locator("tbody tr")).toHaveCount(3);
});

test("disables monitoring on a filtered set of hosts in one batch", async ({ app }) => {
  await withEnvironments(app);
  await app.goto("/#/hosts");
  await expect(app.locator("tbody tr")).toHaveCount(24);
  const disabledBefore = Number(await app.locator(".tile", { hasText: "Monitoring disabled" }).locator(".value").textContent());
  await app.getByPlaceholder("Filter…").fill("payments");
  await app.getByLabel("Select all").check();
  await app.getByRole("button", { name: "Disable monitoring" }).click();
  const confirmDialog = app.getByRole("dialog");
  // The preview lists each host and what changes, before anything is written.
  await expect(confirmDialog.getByLabel("Preview of the change")).toContainText("enabled → disabled");
  await confirmDialog.getByRole("button", { name: "Disable" }).click();
  // Then what the API answered, host by host.
  const results = app.getByRole("dialog", { name: "Monitoring disabled" });
  await expect(results.getByRole("status")).toHaveText(/All \d+ OK/);
  await expect(results.getByLabel("API responses")).toContainText("disabled (200");
  await results.getByRole("button", { name: "Close" }).last().click();
  await app.getByPlaceholder("Filter…").fill("");
  await expect(async () => {
    const after = Number(await app.locator(".tile", { hasText: "Monitoring disabled" }).locator(".value").textContent());
    expect(after).toBeGreaterThan(disabledBefore);
  }).toPass();
});

test("copies auto-tag rules to other environments and skips existing ones", async ({ app }) => {
  await withEnvironments(app);
  await app.goto("/#/settings?schema=builtin:tags.auto-tagging");
  await expect(app.getByText("Owner from host group")).toBeVisible();
  await app.getByLabel("Select all").check();
  await app.getByRole("button", { name: "Copy to environments…" }).click();
  const dialog = app.getByRole("dialog");
  await dialog.getByLabel("Development").check();
  await dialog.getByRole("button", { name: /Copy to 1 environment/ }).click();
  await app.getByRole("dialog").filter({ hasText: "The originals stay" }).getByRole("button", { name: "Copy", exact: true }).click();
  // Development already has rules with the same names, so all three are skipped, none duplicated.
  await expect(dialog.getByText(/Development: 0 created, 3 skipped/)).toBeVisible();
  await dialog.getByLabel("Skip objects whose name already exists in the target").uncheck();
  await dialog.getByRole("button", { name: /Copy to 1 environment/ }).click();
  await app.getByRole("dialog").filter({ hasText: "The originals stay" }).getByRole("button", { name: "Copy", exact: true }).click();
  await expect(dialog.getByText(/Development: 3 created, 0 skipped/)).toBeVisible();
});

test("copies a host's setting to the whole environment, once", async ({ app }) => {
  await withEnvironments(app);
  await app.goto("/#/settings?schema=builtin:os-services-monitoring");
  await expect(app.getByRole("heading", { name: "OS services monitoring" })).toBeVisible();
  await app.getByLabel("Select all").check();
  await app.getByRole("button", { name: "Copy to scope…" }).click();
  const dialog = app.getByRole("dialog").filter({ hasText: "another scope" });
  await dialog.getByLabel("Scope").selectOption("environment");
  const copy = async () => {
    await dialog.getByRole("button", { name: "Copy", exact: true }).click();
    await app.getByRole("dialog").filter({ hasText: "The originals stay" }).getByRole("button", { name: "Copy", exact: true }).click();
  };
  await copy();
  await expect(dialog.getByText(/environment: 1 created, 0 skipped/)).toBeVisible();
  await copy();
  await expect(dialog.getByText(/environment: 0 created, 1 skipped/)).toBeVisible();
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await expect(app.locator("tbody tr")).toHaveCount(2);
});

test("charts a metric query", async ({ app }) => {
  await withEnvironments(app);
  await app.goto("/#/metrics");
  await app.getByRole("button", { name: "Query" }).click();
  await expect(app.getByRole("img", { name: "Metric chart" })).toBeVisible();
  await expect(app.getByText(/6 series · resolution 15m/)).toBeVisible();
});

test("remembers environments encrypted and asks for the passphrase", async ({ app, context }) => {
  await withEnvironments(app);
  await app.goto("/#/environments");
  await app.getByRole("button", { name: "Remember on this device…" }).click();
  await app.getByLabel("Passphrase (8 characters or more)").fill("correct horse");
  await app.getByLabel("Repeat it").fill("correct horse");
  await app.getByRole("button", { name: "Remember", exact: true }).click();
  await expect(app.getByText("Remembered on this device", { exact: false }).first()).toBeVisible();
  const stored = await app.evaluate(() => localStorage.getItem("dmm.vault") ?? "");
  expect(stored).toContain("AES-GCM");
  expect(stored).not.toContain("MOCK");

  const fresh = await context.newPage();
  await fresh.goto("/");
  await fresh.getByLabel("Passphrase").fill("wrong passphrase");
  await fresh.getByRole("button", { name: "Open" }).click();
  await expect(fresh.getByText("Wrong passphrase.")).toBeVisible();
  await fresh.getByLabel("Passphrase").fill("correct horse");
  await fresh.getByRole("button", { name: "Open" }).click();
  await expect(fresh.getByRole("combobox", { name: "Environment" })).toHaveValue(ENVIRONMENTS[0]!.id);
});

test("maintenance windows: states, what they cover, and deleting the expired ones", async ({ app }) => {
  await withEnvironments(app, [ENVIRONMENTS[1]!]);
  await app.goto("/#/maintenance");
  const row = (name: string) => app.locator("tbody tr", { hasText: name });
  await expect(row("Database upgrade")).toContainText("Active");
  await expect(row("Black Friday freeze")).toContainText("Upcoming");
  await expect(row("Storage migration")).toContainText("Expired");
  // Covers: entity IDs shown by name.
  await expect(row("Database upgrade")).toContainText("search-staging-02");
  await row("Database upgrade").getByText("Database upgrade").click();
  await expect(app.getByRole("dialog", { name: "Database upgrade" })).toContainText("payments-staging-03");
  await app.getByRole("dialog", { name: "Database upgrade" }).getByRole("button", { name: "Close" }).click();

  await app.getByRole("button", { name: "Delete 2 expired…" }).click();
  const confirmDialog = app.getByRole("dialog", { name: /Delete 2 maintenance window/ });
  await expect(confirmDialog.getByLabel("Preview of the change")).toContainText("expired → deleted");
  await confirmDialog.getByRole("button", { name: "Delete" }).click();
  await expect(app.getByRole("dialog", { name: "Maintenance windows deleted" }).getByRole("status")).toHaveText(/All 2 OK/);
  await app.getByRole("dialog", { name: "Maintenance windows deleted" }).getByRole("button", { name: "Close" }).last().click();
  await expect(app.getByRole("button", { name: /expired…/ })).toHaveCount(0);
  await expect(row("Storage migration")).toHaveCount(0);
});

test("ends a running maintenance window now", async ({ app }) => {
  await withEnvironments(app, [ENVIRONMENTS[2]!]);
  await app.goto("/#/maintenance");
  const row = app.locator("tbody tr", { hasText: "Database upgrade" });
  await row.getByLabel("Select row").check();
  await app.getByRole("button", { name: "End now" }).click();
  await app.getByRole("dialog", { name: /End now: 1 window/ }).getByRole("button", { name: "End now" }).click();
  await expect(app.getByRole("dialog", { name: "End now" }).getByRole("status")).toHaveText(/All 1 OK/);
  await app.getByRole("dialog", { name: "End now" }).getByRole("button", { name: "Close" }).last().click();
  await expect(row).toContainText("Expired");
});

test("puts selected hosts into a new maintenance window", async ({ app }) => {
  await withEnvironments(app);
  await app.goto("/#/hosts");
  await app.getByPlaceholder("Filter…").fill("edge");
  await app.getByLabel("Select all").check();
  await app.getByRole("button", { name: "Maintenance window…" }).click();
  const dialog = app.getByRole("dialog", { name: /Maintenance window for \d+ entit/ });
  await dialog.getByLabel("Name").fill("Edge patching");
  await dialog.getByRole("button", { name: "Create…" }).click();
  const confirmDialog = app.getByRole("dialog", { name: "Create “Edge patching”?" });
  await expect(confirmDialog.getByLabel("Preview of the change")).toContainText("in maintenance");
  await confirmDialog.getByRole("button", { name: "Create" }).click();
  await expect(app.getByRole("dialog", { name: "Maintenance window created" }).getByRole("status")).toHaveText(/All 1 OK/);
  await app.getByRole("dialog", { name: "Maintenance window created" }).getByRole("button", { name: "Close" }).last().click();
  await app.goto("/#/maintenance");
  await expect(app.locator("tbody tr", { hasText: "Edge patching" })).toContainText(/Upcoming|Active/);
});

test("adds a tag to synthetic monitors and switches their outage alerting", async ({ app }) => {
  await withEnvironments(app);
  await app.goto("/#/synthetic");
  await expect(app.locator("tbody tr")).toHaveCount(2);
  await app.getByLabel("Select all").check();
  await app.getByRole("button", { name: "Tags…" }).click();
  await app.getByLabel(/^Add/).fill("release:42");
  await app.getByRole("button", { name: "Apply" }).click();
  await app.getByRole("dialog", { name: /Change tags on 2 monitor/ }).getByRole("button", { name: "Apply" }).click();
  const results = app.getByRole("dialog", { name: "Monitor tags changed" });
  await expect(results.getByLabel("API responses")).toContainText("added release:42");
  await results.getByRole("button", { name: "Close" }).last().click();
  await expect(app.locator("tbody tr", { hasText: "API health" })).toContainText("release:42");

  await app.getByLabel("Select all").check();
  await app.getByRole("button", { name: "Outage alerting…" }).click();
  await app.getByRole("button", { name: "Turn off" }).click();
  await app.getByRole("dialog", { name: /Turn outage alerting off/ }).getByRole("button", { name: "Turn off" }).click();
  await expect(app.getByRole("dialog", { name: "Outage alerting off" }).getByRole("status")).toHaveText(/All 2 OK/);
});

test("changes how often synthetic monitors run, refusing what a browser monitor cannot do", async ({ app }) => {
  await withEnvironments(app);
  await app.goto("/#/synthetic");
  await app.getByLabel("Select all").check();
  await app.getByRole("button", { name: "Frequency…" }).click();
  const dialog = app.getByRole("dialog", { name: "Frequency of 2 monitor(s)" });
  await expect(dialog.locator("tr", { hasText: "API health" })).toContainText("every 5 min");
  await dialog.getByLabel("Run").selectOption("2");
  await expect(dialog.locator("tr", { hasText: "Checkout journey" })).toContainText("at most every 5 minutes");
  await dialog.getByRole("button", { name: "Change 1 monitor(s)" }).click();
  await app.getByRole("dialog", { name: /Run 1 monitor\(s\) every 2 min/ }).getByRole("button", { name: "Change frequency" }).click();
  const results = app.getByRole("dialog", { name: "Monitor frequency changed" });
  await expect(results.getByRole("status")).toHaveText(/All 1 OK/);
  await expect(results.getByLabel("API responses")).toContainText("every 5 min → every 2 min");
});

test("adds a new private location to every selected synthetic monitor", async ({ app }) => {
  await withEnvironments(app);
  await app.goto("/#/synthetic");
  await app.getByLabel("Select all").check();
  await app.getByRole("button", { name: "Locations…" }).click();
  const dialog = app.getByRole("dialog", { name: "Locations of 2 monitor(s)" });
  await expect(dialog.locator("tr", { hasText: "Frankfurt (AWS)" })).toContainText("2 of 2");
  await dialog.getByLabel("Change for Datacenter 1 (private)").selectOption("add");
  await dialog.getByRole("button", { name: "Apply…" }).click();
  await app.getByRole("dialog", { name: /Change locations of 2 monitor/ }).getByRole("button", { name: "Apply" }).click();
  const results = app.getByRole("dialog", { name: "Monitor locations changed" });
  await expect(results.getByRole("status")).toHaveText(/All 2 OK/);
  await expect(results.getByLabel("API responses")).toContainText("added Datacenter 1 (private)");
  await results.getByRole("button", { name: "Close" }).last().click();
  await app.getByLabel("Select all").check();
  await app.getByRole("button", { name: "Locations…" }).click();
  await expect(app.getByRole("dialog", { name: "Locations of 2 monitor(s)" }).locator("tr", { hasText: "Datacenter 1" })).toContainText("2 of 2");
});

test("changes a dashboard's owner and copies dashboards without duplicating them", async ({ app }) => {
  await withEnvironments(app);
  await app.goto("/#/dashboards");
  const row = app.locator("tbody tr", { hasText: "Host health" });
  await expect(row).toContainText("former.colleague@example.com");
  await row.getByLabel("Select row").check();
  await app.getByRole("button", { name: "Change owner…" }).click();
  await app.getByLabel(/New owner/).fill("team.sre@example.com");
  await app.getByRole("dialog", { name: /Change owner of 1/ }).getByRole("button", { name: "Change owner…" }).click();
  await app.getByRole("dialog", { name: /Give 1 dashboard/ }).getByRole("button", { name: "Change owner" }).click();
  await expect(app.getByRole("dialog", { name: "Dashboard owner changed" }).getByRole("status")).toHaveText(/All 1 OK/);
  await app.getByRole("dialog", { name: "Dashboard owner changed" }).getByRole("button", { name: "Close" }).last().click();
  await expect(row).toContainText("team.sre@example.com");

  await app.getByLabel("Select all").check();
  await app.getByRole("button", { name: "Copy to environments…" }).click();
  await app.getByRole("dialog").getByLabel("Development").check();
  await app.getByRole("dialog").getByRole("button", { name: "Copy", exact: true }).click();
  await app.getByRole("dialog", { name: /Copy 2 dashboard\(s\) to 1/ }).getByRole("button", { name: "Copy", exact: true }).click();
  const results = app.getByRole("dialog", { name: "Copied from Production" });
  await expect(results.getByLabel("API responses")).toContainText("Development · Host health");
  await expect(results.getByLabel("API responses")).toContainText("exists, skipped");
});

test("imports several dashboard files at once and updates the one that exists", async ({ app }) => {
  await withEnvironments(app, [ENVIRONMENTS[1]!]);
  await app.goto("/#/dashboards");
  await expect(app.locator("tbody tr")).toHaveCount(2);
  const file = (name: string, owner: string) => ({ name: `${name}.json`, mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ dashboardMetadata: { name, owner, shared: false }, tiles: [] })) });
  const [chooser] = await Promise.all([app.waitForEvent("filechooser"), app.getByRole("button", { name: "Import JSON…" }).click()]);
  await chooser.setFiles([file("Shop overview", "new.owner@example.com"), file("Capacity", "ops@example.com")]);
  const dialog = app.getByRole("dialog", { name: "Import 2 dashboard(s)" });
  await expect(dialog).toContainText("1 of them have the same name");
  await dialog.getByLabel(/Update those instead of creating duplicates/).check();
  await dialog.getByRole("button", { name: "Import…" }).click();
  const confirmDialog = app.getByRole("dialog", { name: "Import 2 dashboard(s)?" });
  await expect(confirmDialog.getByLabel("Preview of the change")).toContainText("replaces the existing one");
  await confirmDialog.getByRole("button", { name: "Import" }).click();
  await expect(app.getByRole("dialog", { name: "Dashboards imported" }).getByRole("status")).toHaveText(/All 2 OK/);
  await app.getByRole("dialog", { name: "Dashboards imported" }).getByRole("button", { name: "Close" }).last().click();
  await expect(app.locator("tbody tr")).toHaveCount(3);
  await expect(app.locator("tbody tr", { hasText: "Shop overview" })).toContainText("new.owner@example.com");
});

test("flags API tokens that expire soon", async ({ app }) => {
  await withEnvironments(app);
  await app.goto("/#/tokens");
  await expect(app.locator("tbody tr", { hasText: "ci-pipeline" })).toContainText(/\(\d d\)/);
  await app.getByLabel("Expired or expiring within 30 days").check();
  await expect(app.locator("tbody tr")).toHaveCount(1);
});

test("shows a field of the settings objects as a column to filter by", async ({ app }) => {
  await withEnvironments(app);
  await app.goto("/#/settings?schema=builtin:alerting.profile");
  await expect(app.getByText("Payments on-call")).toBeVisible();
  await app.getByLabel("Add a column").selectOption("severityRules[].severityLevel");
  await app.getByLabel("Add a column").selectOption("name");
  await expect(app.getByRole("columnheader", { name: "severityRules[].severityLevel" })).toBeVisible();
  await expect(app.locator("tbody tr", { hasText: "Payments on-call" })).toContainText(/[A-Z_]+, [A-Z_]+/);
  await app.getByRole("button", { name: "Remove column name", exact: true }).click();
  await expect(app.getByRole("columnheader", { name: "name", exact: true })).toHaveCount(0);
  // The columns are part of the address and belong to this schema only.
  await app.reload();
  await expect(app.getByRole("columnheader", { name: "severityRules[].severityLevel" })).toBeVisible();
  await app.getByLabel("Schema").selectOption("builtin:management-zones");
  await expect(app.getByRole("columnheader", { name: "severityRules[].severityLevel" })).toHaveCount(0);
});

test("extension details name the minimum versions of every installed version", async ({ app }) => {
  await withEnvironments(app);
  await app.goto("/#/extensions");
  await app.locator("tbody tr", { hasText: "queue" }).first().getByRole("cell").first().click();
  const dialog = app.getByRole("dialog");
  await expect(dialog).toContainText("minDynatraceVersion");
  await expect(dialog).toContainText("1.330");
  await expect(dialog).toContainText("not declared");
});

test("changes one field on every selected alerting profile, also inside its rules", async ({ app }) => {
  await withEnvironments(app);
  await app.goto("/#/settings?schema=builtin:alerting.profile");
  await expect(app.getByText("Payments on-call")).toBeVisible();
  await app.getByLabel("Select all").check();
  await app.getByRole("button", { name: "Edit field…" }).click();
  const dialog = app.getByRole("dialog", { name: "Edit a field on 3 object(s)" });
  await dialog.getByLabel("Field").selectOption("severityRules[].delayInMinutes");
  await dialog.getByLabel("New value").fill("10");
  await expect(dialog.locator("tr", { hasText: "Payments on-call" })).toContainText("[10,10]");
  await dialog.getByRole("button", { name: "Change 3 object(s)" }).click();
  await app.getByRole("dialog", { name: /Change severityRules/ }).getByRole("button", { name: "Save changes" }).click();
  const results = app.getByRole("dialog", { name: "severityRules[].delayInMinutes changed" });
  await expect(results.getByRole("status")).toHaveText(/All 3 OK/);
  await results.getByRole("button", { name: "Close" }).last().click();
  // Rename with find and replace; nothing changes where the text is absent.
  await app.getByLabel("Select all").check();
  await app.getByRole("button", { name: "Edit field…" }).click();
  await dialog.getByLabel("Field").selectOption("name");
  await dialog.getByLabel("Replace text").check();
  // A field that is not text can still be set after that choice.
  await dialog.getByLabel("Field").selectOption("severityRules[].delayInMinutes");
  await dialog.getByLabel("New value").fill("20");
  await expect(dialog.getByRole("button", { name: "Change 3 object(s)" })).toBeEnabled();
  await dialog.getByLabel("Field").selectOption("name");
  await dialog.getByLabel("Find").fill("on-call");
  await dialog.getByLabel("Replace with").fill("pager");
  await expect(dialog.locator("tr", { hasText: "Night shift" })).toContainText("no change");
  await dialog.getByRole("button", { name: "Change 2 object(s)" }).click();
  await app.getByRole("dialog", { name: /Change name on 2/ }).getByRole("button", { name: "Save changes" }).click();
  await expect(app.getByRole("dialog", { name: "name changed" }).getByRole("status")).toHaveText(/All 2 OK/);
  await app.getByRole("dialog", { name: "name changed" }).getByRole("button", { name: "Close" }).last().click();
  await expect(app.getByText("Payments pager")).toBeVisible();
});

test("turns on availability alerting for many process groups", async ({ app }) => {
  await withEnvironments(app);
  await app.goto("/#/entities");
  await app.getByLabel("Entity selector").fill('type("PROCESS_GROUP")');
  await app.getByRole("button", { name: "Query" }).click();
  await expect(app.getByText("payments-worker")).toBeVisible();
  await app.getByLabel("Select all").check();
  await app.getByRole("button", { name: "Availability alerting…" }).click();
  const dialog = app.getByRole("dialog", { name: "Availability alerting for 4 process group(s)" });
  await expect(dialog.locator("tr", { hasText: "checkout-api.jar" })).toContainText("no change");
  await dialog.getByRole("button", { name: "Apply to 3 group(s)" }).click();
  await app.getByRole("dialog", { name: /Change availability alerting on 3/ }).getByRole("button", { name: "Apply" }).click();
  const results = app.getByRole("dialog", { name: "Availability alerting changed" });
  await expect(results.getByRole("status")).toHaveText(/All 3 OK/);
  await results.getByRole("button", { name: "Close" }).last().click();
  // Now a threshold for all four: the existing object is updated, not duplicated.
  await app.getByLabel("Select all").check();
  await app.getByRole("button", { name: "Availability alerting…" }).click();
  await dialog.getByLabel("Alerting").selectOption("ON_INSTANCE_COUNT_VIOLATION");
  await dialog.getByLabel("Minimum running instances").fill("2");
  await expect(dialog.locator("tr", { hasText: "nginx" })).toContainText("alert below 2 instance(s)");
  await dialog.getByRole("button", { name: "Apply to 4 group(s)" }).click();
  await app.getByRole("dialog", { name: /Change availability alerting on 4/ }).getByRole("button", { name: "Apply" }).click();
  await expect(app.getByRole("dialog", { name: "Availability alerting changed" }).getByRole("status")).toHaveText(/All 4 OK/);
});

const PAGES: [string, string][] = [
  ["/hosts", "Hosts"], ["/activegates", "ActiveGates"], ["/network-zones", "Network zones"], ["/synthetic", "Synthetic monitors"], ["/maintenance", "Maintenance windows"],
  ["/problems", "Problems"], ["/events", "Events"], ["/metrics", "Metric explorer"], ["/logs", "Log search"], ["/dql", "DQL queries"], ["/slos", "SLOs"],
  ["/releases", "Releases"], ["/settings", "Auto-tag rules"], ["/entities", "Entities & tags"], ["/dashboards", "Dashboards (classic)"],
  ["/request-naming", "Request naming"], ["/extensions", "Extensions"], ["/extension-versions", "Extension versions"], ["/extension-configs", "Extension configurations"], ["/vulnerabilities", "Vulnerabilities"], ["/tokens", "API tokens"], ["/audit", "Audit log"],
];

for (const [path, title] of PAGES) {
  test(`page ${path} loads its data without an error`, async ({ app }) => {
    await withEnvironments(app);
    await app.goto(`/#${path}`);
    await expect(app.locator("main h1")).toHaveText(title);
    await expect(app.locator(".loading")).toHaveCount(0);
    await expect(app.locator(".error-box")).toHaveCount(0);
  });
}

test("sample data works with no Dynatrace and no network", async ({ app }) => {
  await app.route(/^(?!http:\/\/localhost:4173)/, (route) => route.abort());
  await app.goto("/");
  await app.getByRole("button", { name: /Try it with sample data/ }).click();
  await expect(app.locator(".tile", { hasText: /^Hosts/ }).locator(".value")).toHaveText("38");
  await app.getByRole("link", { name: "Hosts" }).click();
  await expect(app.locator("tbody tr")).toHaveCount(24);
});

test("a #/try/sample link opens the sample data directly", async ({ app }) => {
  await app.goto("/#/try/sample");
  await expect(app.getByRole("heading", { name: "All environments" })).toBeVisible();
  await expect(app.locator(".tile", { hasText: /^Hosts/ }).locator(".value")).toHaveText("38");
});

test("without a built-in token the Playground link falls back to sample data", async ({ app }) => {
  await app.goto("/#/try/playground");
  await expect(app.getByText(/no Playground demo built in/)).toBeVisible();
  await expect(app.locator(".tile", { hasText: /^Hosts/ }).locator(".value")).toHaveText("38");
});

test("the theme switch sets and remembers dark mode", async ({ app }) => {
  await withEnvironments(app);
  await app.goto("/#/hosts");
  await app.getByRole("radio", { name: "Dark" }).click();
  await expect(app.locator("html")).toHaveAttribute("data-theme", "dark");
  await app.reload();
  await expect(app.locator("html")).toHaveAttribute("data-theme", "dark");
  await app.getByRole("radio", { name: "System" }).click();
  await expect(app.locator("html")).not.toHaveAttribute("data-theme", /./);
});

test("a blocked Dynatrace connection is reported as blocked, not as an outage", async ({ app }) => {
  await withEnvironments(app, [{ id: "blocked", name: "Blocked", url: `${MOCK}/production`, token: "dt0c01.MOCK" }]);
  await app.route("http://localhost:8787/**", (route) => route.abort("blockedbyclient"));
  await app.goto("/#/hosts");
  await expect(app.locator(".error-box")).toContainText("Ad and privacy blockers often block Dynatrace domains");
});

test("the release works when index.html is opened straight from disk", async ({ app }) => {
  const { pathToFileURL } = await import("node:url");
  await app.goto(pathToFileURL(`${process.cwd()}/dist/index.html`).href);
  await app.getByRole("button", { name: /Try it with sample data/ }).click();
  await expect(app.locator(".tile", { hasText: /^Hosts/ }).locator(".value")).toHaveText("38");
  await expect(app.locator(".sidebar")).toHaveCSS("background-color", "rgb(20, 21, 43)");
});

test("a personal token is told which pages it cannot open, instead of a 403", async ({ app }) => {
  await withEnvironments(app, [{ id: "pat", name: "Personal", url: `${MOCK}/production`, token: "dt0c01.MOCK.PERSONAL" }]);
  await app.goto("/#/dashboards");
  await expect(app.getByText("It is a personal access token")).toBeVisible();
  await expect(app.locator(".error-box")).toHaveCount(0);
  await expect(app.getByRole("link", { name: "Dashboards" })).toHaveClass(/locked/);
  await expect(app.getByRole("link", { name: "Hosts" })).not.toHaveClass(/locked/);
  await app.getByRole("link", { name: "Hosts" }).click();
  await expect(app.locator("tbody tr")).toHaveCount(24);
});

test("downloads an extension's zip and uploads one after Dynatrace validates it", async ({ app }) => {
  await withEnvironments(app);
  await app.goto("/#/extensions");
  const row = app.locator("tbody tr", { hasText: "custom:com.example.queue-depth" });
  const [file] = await Promise.all([app.waitForEvent("download"), row.getByRole("button", { name: "Download" }).click()]);
  expect(file.suggestedFilename()).toBe("custom_com.example.queue-depth-1.0.3.zip");
  const [chooser] = await Promise.all([app.waitForEvent("filechooser"), app.getByRole("button", { name: "Upload zip…" }).click()]);
  await chooser.setFiles({ name: "custom_uploaded-1.0.0.zip", mimeType: "application/zip", buffer: Buffer.from([0x50, 0x4b, 5, 6, ...new Array(18).fill(0)]) });
  await app.getByRole("dialog").getByRole("button", { name: "Upload" }).click();
  await expect(app.getByRole("dialog", { name: "Extension uploaded" }).getByLabel("API responses")).toContainText("custom:com.example.uploaded 1.0.0 uploaded");
  await expect(app.locator("main tbody tr", { hasText: "custom:com.example.uploaded" })).toHaveCount(1);
});

test("compares extension versions across environments and opens an environment's configurations", async ({ app }) => {
  await withEnvironments(app);
  await app.goto("/#/extension-versions");
  const row = app.locator("tbody tr", { hasText: "snmp-generic" });
  await expect(row.locator(".badge.warn")).toHaveText("2.4.1");
  await expect(row.locator(".badge.ok")).toHaveCount(2);
  await expect(row).toContainText("2 of 2 configurations older");
  await row.getByRole("button", { name: /in Staging$/ }).click();
  await expect(app.locator("main h1")).toHaveText("Extension configurations");
  await expect(app.locator("tbody tr")).toHaveCount(2);
  await app.getByRole("button", { name: "Show all extensions" }).click();
  await expect(app.locator("tbody tr")).toHaveCount(4);
});

test("moves extension configurations to another version, feature sets included", async ({ app }) => {
  await withEnvironments(app, [ENVIRONMENTS[1]!]);
  await app.goto("/#/extension-configs?extension=com.dynatrace.extension.snmp-generic");
  await app.getByLabel("Select all").check();
  await app.getByRole("button", { name: "Change version…" }).click();
  const dialog = app.getByRole("dialog", { name: /^Version of 2/ });
  await dialog.getByLabel("Version of com.dynatrace").selectOption("2.5.0");
  await expect(dialog).toContainText("2.4.1 → 2.5.0; feature sets off: if-mib");
  await expect(dialog).toContainText("already on it");
  await dialog.getByRole("button", { name: /^Change 1 configuration/ }).click();
  const asked = app.getByRole("dialog", { name: /Change the version of 1/ });
  await asked.getByRole("button", { name: "Change version" }).click();
  await expect(app.getByRole("dialog", { name: "Extension configurations changed" })).toContainText("2.4.1 → 2.5.0");
  await expect(app.locator("main tbody .badge.warn")).toHaveCount(0);
});

test("moves extension configurations to another ActiveGate group, asking for hidden passwords", async ({ app }) => {
  await withEnvironments(app, [ENVIRONMENTS[2]!]);
  await app.goto("/#/extension-configs");
  await app.getByLabel("Select all").check();
  await app.getByRole("button", { name: "ActiveGate group…" }).click();
  const dialog = app.getByRole("dialog", { name: /^ActiveGate group of 4/ });
  await dialog.getByLabel("Move to").selectOption("datacenter-2");
  await expect(dialog).toContainText("runs on hosts");
  await expect(dialog.getByText("left out until its password is typed below")).toHaveCount(2);
  await expect(dialog.getByRole("button", { name: /^Move 1 configuration/ })).toBeEnabled();
  await dialog.getByLabel(/share their passwords/).check();
  await dialog.locator("input[type=password]").fill("sample");
  await dialog.getByRole("button", { name: /^Move 3 configuration/ }).click();
  const asked = app.getByRole("dialog", { name: /Move 3 configuration/ });
  await asked.getByRole("button", { name: "Move", exact: true }).click();
  await expect(app.getByRole("dialog", { name: "ActiveGate group changed" })).toContainText("original deleted");
  await expect(app.locator("main tbody tr", { hasText: "ActiveGate group datacenter-2" })).toHaveCount(3);
  await expect(app.locator("main tbody tr")).toHaveCount(4);
});

test("API explorer calls any endpoint on several environments, JSON and binary", async ({ app }) => {
  await withEnvironments(app);
  await app.goto("/#/api");
  await app.getByPlaceholder("Filter…").fill("Lists all versions of the specified Extensions 2.0");
  await app.locator("tbody tr").first().click();
  await app.getByLabel("extensionName").fill("custom:com.example.queue-depth");
  await app.getByRole("checkbox", { name: "Staging" }).check();
  await app.getByRole("button", { name: "Send to 2 environments" }).click();
  await expect(app.locator(".api-outcome")).toHaveCount(2);
  await expect(app.locator(".api-outcome").first()).toContainText('"version": "1.0.3"');

  await app.getByRole("button", { name: "← All endpoints" }).click();
  await app.getByPlaceholder("Filter…").fill("downloads the extension's ZIP");
  await app.locator("tbody tr").first().click();
  await app.getByLabel("extensionName").fill("custom:com.example.queue-depth");
  await app.getByLabel("extensionVersion").fill("1.0.3");
  await app.getByLabel("Response format").selectOption("application/octet-stream");
  await app.getByRole("button", { name: "Send to 1 environment" }).click();
  await expect(app.locator(".api-outcome")).toContainText("Binary answer, 22 bytes.");
  const [file] = await Promise.all([app.waitForEvent("download"), app.locator(".api-outcome").getByRole("button", { name: "Download" }).click()]);
  expect(file.suggestedFilename()).toMatch(/\.zip$/);
});

test("API explorer sends Platform calls through the local proxy and offers curl", async ({ app, request }) => {
  // The mock's platform paths refuse cross-site preflights, as *.apps.dynatrace.com does.
  const preflight = await request.fetch(`${MOCK}/production/platform/document/v1/documents`, { method: "OPTIONS", headers: { Origin: "http://localhost:4173", "Access-Control-Request-Method": "GET" } });
  expect(preflight.status()).toBe(403);

  await withEnvironments(app, [
    { ...ENVIRONMENTS[0]!, platformUrl: `${MOCK}/production`, platformToken: "dt0s16.MOCK.production" },
    ENVIRONMENTS[1]!,
    { ...ENVIRONMENTS[2]!, platformUrl: `${MOCK}/development` },
  ]);
  // The e2e proxy (playwright.config.ts) listens on 8797, not the default 8790.
  await app.addInitScript(() => localStorage.setItem("dmm.platformProxy", "http://127.0.0.1:8797"));
  await app.goto("/#/api");
  await app.getByPlaceholder("Filter…").fill("List all documents accessible to you");
  await app.locator("tbody tr").first().click();
  await expect(app.locator(".notice", { hasText: "npm run proxy" })).toBeVisible();
  await app.getByRole("checkbox", { name: "Staging" }).check();
  await app.getByRole("checkbox", { name: "Development" }).check();
  await app.getByRole("button", { name: "Send to 3 environments" }).click();
  await expect(app.locator(".api-outcome")).toHaveCount(3);
  await expect(app.locator(".api-outcome", { hasText: "Production" })).toContainText("Plant overview");
  await expect(app.locator(".api-outcome", { hasText: "Development" })).toContainText("development-doc-1");
  await expect(app.locator(".api-outcome", { hasText: "Staging" })).toContainText("No platform URL");

  await app.getByText("Copy as curl").click();
  const curl = app.locator(".api-curl");
  await expect(curl).toContainText(`curl -sS -X GET '${MOCK}/production/platform/document/v1/documents'`);
  await expect(curl).toContainText('-H "Authorization: Bearer $DT_PLATFORM_TOKEN"');
  await expect(curl).not.toContainText("MOCK.production");
});

test("runs a ready-made DQL query through the proxy and shows the rows", async ({ app }) => {
  await withEnvironments(app, [{ ...ENVIRONMENTS[0]!, platformUrl: `${MOCK}/production`, platformToken: "dt0s16.MOCK.production" }]);
  await app.addInitScript(() => localStorage.setItem("dmm.platformProxy", "http://127.0.0.1:8797"));
  await app.goto("/#/dql");
  await app.getByLabel("Query").selectOption({ label: "Active problems" });
  await expect(app.getByLabel("DQL", { exact: true })).toHaveValue(/dt\.davis\.problems/);
  await app.getByRole("button", { name: "Run on Production" }).click();
  await expect(app.locator("tbody tr")).toHaveCount(1);
  await expect(app.locator("tbody")).toContainText("dt.davis.problems");
});

test("a DQL query without a platform token or proxy says what is missing", async ({ app }) => {
  await withEnvironments(app, [{ ...ENVIRONMENTS[0]!, platformUrl: `${MOCK}/production` }, { ...ENVIRONMENTS[1]!, platformUrl: `${MOCK}/staging`, platformToken: "dt0s16.MOCK.x" }]);
  await app.addInitScript(() => localStorage.setItem("dmm.platformProxy", "http://127.0.0.1:8799"));
  await app.goto("/#/dql");
  await app.getByRole("button", { name: "Run on Production" }).click();
  await expect(app.locator(".notice.bad")).toContainText("platform token");
  await app.getByRole("combobox", { name: "Environment" }).selectOption("env-stage");
  await app.getByRole("button", { name: "Run on Staging" }).click();
  await expect(app.locator(".notice.bad")).toContainText("npm run proxy");
});

test("API explorer explains a stopped proxy", async ({ app }) => {
  await withEnvironments(app, [{ ...ENVIRONMENTS[0]!, platformUrl: `${MOCK}/production`, platformToken: "dt0s16.MOCK.production" }]);
  await app.goto("/#/api");
  await app.getByPlaceholder("Filter…").fill("List all documents accessible to you");
  await app.locator("tbody tr").first().click();
  await app.getByLabel("Platform proxy").fill("http://127.0.0.1:8799");
  await app.getByRole("button", { name: "Send to 1 environment" }).click();
  await expect(app.locator(".api-outcome")).toContainText("Cannot reach the DMM platform proxy at http://127.0.0.1:8799");
});

test("switches the monitoring mode of hosts pasted as a CSV table, with a preview and the API's answers", async ({ app }) => {
  await withEnvironments(app);
  await app.goto("/#/hosts");
  await expect(app.locator("tbody tr")).toHaveCount(24);
  await app.getByRole("button", { name: "Select from list…" }).click();
  const paste = app.getByRole("dialog", { name: "Select hosts from a list" });
  await paste.getByLabel("Hosts").fill("Server,Owner\ncheckout-production-01,team-a\nCATALOG-PRODUCTION-04,team-b\nghost-99,team-c");
  await expect(paste).toContainText("2 found, 1 not found");
  await expect(paste).toContainText("Hosts taken from: Server");
  await expect(paste).toContainText("first row skipped as column titles");
  await expect(paste.getByLabel("Preview of the change")).toContainText("catalog-production-04");
  await expect(paste).toContainText("Not found: ghost-99");
  await paste.getByRole("button", { name: "Select 2 hosts" }).click();

  await app.getByLabel("Monitoring mode").selectOption("DISCOVERY");
  const confirmDialog = app.getByRole("dialog", { name: "Switch 2 host(s) to Discovery?" });
  await expect(confirmDialog.getByLabel("Preview of the change")).toContainText("Full stack → Discovery");
  await expect(confirmDialog.getByLabel("Preview of the change")).toContainText("Infra only → Discovery");
  await confirmDialog.getByRole("button", { name: "Switch" }).click();
  const results = app.getByRole("dialog", { name: "Switched to Discovery" });
  await expect(results.getByRole("status")).toHaveText("All 2 OK.");
  await expect(results.getByLabel("API responses")).toContainText("checkout-production-01");
});

test("search finds an action and opens the page where it is done", async ({ app }) => {
  await withEnvironments(app);
  await app.goto("/#/problems");
  await app.keyboard.press("Control+k");
  await app.getByLabel("Search pages and actions").fill("paste csv");
  await app.keyboard.press("Enter");
  await expect(app).toHaveURL(/#\/hosts\?paste=1$/);
  await expect(app.getByRole("dialog", { name: "Select hosts from a list" })).toBeVisible();
  await app.keyboard.press("Escape");
  await app.getByRole("button", { name: "Search (Ctrl+K)" }).click();
  await app.getByLabel("Search pages and actions").fill("maintenance");
  await app.getByRole("listbox", { name: "Results" }).getByRole("option", { name: /Delete expired maintenance windows/ }).click();
  await expect(app).toHaveURL(/#\/maintenance$/);
});

test("saves an own DQL query, keeps it after a reload, finds it in search and deletes it", async ({ app }) => {
  await withEnvironments(app);
  await app.goto("/#/dql");
  await app.getByLabel("DQL", { exact: true }).fill("fetch logs | limit 3");
  app.once("dialog", (d) => void d.accept("My log sample"));
  await app.getByRole("button", { name: "Save as my query…" }).click();
  const save = app.getByRole("dialog", { name: "Save “My log sample”?" });
  await expect(save.getByLabel("Preview of the change")).toContainText("new");
  await save.getByRole("button", { name: "Save" }).click();
  await app.reload();
  await app.getByLabel("Query").selectOption({ label: "My log sample" });
  await expect(app.getByLabel("DQL", { exact: true })).toHaveValue("fetch logs | limit 3");

  await app.keyboard.press("Control+k");
  await app.getByLabel("Search pages and actions").fill("my log sample");
  await expect(app.getByRole("listbox", { name: "Results" }).getByRole("option", { name: /My log sample/ })).toBeVisible();
  await app.keyboard.press("Escape");

  await app.getByRole("button", { name: "Delete" }).click();
  await app.getByRole("dialog", { name: "Delete “My log sample”?" }).getByRole("button", { name: "Delete" }).click();
  await expect(app.getByLabel("Query").locator("option", { hasText: "My log sample" })).toHaveCount(0);
});

test("workflows: runs, cancels, deactivates, copies to other environments, exports, imports and moves to trash", async ({ app }) => {
  await withEnvironments(app, [
    { ...ENVIRONMENTS[0]!, platformUrl: `${MOCK}/production`, platformToken: "dt0s16.MOCK.production" },
    ENVIRONMENTS[1]!,
    { ...ENVIRONMENTS[2]!, platformUrl: `${MOCK}/development`, platformToken: "dt0s16.MOCK.development" },
  ]);
  await app.addInitScript(() => localStorage.setItem("dmm.platformProxy", "http://127.0.0.1:8797"));
  await app.goto("/#/workflows");
  await expect(app.locator("main h1")).toHaveText("Workflows");
  const workflow = (title: string) => app.locator("tr", { hasText: title }).first();
  await expect(workflow("Manual cleanup")).toContainText("inactive");
  await expect(workflow("Restart on problem")).toContainText("error");
  await expect(app.locator("tr", { hasText: "Task report failed" })).toContainText("42");

  // Run a deactivated workflow by hand, then cancel the execution it started.
  await workflow("Manual cleanup").getByLabel("Select row").check();
  await app.getByRole("button", { name: "Run now" }).click();
  await app.getByRole("dialog").getByRole("button", { name: "Run", exact: true }).click();
  const started = app.getByRole("dialog", { name: "Workflows started" });
  await expect(started.getByLabel("API responses")).toContainText("started execution production-wf-3-ex-");
  await started.getByRole("button", { name: "Close" }).last().click();
  const execution = app.locator("tr", { hasText: "Manual cleanup" }).last();
  await expect(execution).toContainText("running");
  await workflow("Manual cleanup").getByLabel("Select row").uncheck();
  await execution.getByLabel("Select row").check();
  await app.getByRole("button", { name: "Cancel 1 running execution" }).click();
  await app.getByRole("dialog").getByRole("button", { name: "Cancel executions" }).click();
  await app.getByRole("dialog", { name: "Executions cancelled" }).getByRole("button", { name: "Close" }).last().click();
  await expect(execution).toContainText("cancelled");

  // Deactivate one.
  await workflow("Restart on problem").getByLabel("Select row").check();
  await app.getByRole("button", { name: "Deactivate" }).click();
  await app.getByRole("dialog").getByRole("button", { name: "Deactivate", exact: true }).click();
  await app.getByRole("dialog", { name: "Workflows deactivated" }).getByRole("button", { name: "Close" }).last().click();
  await expect(workflow("Restart on problem")).toContainText("inactive");

  // Copy two: development already has "Nightly host report"; staging has no platform URL.
  await workflow("Restart on problem").getByLabel("Select row").check();
  await workflow("Nightly host report").getByLabel("Select row").check();
  await app.getByRole("button", { name: "Copy to environments…" }).click();
  const dialog = app.getByRole("dialog", { name: /Copy 2 workflows/ });
  await dialog.getByLabel("Staging").check();
  await dialog.getByLabel("Development").check();
  await dialog.getByRole("button", { name: "Copy to 2 environments" }).click();
  await app.getByRole("dialog").filter({ hasText: "The originals stay" }).getByRole("button", { name: "Copy", exact: true }).click();
  await expect(dialog.getByText(/Development: 1 created, 1 skipped/)).toBeVisible();
  await expect(dialog.locator("li", { hasText: "Staging" })).toContainText(/1 failed.*platform/is);

  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();

  // Export both, then import the file back: the copies arrive deactivated.
  const [file] = await Promise.all([app.waitForEvent("download"), app.getByRole("button", { name: "Export", exact: true }).click()]);
  const exported = JSON.parse(readFileSync(await file.path(), "utf8")) as { title: string; tasks?: unknown }[];
  expect(exported.map((w) => w.title).sort()).toEqual(["Nightly host report", "Restart on problem"]);
  expect(exported[0]!.tasks).toBeTruthy();
  const [chooser] = await Promise.all([app.waitForEvent("filechooser"), app.getByRole("button", { name: "Import JSON…" }).click()]);
  await chooser.setFiles({ name: "workflows.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify([{ ...exported[0]!, title: "Imported report" }])) });
  await expect(app.getByRole("dialog").getByLabel("Preview of the change")).toContainText("new, deactivated");
  await app.getByRole("dialog").getByRole("button", { name: "Import", exact: true }).click();
  await app.getByRole("dialog", { name: "Workflows imported" }).getByRole("button", { name: "Close" }).last().click();
  await expect(workflow("Imported report")).toContainText("inactive");

  // Move the imported one to the trash.
  await workflow("Imported report").getByLabel("Select row").check();
  await app.getByRole("button", { name: "Move to trash" }).click();
  await app.getByRole("dialog").getByRole("button", { name: "Move to trash" }).click();
  await app.getByRole("dialog", { name: "Workflows moved to trash" }).getByRole("button", { name: "Close" }).last().click();
  await expect(app.locator("tr", { hasText: "Imported report" })).toHaveCount(0);
});

test("workflows: admin mode shows everyone's, and owner and visibility change together", async ({ app }) => {
  await withEnvironments(app, [{ ...ENVIRONMENTS[0]!, platformUrl: `${MOCK}/production`, platformToken: "dt0s16.MOCK.production" }]);
  await app.addInitScript(() => localStorage.setItem("dmm.platformProxy", "http://127.0.0.1:8797"));
  await app.goto("/#/workflows");
  await expect(app.locator("tr", { hasText: "Manual cleanup" }).first()).toBeVisible();
  const payroll = app.locator("tr", { hasText: "Payroll sync" });
  await expect(payroll).toHaveCount(0);
  await app.getByLabel("Workflow admin mode").check();
  await expect(payroll).toContainText("private");

  await payroll.getByLabel("Select row").check();
  await app.getByRole("button", { name: "Owner and visibility…" }).click();
  const dialog = app.getByRole("dialog", { name: "Owner and visibility of 1 workflow" });
  await expect(dialog.getByRole("button", { name: "Review…" })).toBeDisabled();
  await dialog.getByRole("combobox", { name: "Owner" }).selectOption("GROUP");
  await dialog.getByLabel(/Group ID/).fill("finance-team");
  await dialog.getByRole("combobox", { name: "Visibility" }).selectOption("public");
  await dialog.getByRole("button", { name: "Review…" }).click();
  const review = app.getByRole("dialog", { name: "Change 1 workflow?" });
  await expect(review).toContainText("owner finance-user → group finance-team, private → public");
  await review.getByRole("button", { name: "Change", exact: true }).click();
  await app.getByRole("dialog", { name: "Workflows changed" }).getByRole("button", { name: "Close" }).last().click();
  await expect(payroll).toContainText("finance-team group");
  await app.getByLabel("Workflow admin mode").uncheck();
  await expect(payroll).toContainText("public");
});

test("workflows without a platform token say what is missing", async ({ app }) => {
  await withEnvironments(app, [{ ...ENVIRONMENTS[0]!, platformUrl: `${MOCK}/production` }]);
  await app.goto("/#/workflows");
  await expect(app.locator(".error-box").first()).toContainText("platform token");
});

test("lists which entities are in maintenance and looks up pasted names", async ({ app }) => {
  await withEnvironments(app, [ENVIRONMENTS[1]!]);
  await app.goto("/#/maintenance");
  await app.getByRole("button", { name: "Entities in maintenance…" }).click();
  const dialog = app.getByRole("dialog", { name: "Entities in maintenance" });
  // Covered twice: by its ID, and by the monthly window's filter.
  const twice = dialog.locator("tbody tr", { hasText: "search-staging-02" });
  await expect(twice).toContainText("In maintenance");
  await expect(twice).toContainText(/Database upgrade.*Patch Tuesday/);
  await expect(dialog).toContainText("Covering the whole environment");
  await expect(dialog).toContainText("Black Friday freeze");
  await expect(dialog).not.toContainText("Storage migration");
  await dialog.getByLabel(/Only these/).fill("search-staging-02\nno-such-host");
  await expect(dialog.locator("tbody tr")).toHaveCount(1);
  await expect(dialog.getByRole("status")).toHaveText(/no-such-host/);
});

test("backs up all settings and restores what was changed or deleted", async ({ app }) => {
  await withEnvironments(app, [ENVIRONMENTS[2]!]);
  await app.goto("/#/settings?schema=builtin:tags.auto-tagging");
  const downloading = app.waitForEvent("download");
  await app.getByRole("button", { name: "Back up all settings" }).click();
  const file = await (await downloading).path();
  const backup = JSON.parse(readFileSync(file, "utf8")) as { objects: { schemaId: string }[]; failed: unknown[] };
  expect(new Set(backup.objects.map((o) => o.schemaId)).size).toBeGreaterThan(4);
  expect(backup.failed).toEqual([]);

  // Earlier tests may have left a second rule with this name; only one is deleted.
  const rows = app.locator("tbody tr", { hasText: "Kubernetes namespace" });
  const before = await rows.count();
  await rows.first().getByRole("checkbox").check();
  await app.getByRole("button", { name: "Delete", exact: true }).click();
  await app.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  const deleted = app.getByRole("dialog", { name: "Objects deleted" });
  await expect(deleted.getByRole("status")).toHaveText(/OK/);
  await deleted.getByRole("button", { name: "Close" }).last().click();
  await expect(rows).toHaveCount(before - 1);

  const choosing = app.waitForEvent("filechooser");
  await app.getByRole("button", { name: "Restore backup…" }).click();
  await (await choosing).setFiles({ name: "backup.json", mimeType: "application/json", buffer: readFileSync(file) });
  const dialog = app.getByRole("dialog", { name: "Restore from backup" });
  await expect(dialog.getByRole("status")).toContainText("0 changed, 1 missing");
  await dialog.locator("tbody tr", { hasText: "Kubernetes namespace" }).getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Restore…" }).click();
  await app.getByRole("dialog", { name: /Restore 1 object/ }).getByRole("button", { name: "Restore", exact: true }).click();
  const restored = app.getByRole("dialog", { name: "Objects restored" });
  await expect(restored.getByRole("status")).toHaveText(/OK/);
  await restored.getByRole("button", { name: "Close" }).last().click();
  await expect(dialog.getByRole("status")).toContainText("0 changed, 0 missing");
});

test("adds a scope to a token, keeping the ones it has, and enables a disabled one", async ({ app }) => {
  await withEnvironments(app, [ENVIRONMENTS[2]!]);
  await app.goto("/#/tokens");
  const row = app.locator("tbody tr", { hasText: "ci-pipeline" });
  await row.getByRole("checkbox").check();
  await expect(app.getByRole("button", { name: "Enable", exact: true })).toBeDisabled();
  await app.getByRole("button", { name: "Change scopes…" }).click();
  const dialog = app.getByRole("dialog", { name: "Scopes of 1 token(s)" });
  await dialog.getByLabel(/events\.ingest/).check();
  const sent = app.waitForRequest((r) => r.method() === "PUT" && r.url().includes("/apiTokens/"));
  await dialog.getByRole("button", { name: "Review…" }).click();
  await app.getByRole("dialog", { name: /Change the scopes of 1/ }).getByRole("button", { name: "Change", exact: true }).click();
  expect((await sent).postDataJSON()).toEqual({ scopes: ["metrics.ingest", "events.ingest"] });
  await app.getByRole("dialog", { name: "Token scopes changed" }).getByRole("button", { name: "Close" }).last().click();

  await app.getByRole("button", { name: "Disable", exact: true }).click();
  await app.getByRole("dialog").getByRole("button", { name: "Disable" }).click();
  await app.getByRole("dialog", { name: "Tokens disabled" }).getByRole("button", { name: "Close" }).last().click();
  await expect(row).toContainText("disabled");
  await row.getByRole("checkbox").check();
  await app.getByRole("button", { name: "Enable", exact: true }).click();
  await app.getByRole("dialog").getByRole("button", { name: "Enable" }).click();
  await expect(app.getByRole("dialog", { name: "Tokens enabled" }).getByRole("status")).toHaveText(/OK/);
});
