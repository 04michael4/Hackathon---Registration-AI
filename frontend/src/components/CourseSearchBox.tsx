"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { suggestCourses } from "@/lib/api/catalogClient";
import type { CourseSuggestionItem } from "@/lib/api/types";
import { highlight, MIN_QUERY, normalizeQuery, SUGGEST_DELAY_MS } from "@/lib/courseSuggest";
import { courseLabel } from "@/lib/planSession";

const LIST = "course-suggestions", STORED_ANSWERS = 60;
const optionId = (courseId: string) => `course-suggestion-${courseId}`;
const Marked = ({ text, q }: Readonly<{ text: string; q: string }>) => <>{highlight(text, q).map((part, i) => part.match ? <mark key={i}>{part.text}</mark> : part.text)}</>;

/**
 * The planner's search input with course suggestions under it while the student types. It sits inside the search form: Enter without a
 * highlighted suggestion, the Search button and "See all results" submit that form, which opens the full results. Picking a suggestion
 * only opens the course; nothing is added to the schedule.
 */
export function CourseSearchBox({ term, subject, q, onQ, open, onOpen, onBrowse, browsing, onPick }: Readonly<{
  term: string; subject: string; q: string; onQ: (q: string) => void; open: boolean; onOpen: (open: boolean) => void; onBrowse: () => void; browsing: boolean; onPick: (courseId: string) => void }>) {
  const text = normalizeQuery(q), long = text.length >= MIN_QUERY, scope = `${term}|${subject.trim()}`, key = `${scope}|${text}`;
  const [answer, setAnswer] = useState<{ key: string; scope: string; items: CourseSuggestionItem[]; failed: boolean } | null>(null);
  const [activeId, setActiveId] = useState(""), [attempt, setAttempt] = useState(0);
  const stored = useRef(new Map<string, CourseSuggestionItem[]>());

  useEffect(() => {
    if (!open || !term || !long) return;
    const known = stored.current.get(key), controller = new AbortController();
    const show = (items: CourseSuggestionItem[], failed = false) => { if (!controller.signal.aborted) setAnswer({ key, scope, items, failed }); };
    const timer = window.setTimeout(() => {
      if (known) { show(known); return; }
      suggestCourses(text, term, subject.trim(), controller.signal).then(items => {
        if (stored.current.size >= STORED_ANSWERS) stored.current.clear();
        stored.current.set(key, items); show(items);
      }).catch(() => show([], true));
    }, known ? 0 : SUGGEST_DELAY_MS);
    // Typing on cancels the wait and the request, so an older answer can never replace a newer one.
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [open, term, subject, text, long, key, scope, attempt]);
  useEffect(() => { if (activeId) document.getElementById(optionId(activeId))?.scrollIntoView({ block: "nearest" }); }, [activeId]);

  const shown = open && long && Boolean(term), loading = answer?.key !== key, failed = !loading && Boolean(answer?.failed);
  // Until the new answer arrives the previous one stays visible (same term and subject only), so the list does not flicker.
  const items = answer && answer.scope === scope ? answer.items : [];
  const active = items.findIndex(c => c.courseId === activeId);
  const pick = (courseId: string) => { setActiveId(""); onOpen(false); onPick(courseId); };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!long) return;
      e.preventDefault();
      if (!shown) { onOpen(true); return; }
      if (!items.length) return;
      const next = e.key === "ArrowDown" ? (active + 1) % items.length : active <= 0 ? items.length - 1 : active - 1;
      setActiveId(items[next].courseId);
    } else if (e.key === "Enter" && shown && active >= 0) { e.preventDefault(); pick(items[active].courseId); }
    else if (e.key === "Escape" && shown) { e.preventDefault(); setActiveId(""); onOpen(false); }
  };

  return <div className="api-search-field">
    <label className="api-search-label">Search courses &amp; interests<div className="api-search-control"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m16 16 5 5"/></svg>
      <input aria-label="Search courses and interests" maxLength={100} value={q} autoComplete="off" role="combobox" aria-autocomplete="list" aria-expanded={shown} aria-controls={LIST} aria-activedescendant={shown && active >= 0 ? optionId(activeId) : undefined}
        placeholder="Course code, title, or interest (e.g. finance)" onFocus={() => { if (!text) onBrowse(); }} onClick={() => { if (long && !browsing) onOpen(true); }} onChange={e => { setActiveId(""); onQ(e.target.value); onOpen(true); }} onKeyDown={onKeyDown} />
      <button className="button primary" disabled={!term} aria-expanded={browsing} aria-controls="api-search-results">Search</button></div></label>
    {shown && <div className="course-suggest" aria-busy={loading}>
      <ul id={LIST} role="listbox" aria-label="Course suggestions" hidden={!items.length}>{items.map(course => <li key={course.courseId} id={optionId(course.courseId)} role="option" aria-selected={course.courseId === activeId}
        onPointerMove={() => { if (course.courseId !== activeId) setActiveId(course.courseId); }} onMouseDown={e => e.preventDefault()} onClick={() => pick(course.courseId)}>
        <strong><Marked text={courseLabel(course.courseId)} q={text} /></strong><span><Marked text={course.title} q={text} /></span><small>{course.credits} {course.credits === 1 ? "credit" : "credits"}</small></li>)}</ul>
      {!items.length && <p role="status">{loading ? "Finding courses…" : failed ? "Suggestions couldn’t be loaded." : <>No courses match “{q.trim()}”{subject.trim() && ` in ${subject.trim()}`}. For an interest, try Ask Syllo AI.</>}</p>}
      {failed ? <button type="button" className="course-suggest-more" onClick={() => { setAnswer(null); setAttempt(n => n + 1); }}>Try again</button>
        : items.length > 0 && <button type="submit" className="course-suggest-more">See all results for “{q.trim()}”</button>}
    </div>}
  </div>;
}
