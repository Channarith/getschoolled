"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { cleanTitle, type Progress } from "../lib/onTheGoCatalog";
import { rankCourses, windowRows, type SearchRow } from "../lib/onTheGoSearch";

const ROW_H = 64;
/** About six rows: the last one is cut off on purpose so it is clear the list scrolls. */
const LIST_H = 352;

type Props = {
  rows: SearchRow[];
  /** Language family of the picked voice ("en", "es", "yue"). */
  language: string;
  /** Names for badges: { es: "Español", ... }. */
  languageNames: Record<string, string>;
  query: string;
  onQuery: (q: string) => void;
  includeEnglish: boolean;
  onIncludeEnglish: (v: boolean) => void;
  /** Anonymous demo: only these courses are searchable. */
  allowedIds?: readonly string[];
  /** Groups of equivalent search terms from the server ("machine vision" = "computer vision"). */
  aliases?: readonly (readonly string[])[];
  selectedId: string;
  loading: boolean;
  progress: Progress;
  labels: {
    placeholder: string; includeEnglish: string; readyIn: (lang: string) => string; otherLangs: (langs: string) => string;
    englishOnly: string; emptyLang: (lang: string) => string; noMatch: (q: string) => string; count: (n: number) => string;
    voiceHint: string; loading: string; resume: string; choose: string;
    /** Badge on a topic the catalog lists but has no course for yet. Falls back to English. */
    comingSoon?: string;
    all?: string;
    eyesFree?: string;
  };
  onSelect: (id: string) => void;
};

/**
 * One closed dropdown showing the current course. Opening it shows a short scrollable list with a type-to-filter box on top.
 * Ranking and the "Ready in <language>" badge come from the pre-translated search; the list is windowed so the full catalog stays fast.
 */
function Headphones({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M4.5 13.5a7.5 7.5 0 0 1 15 0" stroke="#3ec6ff" strokeWidth="1.8" strokeLinecap="round" />
      <rect x="3" y="13" width="4.2" height="6.5" rx="1.4" fill="#3ec6ff" />
      <rect x="16.8" y="13" width="4.2" height="6.5" rx="1.4" fill="#3ec6ff" />
    </svg>
  );
}

export default function OnTheGoCourseSearch({
  rows, language, query, onQuery, includeEnglish, allowedIds, aliases, selectedId, loading, progress, labels, onSelect,
}: Props) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [scrollTop, setScrollTop] = useState(0);
  const [active, setActive] = useState(-1);
  const [chip, setChip] = useState("all");

  const ranked = useMemo(
    () => rankCourses(rows, query, { language, includeEnglish, allowedIds, aliases }),
    [rows, query, language, includeEnglish, allowedIds, aliases],
  );
  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of rows) {
      const name = (row.category || "").trim();
      if (!name || row.planned) continue;
      counts.set(name, (counts.get(name) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name]) => name);
  }, [rows]);
  const shown = useMemo(
    () => (chip === "all" ? ranked : ranked.filter((row) => (row.category || "").trim() === chip)),
    [ranked, chip],
  );
  const current = useMemo(() => rows.find((r) => r.id === selectedId), [rows, selectedId]);
  const currentTitle = current ? cleanTitle(current.title_local || current.title) : "";

  useEffect(() => { setScrollTop(0); setActive(-1); if (listRef.current) listRef.current.scrollTop = 0; }, [query, language, includeEnglish, open, chip]);

  // A spoken "search for ..." sets the query from outside: show the results.
  useEffect(() => { if (query) setOpen(true); }, [query]);

  // Desktop: typing works as soon as the list opens. Touch keeps the keyboard closed until the box is tapped.
  useEffect(() => {
    if (!open) return;
    try {
      if (window.matchMedia("(pointer: fine)").matches) inputRef.current?.focus({ preventScroll: true });
    } catch { /* no matchMedia */ }
  }, [open]);

  // Click or tap outside closes the list.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const win = windowRows(shown.length, scrollTop, LIST_H, ROW_H);
  const visible = shown.slice(win.start, win.end);

  function reveal(index: number) {
    const el = listRef.current;
    if (!el) return;
    const top = index * ROW_H;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_H > el.scrollTop + LIST_H) el.scrollTop = top + ROW_H - LIST_H;
  }

  function close(focusTrigger = true) {
    setOpen(false);
    if (focusTrigger) triggerRef.current?.focus();
  }

  function choose(id: string) {
    onSelect(id);
    close();
  }

  function onTriggerKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setOpen(true); }
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!shown.length) return;
      const next = e.key === "ArrowDown" ? Math.min(shown.length - 1, active + 1) : Math.max(0, active - 1);
      setActive(next);
      reveal(next);
    } else if (e.key === "Enter") {
      // Enter plays the highlighted course, or the first playable one; "coming soon" topics cannot be played.
      const pick = active >= 0 ? shown[active] : shown.find((r) => !r.planned);
      if (pick && !pick.planned) { e.preventDefault(); choose(pick.id); }
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (query) onQuery("");
      else close();
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  }

  return (
    <div ref={rootRef} data-testid="on-the-go-search" data-open={open ? "1" : "0"} style={{ position: "relative" }}>
      <button
        ref={triggerRef} type="button" data-testid="otg-trigger"
        role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls="otg-search-popup" aria-label={labels.choose}
        className="otg-combo"
        onClick={() => setOpen((v) => !v)} onKeyDown={onTriggerKeyDown}
      >
        <span className="otg-combo-lead">
          <Headphones size={18} />
          <span dir="auto">{currentTitle || (loading ? labels.loading : labels.placeholder || labels.choose)}</span>
        </span>
        <span className="otg-chevron" aria-hidden>▾</span>
      </button>

      {open && (
        <div id="otg-search-popup" data-testid="otg-search-popup" className="otg-popup">
          <input
            ref={inputRef} type="search" value={query} data-testid="otg-search-input"
            onChange={(e) => onQuery(e.target.value)} onKeyDown={onKeyDown}
            placeholder={labels.placeholder} aria-label={labels.placeholder}
            aria-controls="otg-search-list" aria-autocomplete="list"
            aria-activedescendant={active >= 0 && shown[active] ? `otg-opt-${shown[active].id}` : undefined}
            enterKeyHint="search" autoComplete="off" spellCheck={false} dir="auto"
          />
          {categories.length > 0 && (
            <div className="otg-chips" role="group" aria-label={labels.all || "All"}>
              <button type="button" className="otg-chip" aria-pressed={chip === "all"} onClick={() => setChip("all")}>{labels.all || "All"}</button>
              {categories.map((name) => (
                <button key={name} type="button" className="otg-chip" aria-pressed={chip === name} onClick={() => setChip(name)}>{name}</button>
              ))}
            </div>
          )}
          <div role="status" aria-live="polite" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>
            {loading ? labels.loading : labels.count(shown.length)}
          </div>
          <div
            ref={listRef} id="otg-search-list" role="listbox" aria-label={labels.choose} data-testid="otg-search-list"
            onScroll={(e) => setScrollTop((e.target as HTMLDivElement).scrollTop)}
            style={{ height: Math.min(LIST_H, Math.max(ROW_H, shown.length * ROW_H)), overflowY: "auto", position: "relative" }}
          >
            <div style={{ paddingTop: win.padTop, paddingBottom: win.padBottom }}>
              {visible.map((r, k) => {
                const index = win.start + k;
                const selected = r.id === selectedId;
                const saved = progress.courses[r.id];
                const soon = Boolean(r.planned);
                const text = r.title_local || r.title;
                return (
                  <div key={r.id} id={`otg-opt-${r.id}`} role="option" aria-selected={selected} style={{ height: ROW_H, boxSizing: "border-box", padding: "3px 0" }}>
                    <button
                      type="button" className="otg-option" data-testid={`otg-course-${r.id}`} data-active={index === active ? "1" : undefined}
                      data-on={selected || index === active ? "1" : undefined}
                      data-planned={soon ? "1" : undefined} aria-disabled={soon || undefined} onClick={() => { if (!soon) choose(r.id); }}
                    >
                      <span className="otg-phones" aria-hidden><Headphones size={18} /></span>
                      <span style={{ display: "grid", gap: 1, minWidth: 0, flex: 1 }}>
                        <span dir="auto" style={{ fontSize: 14, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cleanTitle(text)}</span>
                        <span style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 11, color: "#9fb6c9", overflow: "hidden" }}>
                          {r.duration_min ? <span>{r.duration_min} min</span> : null}
                          {!soon && labels.eyesFree ? <span className="otg-eyes">{labels.eyesFree}</span> : null}
                        </span>
                      </span>
                      <span style={{ display: "grid", gap: 2, justifyItems: "end", flexShrink: 0 }}>
                        {soon && (
                          <span data-testid={`otg-soon-${r.id}`} style={{ fontSize: 10, padding: "1px 7px", borderRadius: 999, whiteSpace: "nowrap", background: "rgba(212,175,55,.14)", color: "#e8d28a", border: "1px solid rgba(212,175,55,.45)" }}>
                            {labels.comingSoon || "Coming soon"}
                          </span>
                        )}
                        {saved && saved.seg > 0 && (
                          <span style={{ fontSize: 10, color: "#fde047", whiteSpace: "nowrap" }}>{labels.resume} {saved.seg + 1}</span>
                        )}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
          {!loading && shown.length === 0 && (
            <p data-testid="otg-no-match" className="muted" style={{ margin: 0 }}>{labels.noMatch(query.trim())}</p>
          )}
        </div>
      )}
    </div>
  );
}
