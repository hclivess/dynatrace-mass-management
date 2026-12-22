// A stand-in for the Dynatrace Environment API with invented data. Used by the end-to-end
// self-test (through mock/server.mjs), for the README screenshots, and by the "Try it with sample
// data" button, where it runs inside the browser. Every name and number here is made up.

const HOUR = 3_600_000;
const now = Date.now();

function seeded(seed) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

function makeEnvironment(name, hostCount, seed) {
  const rnd = seeded(seed);
  const groups = ["checkout", "search", "payments", "catalog", "edge"];
  const hosts = Array.from({ length: hostCount }, (_, i) => {
    const group = groups[i % groups.length];
    const id = `HOST-${(0xa1b2c3d4e5f60000n + BigInt(seed * 1000 + i)).toString(16).toUpperCase()}`;
    return {
      entityId: id,
      displayName: `${group}-${name}-${String(i + 1).padStart(2, "0")}`,
      type: "HOST",
      lastSeenTms: now - Math.floor(rnd() * 20) * 60_000,
      firstSeenTms: now - 90 * 24 * HOUR,
      tags: [
        { context: "CONTEXTLESS", key: "env", value: name, stringRepresentation: `env:${name}` },
        { context: "CONTEXTLESS", key: "team", value: group, stringRepresentation: `team:${group}` },
      ],
      managementZones: [{ id: "1", name: `${group} (${name})` }],
      properties: {
        monitoringMode: i % 7 === 3 ? "INFRA_ONLY" : "FULL_STACK",
        hostGroupName: group,
        osType: i % 4 === 0 ? "WINDOWS" : "LINUX",
        installerVersion: "1.329.48.20260918-143044",
      },
    };
  });
  const settings = [
    setting("builtin:tags.auto-tagging", "Owner from host group", { name: "Owner from host group", rules: [{ enabled: true, type: "ME", valueFormat: "{HostGroup:Name}", valueNormalization: "Leave text as-is", attributeRule: { entityType: "HOST", conditions: [] } }] }),
    setting("builtin:tags.auto-tagging", "Environment", { name: "Environment", rules: [{ enabled: true, type: "SELECTOR", entitySelector: 'type("HOST")', valueFormat: name, valueNormalization: "Leave text as-is" }] }),
    setting("builtin:tags.auto-tagging", "Kubernetes namespace", { name: "Kubernetes namespace", rules: [] }),
    setting("builtin:alerting.maintenance-window", "Patch Tuesday", { enabled: true, generalProperties: { name: "Patch Tuesday", maintenanceType: "PLANNED", suppression: "DETECT_PROBLEMS_DONT_ALERT", disableSyntheticMonitorExecution: false }, schedule: { scheduleType: "MONTHLY", monthlyRecurrence: { dayOfMonth: 14, timeWindow: { startTime: "22:00:00", endTime: "23:30:00", timeZone: "UTC" }, recurrenceRange: { scheduleStartDate: "2026-01-01", scheduleEndDate: "2027-12-31" } } }, filters: [{ entityType: "HOST", entityTags: [`team:${groups[0]}`], managementZones: [] }] }),
    maintenance("Database upgrade", now - 2 * HOUR, now + 3 * HOUR, [hosts[1].entityId, hosts[2].entityId]),
    maintenance("Storage migration", now - 20 * 24 * HOUR, now - 19 * 24 * HOUR, [hosts[3].entityId]),
    maintenance("Datacenter move", now - 40 * 24 * HOUR, now - 39 * 24 * HOUR, []),
    maintenance("Black Friday freeze", now + 5 * 24 * HOUR, now + 6 * 24 * HOUR, []),
    setting("builtin:os-services-monitoring", "Print spooler", { name: "Print spooler", enabled: true, system: "WINDOWS" }, hosts[0].entityId),
    setting("builtin:management-zones", "checkout", { name: "checkout", rules: [] }),
    setting("builtin:alerting.profile", "Payments on-call", { name: "Payments on-call", managementZone: null, severityRules: [{ severityLevel: "AVAILABILITY", delayInMinutes: 0, tagFilterIncludeMode: "NONE" }, { severityLevel: "ERROR", delayInMinutes: 5, tagFilterIncludeMode: "NONE" }], eventFilters: [] }),
    setting("builtin:alerting.profile", "Search on-call", { name: "Search on-call", managementZone: null, severityRules: [{ severityLevel: "AVAILABILITY", delayInMinutes: 0, tagFilterIncludeMode: "NONE" }], eventFilters: [] }),
    setting("builtin:alerting.profile", "Night shift", { name: "Night shift", managementZone: null, severityRules: [{ severityLevel: "AVAILABILITY", delayInMinutes: 15, tagFilterIncludeMode: "NONE" }], eventFilters: [] }),
    setting("builtin:availability.process-group-alerting", "Alert if any instance is unavailable", { enabled: true, alertingMode: "ON_PGI_UNAVAILABILITY" }, `PROCESS_GROUP-${seed}00000000000001`),
    ...hosts.slice(0, Math.ceil(hostCount / 6)).map((h) => setting("builtin:host.monitoring", "Monitoring disabled", { enabled: false }, h.entityId)),
  ];
  const problems = Array.from({ length: Math.max(1, Math.floor(hostCount / 5)) }, (_, i) => ({
    problemId: `${seed}${i}-problem`,
    displayId: `P-2610${seed}${String(i).padStart(2, "0")}`,
    title: ["High CPU", "Response time degradation", "Failure rate increase", "Disk space low", "Process unavailable"][i % 5],
    status: i % 3 === 2 ? "CLOSED" : "OPEN",
    severityLevel: ["RESOURCE_CONTENTION", "PERFORMANCE", "ERROR", "RESOURCE_CONTENTION", "AVAILABILITY"][i % 5],
    impactLevel: i % 2 ? "SERVICES" : "INFRASTRUCTURE",
    startTime: now - (i + 1) * 47 * 60_000,
    endTime: -1,
    affectedEntities: [{ entityId: { id: hosts[i % hosts.length].entityId }, name: hosts[i % hosts.length].displayName }],
    rootCauseEntity: { name: hosts[i % hosts.length].displayName },
  }));
  return {
    name,
    seed,
    hosts,
    settings,
    problems,
    activeGates: [
      { id: `ag-${seed}-1`, hostname: `ag-${name}-01`, version: "1.329.30", type: "ENVIRONMENT", osType: "LINUX", networkZone: "default", group: "default", autoUpdateStatus: "UP2DATE", offlineSince: null, modules: [{ type: "KUBERNETES", enabled: true }, { type: "EXTENSIONS_V2", enabled: true }] },
      { id: `ag-${seed}-2`, hostname: `ag-${name}-02`, version: "1.327.12", type: "ENVIRONMENT", osType: "LINUX", networkZone: "default", group: "datacenter-2", autoUpdateStatus: "OUTDATED", offlineSince: seed === 2 ? now - 5 * HOUR : null, modules: [{ type: "SYNTHETIC", enabled: true }, { type: "EXTENSIONS_V2", enabled: true }] },
    ],
    slos: [
      { id: `slo-${seed}-1`, name: "Checkout availability", enabled: true, status: "SUCCESS", evaluatedPercentage: 99.962, errorBudget: 0.462, target: 99.5, warning: 99.8, timeframe: "-1w" },
      { id: `slo-${seed}-2`, name: "Search latency under 300 ms", enabled: true, status: seed === 2 ? "FAILURE" : "WARNING", evaluatedPercentage: seed === 2 ? 97.1 : 99.61, errorBudget: seed === 2 ? -1.9 : 0.11, target: 99, warning: 99.7, timeframe: "-1w" },
    ],
    vulnerabilities: Array.from({ length: seed + 2 }, (_, i) => ({
      securityProblemId: `sp-${seed}-${i}`,
      displayId: `S-${400 + seed * 10 + i}`,
      title: ["Remote code execution", "Denial of service", "Information exposure", "Improper input validation"][i % 4],
      status: "OPEN",
      muted: false,
      technology: ["JAVA", "NODE_JS", "DOTNET", "PYTHON"][i % 4],
      cveIds: [`CVE-2026-${10000 + seed * 37 + i}`],
      firstSeenTimestamp: now - (i + 2) * 24 * HOUR,
      riskAssessment: { riskLevel: ["CRITICAL", "HIGH", "MEDIUM", "LOW"][i % 4], riskScore: [9.8, 7.5, 5.3, 3.1][i % 4] },
    })),
    monitors: [
      { entityId: `SYNTHETIC_TEST-${seed}001`, name: "Checkout journey", type: "BROWSER", enabled: true, frequencyMin: 15, locations: ["GEOLOCATION-9999453BE4BDB3CD"], tags: [{ context: "CONTEXTLESS", key: "team", value: "checkout", source: "USER" }], anomalyDetection: { outageHandling: { globalOutage: true, localOutage: false, retryOnError: true }, loadingTimeThresholds: { enabled: false } }, script: { type: "clickpath", version: "1.0", events: [{ type: "navigate", url: "https://shop.example.com" }] }, events: [{ entityId: `SYNTHETIC_TEST_STEP-${seed}1`, name: "Loading of shop" }] },
      { entityId: `HTTP_CHECK-${seed}002`, name: "API health", type: "HTTP", enabled: name !== "staging", frequencyMin: 5, locations: ["GEOLOCATION-9999453BE4BDB3CD"], tags: [], anomalyDetection: { outageHandling: { globalOutage: true, localOutage: true } }, script: { version: "1.0", requests: [{ url: "https://api.example.com/health", method: "GET" }] }, requests: [{ entityId: `HTTP_CHECK_STEP-${seed}2`, name: "health" }] },
    ],
    dashboards: [
      { id: `d-${seed}-1`, dashboardMetadata: { name: "Shop overview", owner: "ops@example.com", shared: true }, tiles: [] },
      { id: `d-${seed}-2`, dashboardMetadata: { name: "Host health", owner: "former.colleague@example.com", shared: false }, tiles: [] },
    ],
    tokens: [{ id: `dt0c01.MOCKEXP${seed}`, name: "ci-pipeline", enabled: true, owner: "ops@example.com", scopes: ["metrics.ingest"], creationDate: new Date(now - 80 * 24 * HOUR).toISOString(), lastUsedDate: new Date(now - 2 * HOUR).toISOString(), expirationDate: new Date(now + 9 * 24 * HOUR).toISOString() }, { id: `dt0c01.MOCK${seed}`, name: "dmm", enabled: true, owner: "ops@example.com", scopes: ["entities.read", "settings.read", "settings.write", "problems.read", "metrics.read"], creationDate: new Date(now - 30 * 24 * HOUR).toISOString(), lastUsedDate: new Date(now).toISOString() }],
  };
}

/** A one-off maintenance window, written in UTC wall-clock time like the schema stores it. */
function maintenance(name, from, to, entityIds) {
  const wall = (ms) => new Date(ms).toISOString().slice(0, 19);
  return setting("builtin:alerting.maintenance-window", name, {
    enabled: true,
    generalProperties: { name, description: "", maintenanceType: "PLANNED", suppression: "DONT_DETECT_PROBLEMS", disableSyntheticMonitorExecution: false },
    schedule: { scheduleType: "ONCE", onceRecurrence: { startTime: wall(from), endTime: wall(to), timeZone: "UTC" } },
    filters: entityIds.map((entityId) => ({ entityId, entityTags: [], managementZones: [] })),
  });
}

function setting(schemaId, summary, value, scope = "environment") {
  return { objectId: crypto.randomUUID(), schemaId, schemaVersion: "1.0", scope, summary, value, modificationInfo: { lastModifiedTime: now - 3 * 24 * HOUR, lastModifiedBy: "ops@example.com" } };
}


const PERSONAL_SCOPES = ["activeGates.read", "apiTokens.read", "apiTokens.write", "entities.read", "entities.write", "events.ingest", "events.read", "extensionConfigurations.read", "extensionConfigurations.write", "extensions.read", "extensions.write", "metrics.read", "networkZones.read", "networkZones.write", "oneAgents.read", "problems.read", "problems.write", "releases.read", "securityProblems.read", "securityProblems.write", "settings.read", "settings.write", "slo.read", "slo.write"];
const CLASSIC_ONLY_SCOPES = ["ReadConfig", "WriteConfig", "auditLogs.read", "logs.read", "ReadSyntheticData", "ExternalSyntheticIntegration"];

const SCHEMAS = [
  ["builtin:tags.auto-tagging", "Automatically applied tags"],
  ["builtin:alerting.maintenance-window", "Maintenance windows"],
  ["builtin:management-zones", "Management zones"],
  ["builtin:alerting.profile", "Problem alerting profiles"],
  ["builtin:problem.notifications", "Problem notifications"],
  ["builtin:anomaly-detection.metric-events", "Metric events"],
  ["builtin:os-services-monitoring", "OS services monitoring"],
  ["builtin:processavailability", "Process availability"],
  ["builtin:availability.process-group-alerting", "Process group availability monitoring"],
  ["builtin:host.monitoring", "Monitoring"],
  ["builtin:host.monitoring.mode", "Monitoring mode"],
  ["builtin:logmonitoring.log-storage-settings", "Log storage"],
].map(([schemaId, displayName]) => ({ schemaId, displayName, latestSchemaVersion: "1.0" }));

const METRICS = [
  ["builtin:host.cpu.usage", "CPU usage %", "Percent"],
  ["builtin:host.mem.usage", "Memory used %", "Percent"],
  ["builtin:host.disk.free", "Disk available %", "Percent"],
  ["builtin:service.response.time", "Response time", "MicroSecond"],
  ["builtin:service.requestCount.total", "Request count", "Count"],
  ["builtin:service.errors.total.rate", "Failure rate", "Percent"],
].map(([metricId, displayName, unit]) => ({ metricId, displayName, unit }));

// ---------------------------------------------------------------------------


// Like Dynatrace, a follow-up request carries only nextPageKey; the key encodes the original
// query so the handler sees the same filters again.
function page(items, key, url, pageSize = 100) {
  const start = Number(url.searchParams.get("_start") ?? 0);
  const size = Number(url.searchParams.get("pageSize") ?? pageSize) || pageSize;
  const slice = items.slice(start, start + size);
  const following = new URLSearchParams(url.searchParams);
  following.set("_start", String(start + size));
  const next = start + size < items.length ? btoa(following.toString()) : null;
  return { totalCount: items.length, pageSize: size, nextPageKey: next, [key]: slice };
}

function selectorIds(selector) {
  return [...(selector ?? "").matchAll(/"([A-Z]+-[0-9A-F]+)"/g)].map((m) => m[1]);
}

function series(seed, points = 96) {
  const rnd = seeded(seed);
  const step = 15 * 60_000;
  const start = now - points * step;
  let v = 20 + rnd() * 40;
  const timestamps = [];
  const values = [];
  for (let i = 0; i < points; i++) {
    v = Math.min(98, Math.max(2, v + (rnd() - 0.5) * 8 + Math.sin(i / 10) * 1.5));
    timestamps.push(start + i * step);
    values.push(Math.round(v * 100) / 100);
  }
  return { timestamps, values };
}

// Extensions: each environment is at a different point of the same rollout.
const SNMP = "com.dynatrace.extension.snmp-generic";
const QUEUE = "custom:com.example.queue-depth";

function sampleExtensions(seed) {
  const version = (extensionName, version, active) => ({ extensionName, version, author: { name: extensionName === SNMP ? "Dynatrace" : "Platform team" }, active });
  if (seed === 1) return [version(SNMP, "2.4.1", true), version(SNMP, "2.5.0", false), version(QUEUE, "1.0.3", true)];
  if (seed === 2) return [version(SNMP, "2.4.1", false), version(SNMP, "2.5.0", true), version(QUEUE, "1.0.3", true)];
  return [version(SNMP, "2.5.0", true), version(QUEUE, "1.0.3", false), version(QUEUE, "1.1.0", true)];
}

function sampleExtensionConfigs(seed) {
  const snmp = (n, description, version, scope) => ({
    objectId: `cfg-snmp-${seed}-${n}`, extension: SNMP, scope,
    value: { enabled: true, description, version, activationContext: "REMOTE", featureSets: version === "2.4.1" ? ["default", "if-mib"] : ["default", "interfaces"], snmp: { devices: [{ ip: `192.0.2.${seed * 10 + n}`, port: 161 }], authentication: { type: "SNMPv3", userName: "monitoring", useCredentialVault: false, authPassword: `sample-${seed}-${n}` } } },
  });
  return [
    snmp(1, "Core switches", seed === 3 ? "2.5.0" : "2.4.1", "ag_group-default"),
    snmp(2, "Access switches", seed === 1 ? "2.4.1" : "2.5.0", "ag_group-default"),
    { objectId: `cfg-queue-${seed}-1`, extension: QUEUE, scope: "ag_group-default", value: { enabled: true, description: "Order queues", version: seed === 3 ? "1.1.0" : "1.0.3", activationContext: "REMOTE", featureSets: ["default"], endpoint: { url: "https://queue.example.com", useCredentialVault: true, credentialVaultId: "CREDENTIALS_VAULT-0000000000000001" } } },
    { objectId: `cfg-queue-${seed}-2`, extension: QUEUE, scope: `HOST-A1B2C3D4E5F6${seed}000`, value: { enabled: false, description: "Local test queue", version: "1.0.3", activationContext: "LOCAL", featureSets: ["default"] } },
  ];
}

function featureSetsOf(extension) {
  if (extension.extensionName === SNMP) return extension.version === "2.4.1" ? ["default", "if-mib", "qos"] : ["default", "interfaces", "qos"];
  return ["default"];
}

const SNMP_SCHEMA = {
  properties: { enabled: { type: "boolean" }, description: { type: "text" }, version: { type: "text" }, snmp: { type: { $ref: "#/types/snmp" } } },
  types: {
    snmp: { type: "object", properties: { devices: { type: "list", items: { type: { $ref: "#/types/device" } } }, authentication: { type: { $ref: "#/types/authentication" } } } },
    device: { type: "object", properties: { ip: { type: "text" }, port: { type: "integer" } } },
    authentication: { type: "object", properties: { type: { type: "text" }, userName: { type: "text" }, useCredentialVault: { type: "boolean" }, authPassword: { type: "secret", precondition: { type: "EQUALS", property: "useCredentialVault", expectedValue: false } } } },
  },
};

const HIDDEN = "***169***";

/** A configuration as the API returns it, with its password hidden. */
function shownConfig({ objectId, scope, value }) {
  const copy = structuredClone(value);
  if (copy.snmp?.authentication?.authPassword) copy.snmp.authentication.authPassword = HIDDEN;
  return { objectId, scope, value: copy };
}

/** What is wrong with a configuration, or null. */
function configProblem(value, versions) {
  const version = versions.find((x) => x.version === value?.version);
  if (!version) return `Version ${value?.version} is not installed`;
  const unknown = (value.featureSets ?? []).filter((f) => !featureSetsOf(version).includes(f));
  return unknown.length ? `Unknown feature set ${unknown.join(", ")}` : null;
}

function route(e, method, path, url, body, accept) {
  const ok = (data, status = 200) => ({ status, body: data });

  if (method === "POST" && path === "/api/v2/apiTokens/lookup") {
    // A token with "PERSONAL" in it behaves like a personal access token: API v2 scopes only.
    const personal = String(body?.token ?? "").includes("PERSONAL");
    const scopes = personal ? PERSONAL_SCOPES : [...PERSONAL_SCOPES, ...CLASSIC_ONLY_SCOPES];
    return ok({ ...e.tokens.find((t) => t.name === "dmm") ?? e.tokens[0], personalAccessToken: personal, scopes, expirationDate: new Date(now + 60 * 24 * HOUR).toISOString() });
  }
  if (method === "GET" && path === "/api/v2/apiTokens") return ok(page(e.tokens, "apiTokens", url));

  if (method === "PUT" && path.startsWith("/api/v2/apiTokens/")) {
    const token = e.tokens.find((t) => t.id === decodeURIComponent(path.split("/").pop()));
    if (!token) return ok({ error: { code: 404, message: "Token not found" } }, 404);
    for (const key of ["name", "enabled", "scopes"]) if (body[key] !== undefined) token[key] = body[key];
    return ok(undefined, 204);
  }

  if (method === "GET" && path === "/api/v2/entities") {
    const selector = url.searchParams.get("entitySelector") ?? "";
    const ids = selectorIds(selector);
    let items = selector.includes("HOST") || ids.length ? e.hosts : [];
    if (ids.length) items = items.filter((h) => ids.includes(h.entityId));
    if (/SYNTHETIC_TEST|HTTP_CHECK/.test(selector)) {
      const kind = selector.includes("HTTP_CHECK") ? "HTTP_CHECK" : "SYNTHETIC_TEST";
      items = e.monitors.filter((m) => m.entityId.startsWith(kind)).map((m) => ({ entityId: m.entityId, displayName: m.name, type: kind, tags: (m.tags ?? []).map((t) => ({ ...t, stringRepresentation: t.value ? `${t.key}:${t.value}` : t.key })) }));
    }
    if (selector.includes("PROCESS_GROUP")) items = ["checkout-api.jar", "search-indexer", "payments-worker", "nginx"].map((n, i) => ({ entityId: `PROCESS_GROUP-${e.seed}0000000000000${i + 1}`, displayName: n, type: "PROCESS_GROUP", tags: [{ context: "CONTEXTLESS", key: "app", value: "shop", stringRepresentation: "app:shop" }], managementZones: [], lastSeenTms: now }));
    if (selector.includes("SERVICE")) items = e.hosts.slice(0, 6).map((h, i) => ({ ...h, entityId: `SERVICE-${h.entityId.slice(5)}`, displayName: ["CheckoutService", "SearchService", "PaymentGateway", "CatalogApi", "EdgeProxy", "CartService"][i], type: "SERVICE" }));
    return ok(page(items, "entities", url, 50));
  }
  if (method === "GET" && path.startsWith("/api/v2/entities/")) return ok(e.hosts.find((h) => h.entityId === path.split("/").pop()) ?? e.hosts[0]);
  if (method === "GET" && path === "/api/v2/entityTypes") return ok(page([{ type: "HOST", displayName: "Host" }, { type: "SERVICE", displayName: "Service" }, { type: "PROCESS_GROUP", displayName: "Process group" }], "types", url));
  if (path === "/api/v2/tags") {
    const ids = selectorIds(url.searchParams.get("entitySelector"));
    const hosts = e.hosts.filter((h) => ids.includes(h.entityId));
    if (method === "POST") {
            for (const h of hosts) for (const t of body.tags) h.tags.push({ context: "CONTEXTLESS", key: t.key, value: t.value, stringRepresentation: t.value ? `${t.key}:${t.value}` : t.key });
    } else if (method === "DELETE") {
      const key = url.searchParams.get("key");
      for (const h of hosts) h.tags = h.tags.filter((t) => t.key !== key);
    }
    return ok({ matchedEntitiesCount: hosts.length });
  }

  if (method === "GET" && path === "/api/v2/settings/schemas") return ok({ totalCount: SCHEMAS.length, items: SCHEMAS });
  if (method === "GET" && path.startsWith("/api/v2/settings/schemas/")) {
    const found = SCHEMAS.find((s) => s.schemaId === decodeURIComponent(path.split("/").pop()));
    if (found) return ok({ ...found, multiObject: !found.schemaId.startsWith("builtin:host.monitoring") });
  }
  if (method === "GET" && path === "/api/v2/settings/objects") {
    const ids = (url.searchParams.get("schemaIds") ?? "").split(",").filter(Boolean);
    const scopes = (url.searchParams.get("scopes") ?? "").split(",").filter(Boolean);
    const items = e.settings.filter((s) => (!ids.length || ids.includes(s.schemaId)) && (!scopes.length || scopes.includes(s.scope)));
    return ok(page(items, "items", url));
  }
  if (method === "POST" && path === "/api/v2/settings/objects") {
        const validateOnly = url.searchParams.get("validateOnly") === "true";
    const results = body.map((o) => {
      if (!o.value || typeof o.value !== "object") return { code: 400, error: { code: 400, message: "value is required" } };
      if (validateOnly) return { code: 200 };
      if (o.objectId) {
        const existing = e.settings.find((s) => s.objectId === o.objectId);
        if (existing) existing.value = o.value;
        return { code: 200, objectId: o.objectId };
      }
      const summary = o.value.name ?? o.value.generalProperties?.name ?? (o.schemaId === "builtin:host.monitoring" ? (o.value.enabled ? "Monitoring enabled" : "Monitoring disabled") : "object");
      const created = setting(o.schemaId, summary, o.value, o.scope ?? "environment");
      e.settings.push(created);
      if (o.schemaId === "builtin:host.monitoring.mode") {
        const host = e.hosts.find((h) => h.entityId === o.scope);
        if (host) host.properties.monitoringMode = o.value.monitoringMode;
      }
      return { code: 200, objectId: created.objectId };
    });
    return ok(results);
  }
  if (path.startsWith("/api/v2/settings/objects/")) {
    const id = decodeURIComponent(path.split("/").pop());
    if (method === "DELETE") {
      e.settings = e.settings.filter((s) => s.objectId !== id);
      return ok(undefined, 204);
    }
    const found = e.settings.find((s) => s.objectId === id);
    if (method === "PUT" && found) {
      found.value = body.value;
      found.summary = body.value?.generalProperties?.name ?? body.value?.name ?? found.summary;
      return ok({ code: 200, objectId: id });
    }
  }

  // Limits the real API enforces, so the self-test catches requests that would fail there.
  if (method === "GET" && path === "/api/v2/problems" && url.searchParams.has("fields") && Number(url.searchParams.get("pageSize")) > 10) {
    return ok({ error: { code: 400, message: "Page size can't be larger than 10 if the fields parameter is set." } }, 400);
  }
  if (method === "GET" && path === "/api/v2/slo" && url.searchParams.get("evaluate") === "true" && Number(url.searchParams.get("pageSize") ?? 10) > 25) {
    return ok({ error: { code: 400, message: "Exceeded the limit of 25 SLOs that can be evaluated at once." } }, 400);
  }
  if (method === "GET" && path === "/api/v2/problems") {
    const selector = url.searchParams.get("problemSelector") ?? "";
    const status = selector.match(/status\("(\w+)"\)/)?.[1];
    return ok(page(e.problems.filter((p) => !status || p.status === status), "problems", url, 50));
  }
  if (method === "POST" && /\/api\/v2\/problems\/[^/]+\/close$/.test(path)) {
    const id = decodeURIComponent(path.split("/")[4]);
    const p = e.problems.find((x) => x.problemId === id);
    if (p) p.status = "CLOSED";
    return ok({ problemId: id, closing: true });
  }
  if (method === "GET" && path === "/api/v2/events") return ok(page(e.problems.map((p, i) => ({ eventId: `ev-${i}`, eventType: i % 2 ? "CUSTOM_DEPLOYMENT" : "CPU_SATURATED", title: i % 2 ? "Release 4.2 to production" : p.title, startTime: p.startTime, status: "CLOSED", entityId: { name: p.rootCauseEntity.name } })), "events", url));
  if (method === "POST" && path === "/api/v2/events/ingest") return ok({ reportCount: 1, eventIngestResults: [{ status: "OK" }] }, 201);

  if (method === "GET" && path === "/api/v2/metrics") return ok(page(METRICS, "metrics", url));
  if (method === "GET" && path === "/api/v2/metrics/query") {
    const selector = url.searchParams.get("metricSelector") ?? "";
    const metricId = selector.split(":").slice(0, 3).join(":").replace(/:splitBy.*$/, "").replace(/:(sort|limit).*$/, "");
    const data = e.hosts.slice(0, 6).map((h, i) => ({ dimensions: [h.entityId, h.displayName], dimensionMap: { "dt.entity.host": h.entityId, "dt.entity.host.name": h.displayName }, ...series(i + 1 + e.name.length) }));
    return ok({ totalCount: data.length, resolution: "15m", result: [{ metricId, data }] });
  }

  if (method === "GET" && path === "/api/v2/slo") return ok(page(e.slos, "slo", url));
  if (method === "GET" && path === "/api/v2/securityProblems") {
    const muted = (url.searchParams.get("securityProblemSelector") ?? "").includes('muted("false")');
    const all = e.vulnerabilities.filter((v) => !muted || !v.muted);
    if (url.searchParams.get("pageSize") === "1") {
      const risky = all.filter((v) => ["CRITICAL", "HIGH"].includes(v.riskAssessment.riskLevel));
      return ok({ totalCount: risky.length, securityProblems: risky.slice(0, 1) });
    }
    return ok(page(all, "securityProblems", url));
  }
  if (method === "POST" && /\/api\/v2\/securityProblems\/[^/]+\/mute$/.test(path)) {
    const v = e.vulnerabilities.find((x) => x.securityProblemId === decodeURIComponent(path.split("/")[4]));
    if (v) v.muted = true;
    return ok(undefined, 204);
  }
  if (method === "GET" && path === "/api/v2/activeGates") return ok({ activeGates: e.activeGates });
  if (method === "GET" && path === "/api/v2/networkZones") return ok({ networkZones: [{ id: "default", description: "Default zone", numOfOneAgentsUsing: e.hosts.length, numOfConfiguredActiveGates: 2 }, { id: "eu.prague", description: "Prague data centre", alternativeZones: ["default"], numOfOneAgentsUsing: 0, numOfConfiguredActiveGates: 0 }] });
  e.extensions ??= sampleExtensions(e.seed);
  e.extensionConfigs ??= sampleExtensionConfigs(e.seed);
  if (method === "GET" && path === "/api/v2/extensions") return ok(page(e.extensions, "extensions", url));
  if (method === "POST" && path === "/api/v2/extensions") {
    // The mock cannot read the zip; every upload is the same sample extension.
    const uploaded = { extensionName: "custom:com.example.uploaded", version: "1.0.0", author: { name: "You" }, active: false, minDynatraceVersion: "1.330" };
    if (url.searchParams.get("validateOnly") !== "true" && !e.extensions.some((x) => x.extensionName === uploaded.extensionName)) e.extensions.push(uploaded);
    return ok(uploaded, 201);
  }
  const extension = path.match(/^\/api\/v2\/extensions\/([^/]+)(?:\/([^/]+))?(?:\/([^/]+))?(?:\/([^/]+))?$/);
  if (extension && extension[1] !== "schemas") {
    const name = decodeURIComponent(extension[1]);
    const versions = e.extensions.filter((x) => x.extensionName === name);
    if (!versions.length) return { status: 404, body: { error: { code: 404, message: `Extension ${name} not found` } } };
    const [, , second, third, fourth] = extension;
    if (!second && method === "GET") return ok(page(versions, "extensions", url));
    if (second === "environmentConfiguration") {
      const active = versions.find((x) => x.active);
      if (method === "GET") return active ? ok({ version: active.version }) : { status: 404, body: { error: { code: 404, message: "No active environment configuration" } } };
      if (method === "DELETE") { versions.forEach((x) => (x.active = false)); return ok({ version: active?.version }); }
      versions.forEach((x) => (x.active = x.version === body?.version));
      return ok({ version: body?.version });
    }
    if (second === "monitoringConfigurations") {
      const notFound = { status: 404, body: { error: { code: 404, message: "Monitoring configuration not found" } } };
      if (!third && method === "GET") return ok(page(e.extensionConfigs.filter((c) => c.extension === name).map(shownConfig), "items", url, 20));
      if (!third && method === "POST") {
        // Like Dynatrace: one entry per configuration, errors included.
        const answers = body.map(({ scope, value }) => {
          const problem = !scope ? "scope is required" : configProblem(value, versions);
          if (problem) return { error: { code: 400, message: problem } };
          const objectId = `cfg-${crypto.randomUUID().slice(0, 8)}`;
          e.extensionConfigs.push({ objectId, extension: name, scope, value });
          return { code: 200, objectId };
        });
        return ok(answers, answers.every((a) => a.error) ? 400 : answers.some((a) => a.error) ? 207 : 200);
      }
      const config = e.extensionConfigs.find((c) => c.extension === name && c.objectId === decodeURIComponent(third ?? ""));
      if (!config) return notFound;
      if (fourth === "status" && method === "GET") return ok({ status: "OK", timestamp: now });
      if (fourth) return notFound;
      if (method === "GET") return ok(shownConfig(config));
      if (method === "PUT") {
        const problem = configProblem(body?.value, versions);
        if (problem) return ok({ error: { code: 400, message: problem } }, 400);
        const value = structuredClone(body.value);
        if (value.snmp?.authentication?.authPassword === HIDDEN) value.snmp.authentication.authPassword = config.value.snmp.authentication.authPassword;
        config.value = value;
        return ok({ code: 200, objectId: config.objectId });
      }
      if (method === "DELETE") {
        e.extensionConfigs.splice(e.extensionConfigs.indexOf(config), 1);
        return ok(undefined, 204);
      }
    }
    const version = versions.find((x) => x.version === decodeURIComponent(second ?? ""));
    if (version && !third && method === "GET") {
      // Like Dynatrace, Accept: application/octet-stream downloads the zip; anything else is JSON.
      if (accept === "application/octet-stream") return { status: 200, body: EMPTY_ZIP, type: "application/octet-stream" };
      return ok({ ...version, fileHash: "0".repeat(64), minDynatraceVersion: "1.330", featureSets: featureSetsOf(version) });
    }
    if (version && third === "schema" && !fourth && method === "GET") return ok(name === SNMP ? SNMP_SCHEMA : { properties: {}, types: {} });
    if (version && !third && method === "DELETE") { e.extensions.splice(e.extensions.indexOf(version), 1); return ok(version); }
  }
  if (method === "GET" && path === "/api/v2/auditlogs") return ok(page(e.settings.slice(0, 8).map((s, i) => ({ logId: `log-${i}`, eventType: i % 3 ? "UPDATE" : "CREATE", category: "CONFIG", entityId: s.schemaId, user: "ops@example.com", timestamp: now - i * 3 * HOUR, success: true })), "auditLogs", url));
  if (method === "GET" && path === "/api/v2/releases") return ok(page([{ name: "checkout", product: "shop", version: "4.2.0", stage: e.name, instances: [{}, {}, {}], problemCount: 1, securityVulnerabilitiesCount: 2 }, { name: "search", product: "shop", version: "2.18.3", stage: e.name, instances: [{}, {}], problemCount: 0, securityVulnerabilitiesCount: 0 }], "releases", url));
  if (method === "GET" && path === "/api/v2/logs/search") return ok({ results: e.problems.map((p, i) => ({ timestamp: p.startTime, status: "ERROR", content: `${p.rootCauseEntity.name} worker-${i}: request failed after 3 retries (upstream timeout)` })) });

  if (method === "GET" && path === "/api/v1/oneagents") return ok({ hosts: e.hosts.map((h, i) => ({ hostInfo: { entityId: h.entityId, displayName: h.displayName, consumedHostUnits: h.properties.monitoringMode === "INFRA_ONLY" ? 0.3 : [1, 2, 4][i % 3], monitoringMode: h.properties.monitoringMode }, active: true, agentVersion: { major: 1, minor: 329, revision: 48 } })) });
  if (method === "GET" && path === "/api/v1/synthetic/locations") return ok({ locations: [
    { entityId: "GEOLOCATION-9999453BE4BDB3CD", name: "Frankfurt (AWS)", type: "PUBLIC", status: "ENABLED", cloudPlatform: "AMAZON_EC2" },
    { entityId: "GEOLOCATION-871416B95457AB88", name: "N. Virginia (Azure)", type: "PUBLIC", status: "ENABLED", cloudPlatform: "AZURE" },
    { entityId: "SYNTHETIC_LOCATION-00000000000000A1", name: "Datacenter 1 (private)", type: "PRIVATE", status: "ENABLED" },
  ] });
  if (method === "GET" && path === "/api/v1/synthetic/monitors") return ok({ monitors: e.monitors.map(({ entityId, name, type, enabled }) => ({ entityId, name, type, enabled })) });
  if (method === "POST" && path === "/api/v1/synthetic/monitors") {
    if (!body?.name) return ok({ error: { code: 400, message: "name is required" } }, 400);
    const entityId = `${body.type === "HTTP" ? "HTTP_CHECK" : "SYNTHETIC_TEST"}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    e.monitors.push({ ...body, entityId });
    return ok({ entityId, name: body.name });
  }
  if (path.startsWith("/api/v1/synthetic/monitors/")) {
    const id = decodeURIComponent(path.split("/").pop());
    const m = e.monitors.find((x) => x.entityId === id);
    if (!m) return ok({ error: { code: 404, message: `Monitor ${id} not found` } }, 404);
    if (method === "GET") return ok(m);
    if (method === "PUT") { Object.assign(m, body, { entityId: id }); return ok(undefined, 204); }
  }
  if (method === "GET" && path === "/api/config/v1/dashboards") return ok({ dashboards: e.dashboards.map((d) => ({ id: d.id, name: d.dashboardMetadata.name, owner: d.dashboardMetadata.owner })) });
  if (method === "POST" && path === "/api/config/v1/dashboards") {
    const id = `d-${crypto.randomUUID().slice(0, 8)}`;
    e.dashboards.push({ ...body, id });
    return ok({ id, name: body?.dashboardMetadata?.name }, 201);
  }
  if (path.startsWith("/api/config/v1/dashboards/")) {
    const id = decodeURIComponent(path.split("/").pop());
    const d = e.dashboards.find((x) => x.id === id);
    if (!d) return ok({ error: { code: 404, message: `Dashboard ${id} not found` } }, 404);
    if (method === "GET") return ok(d);
    if (method === "PUT") { Object.assign(d, body, { id }); return ok(undefined, 204); }
    if (method === "DELETE") { e.dashboards.splice(e.dashboards.indexOf(d), 1); return ok(undefined, 204); }
  }
  if (method === "GET" && path === "/api/config/v1/service/requestNaming") return ok({ values: [{ id: "rn-1", name: "Checkout: {Request:Name}" }] });

  return ok({ error: { code: 404, message: `The mock does not implement ${method} ${path}` } }, 404);
}

const TOKEN = /^(dt0c01\.MOCK|dt0s16\.MOCK)/;

/** The platform domain (/platform/…): a platform token as Bearer only, like Dynatrace. */
function platformRoute(e, method, path, authorization, body, query) {
  if (!/^Bearer dt0s16\.MOCK/.test(authorization ?? "")) return { status: 401, body: { error: { code: 401, message: "Platform APIs take a platform token or OAuth bearer token" } } };
  if (method === "GET" && path === "/platform/document/v1/documents") {
    const documents = ["Plant overview", "Host health", "Release board"].map((name, i) => ({ id: `${e.name}-doc-${i + 1}`, name, type: "dashboard", version: 1 }));
    return { status: 200, body: { documents, totalCount: documents.length } };
  }
  if (method === "POST" && path === "/platform/storage/query/v1/query:execute") {
    if (String(body?.query).startsWith("fetch dt.davis")) return { status: 202, body: { state: "RUNNING", requestToken: encodeURIComponent(body.query) } };
    return { status: 200, body: { state: "SUCCEEDED", result: { records: [{ query: String(body?.query ?? ""), environment: e.name }], metadata: {} } } };
  }
  if (method === "GET" && path === "/platform/storage/query/v1/query:poll") {
    return { status: 200, body: { state: "SUCCEEDED", result: { records: [{ query: decodeURIComponent(query?.get("request-token") ?? ""), environment: e.name }], metadata: {} } } };
  }
  if (path.startsWith("/platform/automation/v1/")) return automationRoute(e, method, path.slice("/platform/automation/v1".length), body, query);
  return { status: 404, body: { error: { code: 404, message: `No mock for ${method} ${path}` } } };
}

/** The workflows of one environment, made on first use; production has three, the others one. */
function workflowsOf(e) {
  if (e.automation) return e.automation;
  const make = (n, title, triggerType, isDeployed, trigger) => ({
    id: `${e.name}-wf-${n}`, title, description: `${title} (${e.name})`, isDeployed, owner: "ops-user", ownerType: "USER", actor: "ops-user", isPrivate: false,
    triggerType, trigger, type: "STANDARD", schemaVersion: 3, tasks: { report: { name: "report", action: "dynatrace.automations:run-javascript", input: { script: "export default async () => 'ok';" } } },
    modificationInfo: { lastModifiedBy: "ops@example.com", lastModifiedTime: new Date(now - n * 24 * HOUR).toISOString() },
  });
  const workflows = [make(1, "Nightly host report", "Schedule", true, { schedule: { rule: null, trigger: { type: "cron", cron: "0 2 * * *" }, timezone: "UTC", isActive: true } })];
  if (e.name === "production") {
    workflows.push(make(2, "Restart on problem", "Event", true, { eventTrigger: { isActive: true, triggerConfiguration: { type: "event", value: { query: "event.kind == \"DAVIS_PROBLEM\"" } } } }));
    workflows.push(make(3, "Manual cleanup", "Manual", false, {}));
    // Someone else's private workflow: listed only in Workflow admin mode.
    workflows.push({ ...make(4, "Payroll sync", "Manual", false, {}), owner: "finance-user", actor: "finance-user", isPrivate: true });
  }
  const executions = workflows.filter((w) => w.isDeployed).map((w, i) => ({
    id: `${w.id}-ex-1`, workflow: w.id, title: w.title, state: i === 1 ? "ERROR" : "SUCCESS", stateInfo: i === 1 ? "Task report failed" : null,
    startedAt: new Date(now - (i + 1) * HOUR).toISOString(), endedAt: new Date(now - (i + 1) * HOUR + 42_000).toISOString(), triggerType: w.triggerType, user: null,
  }));
  e.automation = { workflows, executions, next: 100 };
  return e.automation;
}

/** Shape of a workflow in a list or GET: what Dynatrace adds to the definition. */
function listed(a, w) {
  const last = a.executions.filter((x) => x.workflow === w.id).sort((x, y) => Date.parse(y.startedAt) - Date.parse(x.startedAt))[0] ?? null;
  const { actor: _actor, ...rest } = w;
  return { ...rest, lastExecution: last };
}

/** AutomationEngine paths as `@dynatrace-sdk/client-automation` 8.10.0 calls them. */
function automationRoute(e, method, path, body, query) {
  const a = workflowsOf(e);
  const admin = query.get("adminAccess") === "true";
  const json = (b, status = 200) => ({ status, body: b });
  const missing = (what) => json({ error: { code: 404, message: `${what} not found` } }, 404);
  if (path === "/workflows" && method === "GET") {
    const limit = Number(query.get("limit") ?? 100);
    const offset = Number(query.get("offset") ?? 0);
    const visible = a.workflows.filter((w) => admin || !w.isPrivate || w.owner === "token-user");
    return json({ count: visible.length, results: visible.slice(offset, offset + limit).map((w) => listed(a, w)) });
  }
  if (path === "/workflows" && method === "POST") {
    if (typeof body?.title !== "string" || !body.title.trim()) return json({ error: { code: 400, message: "title: must not be blank" } }, 400);
    if (body.id && a.workflows.some((w) => w.id === body.id)) return json({ error: { code: 409, message: "A workflow with this id exists" } }, 409);
    const w = { ...body, id: body.id ?? `${e.name}-wf-${a.next++}`, owner: "token-user", ownerType: "USER", actor: "token-user", isDeployed: body.isDeployed ?? true, triggerType: body.trigger?.schedule ? "Schedule" : body.trigger?.eventTrigger ? "Event" : "Manual", modificationInfo: { lastModifiedBy: "token-user", lastModifiedTime: new Date().toISOString() } };
    a.workflows.push(w);
    return json(listed(a, w), 201);
  }
  if (path === "/executions" && method === "GET") {
    const since = Date.parse(query.get("startedAt__gte") ?? "") || 0;
    const workflow = query.get("workflow");
    const results = a.executions.filter((x) => Date.parse(x.startedAt) >= since && (!workflow || x.workflow === workflow));
    return json({ count: results.length, results: results.slice(0, Number(query.get("limit") ?? 100)) });
  }
  const cancel = path.match(/^\/executions\/([^/]+)\/cancel$/);
  if (cancel && method === "POST") {
    const x = a.executions.find((x) => x.id === decodeURIComponent(cancel[1]));
    if (!x) return missing("Execution");
    if (x.state !== "RUNNING") return json({ error: { code: 409, message: "Only a running execution can be cancelled" } }, 409);
    Object.assign(x, { state: "CANCELLED", endedAt: new Date().toISOString() });
    return { status: 204, body: undefined };
  }
  const m = path.match(/^\/workflows\/([^/]+)(\/run|\/export)?$/);
  const w = m && a.workflows.find((x) => x.id === decodeURIComponent(m[1]));
  if (!m) return missing("Path");
  if (!w) return missing("Workflow");
  if (m[2] === "/export" && method === "GET") {
    const { isDeployed: _d, modificationInfo: _m, triggerType: _t, ...exported } = w;
    return json(exported);
  }
  if (m[2] === "/run" && method === "POST") {
    const x = { id: `${w.id}-ex-${a.next++}`, workflow: w.id, title: w.title, state: "RUNNING", stateInfo: null, startedAt: new Date().toISOString(), endedAt: null, triggerType: "Manual", user: "token-user" };
    a.executions.push(x);
    return json(x, 201);
  }
  if (!m[2] && method === "PATCH") {
    // Whoever updates a workflow becomes its actor, except in admin mode.
    Object.assign(w, body, admin ? {} : { actor: "token-user" }, { modificationInfo: { lastModifiedBy: "token-user", lastModifiedTime: new Date().toISOString() } });
    return json(listed(a, w));
  }
  if (!m[2] && method === "DELETE") {
    if (query.get("trash") !== "true") return json({ error: { code: 400, message: "The mock only moves workflows to the trash" } }, 400);
    a.workflows = a.workflows.filter((x) => x !== w);
    return { status: 204, body: undefined };
  }
  if (!m[2] && method === "GET") return json(listed(a, w));
  return missing("Path");
}
/** The smallest valid zip (end-of-central-directory record only): what a download returns. */
const EMPTY_ZIP = new Uint8Array([0x50, 0x4b, 0x05, 0x06, ...new Array(18).fill(0)]);

/**
 * Answers one request. `path` starts with /e/<environment>/api/…; follow-up pages carry only
 * nextPageKey, exactly like Dynatrace.
 */
export function createMock() {
  const environments = {
    production: makeEnvironment("production", 24, 1),
    staging: makeEnvironment("staging", 9, 2),
    development: makeEnvironment("development", 5, 3),
  };
  return function handle(method, href, authorization, body, accept) {
    const url = new URL(href, "http://mock.invalid");
    const nextPageKey = url.searchParams.get("nextPageKey");
    if (nextPageKey) {
      if ([...url.searchParams.keys()].length > 1) return { status: 400, body: { error: { code: 400, message: "nextPageKey must be the only parameter" } } };
      url.search = atob(nextPageKey);
    }
    const match = url.pathname.match(/^\/e\/([^/]+)(\/.*)$/);
    const env = match && environments[match[1]];
    if (!env) return { status: 404, body: { error: { code: 404, message: "Unknown environment" } } };
    if (!TOKEN.test((authorization ?? "").replace(/^(Api-Token|Bearer) /, ""))) return { status: 401, body: { error: { code: 401, message: "Missing or invalid token" } } };
    if (match[2].startsWith("/platform/")) return platformRoute(env, method, match[2], authorization, body, url.searchParams);
    try {
      return route(env, method, match[2], url, body, accept);
    } catch (error) {
      return { status: 500, body: { error: { code: 500, message: String(error) } } };
    }
  };
}
