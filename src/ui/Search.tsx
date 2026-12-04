/**
 * The search box in the top bar: Ctrl+K (⌘K on a Mac) or "/" opens it, arrow keys pick a result,
 * Enter opens it. Finds pages, actions inside pages, settings types and saved DQL queries.
 */

import { useEffect, useMemo, useState } from "preact/hooks";
import { search, searchEntries, type SearchEntry } from "../search";
import { Dialog } from "./feedback";
import { navigate } from "./hooks";
import { Icon } from "./icons";

export function SearchButton() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(input|textarea|select)$/i.test(e.target.tagName));
      if ((e.key === "k" && (e.ctrlKey || e.metaKey)) || (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey)) {
        e.preventDefault();
        setOpen(true);
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  return (
    <>
      <button type="button" class="search-button" onClick={() => setOpen(true)} aria-label="Search (Ctrl+K)">
        <Icon name="search" size={16} />
        <span>Search</span>
        <kbd>Ctrl K</kbd>
      </button>
      {open && <SearchDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function SearchDialog(props: { onClose: () => void }) {
  const entries = useMemo(searchEntries, []);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const results = useMemo(() => search(query, entries), [query, entries]);
  const open = (entry: SearchEntry | undefined) => {
    if (!entry) return;
    props.onClose();
    navigate(entry.path, entry.params);
  };
  return (
    <Dialog title="Search" onClose={props.onClose}>
      <input
        type="search"
        autoFocus
        aria-label="Search pages and actions"
        placeholder="What do you want to do? e.g. monitoring mode, tags, csv, maintenance"
        value={query}
        onInput={(e) => {
          setQuery(e.currentTarget.value);
          setIndex(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") setIndex((i) => Math.min(i + 1, results.length - 1));
          else if (e.key === "ArrowUp") setIndex((i) => Math.max(i - 1, 0));
          else if (e.key === "Enter") open(results[index]);
          // A search field would only clear its text on Escape; close the dialog instead.
          else if (e.key === "Escape") props.onClose();
          else return;
          e.preventDefault();
        }}
      />
      {query.trim() && (
        <ul class="search-results" role="listbox" aria-label="Results">
          {results.length === 0 && <li class="muted">Nothing found. Try another word.</li>}
          {results.map((r, i) => (
            <li key={`${r.path}${JSON.stringify(r.params)}${r.title}`} role="option" aria-selected={i === index} onMouseEnter={() => setIndex(i)} onClick={() => open(r)}>
              <strong>{r.title}</strong>
              <small class="muted">{r.where}</small>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
