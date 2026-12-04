/** Ready-made DQL queries. `source` says where a query comes from, so nobody takes an untried one for tested. */
export interface DqlPreset {
  id: string;
  group: string;
  title: string;
  hint: string;
  source: "tenant" | "docs" | "adapted";
  query: string;
}

export const DQL_SOURCES: Record<DqlPreset["source"], string> = {
  tenant: "Ran on a real tenant",
  docs: "From the Dynatrace docs",
  adapted: "Built from Dynatrace docs examples, not yet run",
};

export const DQL_PRESETS: DqlPreset[] = [
  {
    id: "process-path", group: "Processes", title: "Find a process by path or command line", source: "tenant",
    hint: "Replace java with your search word, in lower case.",
    query: `fetch dt.entity.process_group_instance, from: now() - 7d
| fieldsAdd host = entityName(belongs_to[dt.entity.host], type: "dt.entity.host")
| fieldsAdd metadata
| fieldsAdd details = lower(toString(metadata))
| filter contains(details, "java")
| fields entity.name, host, metadata`,
  },
  {
    id: "process-name", group: "Processes", title: "Find a process by name", source: "tenant",
    hint: "Replace java with your search word, in lower case. The name is often not the exe name.",
    query: `fetch dt.entity.process_group_instance, from: now() - 7d
| filter contains(lower(entity.name), "java")
| fieldsAdd host = entityName(belongs_to[dt.entity.host], type: "dt.entity.host")
| fieldsAdd metadata
| fields entity.name, host, metadata`,
  },
  {
    id: "cpu-top", group: "Hosts", title: "Hosts with the highest CPU use", source: "adapted",
    hint: "Average over the last 2 hours, in percent.",
    query: `timeseries usage = avg(dt.host.cpu.usage, scalar: true), by: {dt.smartscape.host}, from: -2h
| fieldsAdd host_name = getNodeName(dt.smartscape.host)
| sort usage desc
| limit 20
| fields host_name, usage, dt.smartscape.host`,
  },
  {
    id: "memory-top", group: "Hosts", title: "Hosts with the highest memory use", source: "adapted",
    hint: "Average over the last 2 hours, in percent.",
    query: `timeseries usage = avg(dt.host.memory.usage, scalar: true), by: {dt.smartscape.host}, from: -2h
| fieldsAdd host_name = getNodeName(dt.smartscape.host)
| sort usage desc
| limit 20
| fields host_name, usage, dt.smartscape.host`,
  },
  {
    id: "disk-low", group: "Hosts", title: "Disks with the least free space", source: "adapted",
    hint: "Average free bytes over the last 2 hours.",
    query: `timeseries avail = avg(dt.host.disk.avail, scalar: true), by: {dt.smartscape.disk, dt.smartscape.host}, from: -2h
| fieldsAdd host_name = getNodeName(dt.smartscape.host), disk = getNodeName(dt.smartscape.disk)
| sort avail asc
| limit 20
| fields host_name, disk, avail`,
  },
  {
    id: "hosts-by-cores", group: "Hosts", title: "Average CPU use by number of cores", source: "docs",
    hint: "Also counts the hosts of each size.",
    query: `timeseries usage = avg(dt.host.cpu.usage, scalar: true), by:{dt.smartscape.host}
| fieldsAdd cores = getNodeField(dt.smartscape.host, "cores")
| summarize by:{cores}, avg(usage), count_hosts = count()`,
  },
  {
    id: "problems-active", group: "Problems", title: "Active problems", source: "docs",
    hint: "Duplicates are left out.",
    query: `fetch dt.davis.problems
| filter not(dt.davis.is_duplicate)
| filter event.status == "ACTIVE"
| fields id=display_id, title=event.name, status=event.status`,
  },
  {
    id: "problems-top", group: "Problems", title: "What has the most problems", source: "adapted",
    hint: "Problems per affected entity in the last 7 days.",
    query: `fetch dt.davis.problems, from: now() - 7d
| expand affected_entity_ids
| summarize count = countDistinct(display_id), by: {affected_entity_ids}
| sort count desc
| limit 20`,
  },
  {
    id: "events-active", group: "Problems", title: "Active events by type", source: "docs",
    hint: "Counts the Davis events that are active.",
    query: `fetch dt.davis.events
| filter event.status == "ACTIVE"
| summarize count = count(), by: { event.type }
| sort count desc`,
  },
  {
    id: "logs-errors", group: "Logs", title: "Where errors are logged", source: "adapted",
    hint: "Last hour. Reading logs can cost money; keep the time short.",
    query: `fetch logs, from: now() - 1h
| filter loglevel == "ERROR"
| summarize count = count(), by: {log.source}
| sort count desc
| limit 20`,
  },
  {
    id: "logs-text", group: "Logs", title: "Search logs for a word", source: "adapted",
    hint: "Replace error with your word. Last hour. Reading logs can cost money; keep the time short.",
    query: `fetch logs, from: now() - 1h
| filter contains(content, "error")
| fields timestamp, loglevel, log.source, content
| sort timestamp desc
| limit 100`,
  },
];
