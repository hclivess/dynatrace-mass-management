import { describe, expect, it } from "vitest";
import { ipAddresses, matchHostList, parseHostList, parseTable } from "../src/api/hostlist";

const host = (displayName: string, entityId = `HOST-${displayName.toUpperCase()}`, ipAddresses?: string[]) => ({ entityId, displayName, ipAddresses });
const HOSTS = [host("web01"), host("web02.corp.example"), host("db01", "HOST-0000000000000001", ["10.0.0.5"]), host("twin", "HOST-A"), host("twin", "HOST-B"), host("app01.one.example"), host("app01.two.example")];
const names = (text: string) => matchHostList(text, HOSTS).found.map((h) => h.displayName);

describe("parseHostList", () => {
  it("splits on lines, commas, semicolons and tabs, trims, drops empty entries and repeats", () => {
    expect(parseHostList(" web01 \r\nweb02,db01;\tWEB01\n\n,")).toEqual(["web01", "web02", "db01"]);
  });
});

describe("matchHostList", () => {
  it("matches display names and entity IDs, ignoring case", () => {
    expect(names("WEB01\nhost-0000000000000001")).toEqual(["web01", "db01"]);
  });

  it("matches an IP address exactly, never by its first part", () => {
    expect(names("10.0.0.5")).toEqual(["db01"]);
    expect(matchHostList("10.0.0.6", HOSTS).notFound).toEqual(["10.0.0.6"]);
  });

  it("matches a full name to a short name and the other way round", () => {
    expect(names("web01.corp.example\nweb02")).toEqual(["web01", "web02.corp.example"]);
  });

  it("never matches two full names in different domains", () => {
    expect(matchHostList("web02.other.example", HOSTS).notFound).toEqual(["web02.other.example"]);
  });

  it("selects nothing for an entry that fits several hosts, and names them", () => {
    const result = matchHostList("twin\napp01", HOSTS);
    expect(result.found).toEqual([]);
    expect(result.ambiguous).toEqual([
      { entry: "twin", candidates: ["twin", "twin"] },
      { entry: "app01", candidates: ["app01.one.example", "app01.two.example"] },
    ]);
  });

  it("lets the entity ID pick one of two hosts with the same name", () => {
    expect(matchHostList("HOST-B", HOSTS).found.map((h) => h.entityId)).toEqual(["HOST-B"]);
  });

  it("lists each host once, even when named twice", () => {
    expect(names("web01\nHOST-WEB01\nweb01.corp.example")).toEqual(["web01"]);
  });

  it("splits a line on spaces only when the whole line matches nothing", () => {
    expect(names("web01 db01")).toEqual(["web01", "db01"]);
    expect(matchHostList("web01 nope", HOSTS).notFound).toEqual(["nope"]);
    expect(names("my host")).toEqual([]);
    expect(matchHostList("x y", [host("x y")]).found.map((h) => h.displayName)).toEqual(["x y"]);
  });

  it("drops a title on top of a one-column list, but never a host that contains the word", () => {
    expect(matchHostList("Hostname\nweb01\nghost", HOSTS)).toEqual({ found: [HOSTS[0]], notFound: ["ghost"], ambiguous: [] });
  });

  it("reports entries that match nothing", () => {
    expect(matchHostList("ghost", HOSTS)).toEqual({ found: [], notFound: ["ghost"], ambiguous: [] });
  });
});

describe("parseTable", () => {
  it("reads quoted CSV cells with commas, doubled quotes and a BOM", () => {
    expect(parseTable('\uFEFFname,note\n"web01","a, ""b"""\r\nweb02,c')).toEqual([["name", "note"], ["web01", 'a, "b"'], ["web02", "c"]]);
  });

  it("prefers tabs (spreadsheet copy), then semicolons", () => {
    expect(parseTable("a\tb,c\nd\te")).toEqual([["a", "b,c"], ["d", "e"]]);
    expect(parseTable("a;b\nc;d")).toEqual([["a", "b"], ["c", "d"]]);
  });

  it("is null for one line, one column, or rows of different widths", () => {
    expect(parseTable("a,b")).toBeNull();
    expect(parseTable("web01\nweb02")).toBeNull();
    expect(parseTable("a,b\nc")).toBeNull();
  });
});

describe("matchHostList with tables", () => {
  it("uses only the columns that name hosts and skips the header row", () => {
    const result = matchHostList("Server,OS,Owner\nweb01,Linux,team-a\ndb01,Windows,team-b", HOSTS);
    expect(result.found.map((h) => h.displayName)).toEqual(["web01", "db01"]);
    expect(result.notFound).toEqual([]);
    expect(result.table).toEqual({ columns: ["Server"], rows: 2, header: true });
  });

  it("reports unknown hosts in a host column", () => {
    const result = matchHostList("host;site\nweb01;prague\nghost;vienna", HOSTS);
    expect(result.found.map((h) => h.displayName)).toEqual(["web01"]);
    expect(result.notFound).toEqual(["ghost"]);
  });

  it("falls back to a column whose title says host when no cell matches", () => {
    const result = matchHostList("Hostname\tSite\nghost1\tprague\nghost2\tvienna", HOSTS);
    expect(result.table?.columns).toEqual(["Hostname"]);
    expect(result.notFound).toEqual(["ghost1", "ghost2"]);
  });

  it("reads hosts from several columns (name and IP)", () => {
    const result = matchHostList("web01,10.0.0.5\nweb02,10.0.0.9", HOSTS);
    expect(result.found.map((h) => h.displayName)).toEqual(["web01", "db01", "web02.corp.example"]);
    expect(result.table).toEqual({ columns: ["column 1", "column 2"], rows: 2, header: false });
  });

  it("reads DMM's own hosts CSV export by its entity IDs", () => {
    const result = matchHostList('"Host","Entity ID","Mode"\n"twin","HOST-B","Full stack"', HOSTS);
    expect(result.found.map((h) => h.entityId)).toEqual(["HOST-B"]);
    expect(result.ambiguous).toEqual([{ entry: "twin", candidates: ["twin", "twin"] }]);
  });
});

describe("ipAddresses", () => {
  it("reads a list or a single string and ignores anything else", () => {
    expect(ipAddresses({ ipAddress: ["10.0.0.1", 5, "::1"] })).toEqual(["10.0.0.1", "::1"]);
    expect(ipAddresses({ ipAddress: "10.0.0.1" })).toEqual(["10.0.0.1"]);
    expect(ipAddresses({})).toEqual([]);
    expect(ipAddresses(undefined)).toEqual([]);
  });
});
