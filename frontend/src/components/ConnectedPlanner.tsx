"use client";
import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { createPortal } from "react-dom";
import { loadCourseDetail, searchCatalog } from "@/lib/api/catalogClient";
import { ApiError } from "@/lib/api/httpClient";
import { SylloChat } from "./SylloChat";
import { buildGenerateRequest, checkSchedule, defaultForm, explainInfeasible, explainSchedule, extractPreferences, formFromPreferences, generateSchedules, loadTerms, suggestElectives, type PreferenceForm } from "@/lib/api/scheduleClient";
import type { CheckResponse, CourseDetail, CourseSearchResponse, CourseSummary, ExplainResponse, GenerateRequest, GenerateResponse, Schedule, ScheduleSection, SuggestResponse, TermsResponse } from "@/lib/api/types";
import { Prediction } from "./CatalogCourseDetails";
import { CourseDetailsModal, type PlaceResult } from "./CourseDetailsModal";
import { refusalReasons } from "@/lib/courseFacts";
import { ApiPreferences } from "./ApiPreferences";
import { ApiWeekCalendar, COURSE_DRAG_TYPE, ScheduleAlternatives, ScheduleFacts, type CalendarGhost } from "./ApiScheduleResults";
import { buildSemesterPlan } from "@/lib/semesterPlan";
import { firstFittingPackage, meetingsOverlap, replaceCourse, sectionMoves, sectionPackages, swapOptions, type DetailSection, type SwapOption } from "@/lib/sectionPackages";
import { sectionDifficulty } from "@/lib/difficulty";
import { SectionMenu } from "./SectionMenu";
import { applyChatRules, chatRules, findOptions, type PlanOption, type PlanReply } from "@/lib/planChat";
import { CourseSearchBox } from "./CourseSearchBox";
import { ruleFields, withoutRules } from "@/lib/scheduleRules";
import { courseLabel, emptyResultReason, extractionIsEmpty, freshSession, planName, readSavedPlans, savePlan, summarizeExtraction, writeSavedPlans, type SavedPlan, type Selection } from "@/lib/planSession";

export function ErrorNotice({ error, retry }: Readonly<{ error: Error | null; retry?: () => void }>) {
  if (!error) return null;
  return <div className="api-error" role="alert"><strong>{error.message}</strong>{error instanceof ApiError && <>{error.errors.length > 0 && <ul>{error.errors.map((e, i) => <li key={i}><strong>{e.field}:</strong> {e.message}</li>)}</ul>}{error.requestId && <small>Request reference: {error.requestId}</small>}</>}{retry && <button type="button" className="button" onClick={retry}>Retry</button>}</div>;
}
const asError = (value: unknown) => value instanceof Error ? value : new Error("The request failed. Please retry.");

/** One Undo/Redo step: the sections to go back to, and the rules to restore when that change had given some up. */
interface Step { crns: string[]; rules?: ReturnType<typeof ruleFields> }

export function ConnectedPlanner({ host, savedHost }: Readonly<{ host: Element; savedHost: Element | null }>) {
  const [terms, setTerms] = useState<TermsResponse["items"]>([]), [term, setTerm] = useState("");
  const [termsError, setTermsError] = useState<Error | null>(null), [termsLoading, setTermsLoading] = useState(true), [reload, setReload] = useState(0);
  const [q, setQ] = useState(""), [subject, setSubject] = useState(""), [search, setSearch] = useState({ q: "", subject: "", page: 0 });
  const [catalog, setCatalog] = useState<CourseSearchResponse | null>(null), [catalogLoading, setCatalogLoading] = useState(false), [catalogError, setCatalogError] = useState<Error | null>(null);
  const [selected, setSelected] = useState<Record<string, "required" | "optional">>({});
  const [form, setForm] = useState<PreferenceForm>(defaultForm);
  const [result, setResult] = useState<GenerateResponse | null>(null), [alternative, setAlternative] = useState(0), [manual, setManual] = useState<CheckResponse | null>(null);
  const [request, setRequest] = useState<GenerateRequest | null>(null), [busy, setBusy] = useState(""), [error, setError] = useState<Error | null>(null), [notice, setNotice] = useState("");
  const [detail, setDetail] = useState<CourseDetail | null>(null), [detailLoading, setDetailLoading] = useState(false), [detailError, setDetailError] = useState<Error | null>(null), [detailId, setDetailId] = useState("");
  const [emptyWhy, setEmptyWhy] = useState<{ text: string; lowerMinimumTo: number | null } | null>(null), [explaining, setExplaining] = useState(false), [confirmClear, setConfirmClear] = useState(false), [savedNote, setSavedNote] = useState(""), [explanation, setExplanation] = useState<ExplainResponse | null>(null), [suggestions, setSuggestions] = useState<SuggestResponse | null>(null);
  const [saved, setSaved] = useState<SavedPlan[]>(readSavedPlans);
  const active: Schedule | undefined = manual ? { ...manual, rank: 0 } : result?.schedules[alternative];
  const [assistantOpen, setAssistantOpen] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 1201px)").matches), [searchOpen, setSearchOpen] = useState(false), [suggestOpen, setSuggestOpen] = useState(false);
  const [knownCourses, setKnownCourses] = useState<Record<string, CourseSummary>>({});
  const [termHost] = useState(() => document.getElementById("api-term-header"));
  const [history, setHistory] = useState<{ past: Step[]; future: Step[] }>({ past: [], future: [] });
  const [details, setDetails] = useState<Record<string, CourseDetail>>({}), [moving, setMoving] = useState<ScheduleSection | null>(null);
  const [menu, setMenu] = useState<{ section: ScheduleSection; x: number; y: number } | null>(null);
  // What the dashed preview boxes follow: a hovered placed class, a hovered course card, a dragged course card, a hovered swap option, and the drop box under the pointer.
  const [hoverSection, setHoverSection] = useState<ScheduleSection | null>(null), [cardHover, setCardHover] = useState<string | null>(null);
  const [draggingCourse, setDraggingCourse] = useState<string | null>(null), [menuPreview, setMenuPreview] = useState<SwapOption | null>(null), [ghostFocus, setGhostFocus] = useState<string | null>(null);
  const hoverTimer = useRef<number | undefined>(undefined), prefetching = useRef(new Set<string>());
  const boardCourses = useRef<string[]>([]);
  /** The rules the last chat request set (see applyChatRules), and whether the student opened the assistant (it starts open on wide screens, without taking the focus). */
  const openedByStudent = useRef(false), lastChatRules = useRef<PreferenceForm | null>(null);
  const explainOp = useRef<AbortController | null>(null), noteTimer = useRef<number | undefined>(undefined);
  const operation = useRef<AbortController | null>(null), detailOperation = useRef<AbortController | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => () => { operation.current?.abort(); detailOperation.current?.abort(); explainOp.current?.abort(); window.clearTimeout(noteTimer.current); }, []);
  useEffect(() => {
    const button = document.getElementById("syllo-ai-toggle");
    const toggle = () => { openedByStudent.current = true; setAssistantOpen(open => !open); };
    const dismiss = (event: PointerEvent) => { if (event.target instanceof Element && !event.target.closest(".api-catalog-panel")) setSearchOpen(false); if (event.target instanceof Element && !event.target.closest(".api-search")) setSuggestOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { setSearchOpen(false); if (event.target instanceof Element && event.target.closest("#api-planning-panel")) setAssistantOpen(false); } };
    button?.addEventListener("click", toggle); document.addEventListener("pointerdown", dismiss); document.addEventListener("keydown", escape);
    return () => { button?.removeEventListener("click", toggle); document.removeEventListener("pointerdown", dismiss); document.removeEventListener("keydown", escape); };
  }, []);
  useEffect(() => {
    const button = document.getElementById("syllo-ai-toggle");
    button?.setAttribute("aria-controls", "api-planning-panel"); button?.setAttribute("aria-expanded", String(assistantOpen));
    if (assistantOpen && openedByStudent.current) document.getElementById("syllo-chat-input")?.focus();
  }, [assistantOpen]);
  useEffect(() => {
    const controller = new AbortController();
    Promise.resolve().then(() => { if (!controller.signal.aborted) { setTermsLoading(true); setTermsError(null); } return loadTerms(controller.signal); }).then(data => { if (controller.signal.aborted) return; setTerms(data.items); setTerm(current => data.items.some(t => t.term === current) ? current : data.items[0]?.term ?? ""); }).catch(e => { if (!controller.signal.aborted) setTermsError(asError(e)); }).finally(() => { if (!controller.signal.aborted) setTermsLoading(false); });
    return () => controller.abort();
  }, [reload]);
  useEffect(() => {
    if (!term) return;
    const controller = new AbortController();
    Promise.resolve().then(() => { if (!controller.signal.aborted) { setCatalogLoading(true); setCatalogError(null); setCatalog(null); } return searchCatalog(search.q, term, search.page, controller.signal, search.subject); }).then(data => { if (!controller.signal.aborted) { setCatalog(data); setKnownCourses(current => ({ ...current, ...Object.fromEntries(data.items.map(course => [course.courseId, course])) })); } }).catch(e => { if (!controller.signal.aborted) setCatalogError(asError(e)); }).finally(() => { if (!controller.signal.aborted) setCatalogLoading(false); });
    return () => controller.abort();
  }, [term, search, reload]);
  /** Drops the shown explanation and cancels one still being written, so a late reply never describes a different schedule. */
  function clearExplanation() { explainOp.current?.abort(); setExplaining(false); setExplanation(null); }
  function invalidate() { setEmptyWhy(null); operation.current?.abort(); setBusy(""); setResult(null); setManual(null); setRequest(null); setError(null); clearExplanation(); setSuggestions(null); setNotice(""); setHistory({ past: [], future: [] }); boardCourses.current = []; }
  /** Editing a preference never empties the calendar; the stored request follows the form so Save and Explain match it. */
  function updateForm(value: PreferenceForm) {
    clearExplanation(); setForm(value);
    if (active) { try { setRequest(buildGenerateRequest(term, Object.keys(selected).filter(id => selected[id] === "required"), Object.keys(selected).filter(id => selected[id] === "optional"), value)); } catch { /* an invalid value is reported when schedules are generated */ } setNotice("Preferences changed. Generate schedules again to re-rank."); }
  }
  function makeRequest() { const sel = selected; return buildGenerateRequest(term, Object.keys(sel).filter(id => sel[id] === "required"), Object.keys(sel).filter(id => sel[id] === "optional"), form); }
  async function run(label: string, action: (signal: AbortSignal) => Promise<void>) {
    operation.current?.abort(); const controller = new AbortController(); operation.current = controller; setBusy(label); setError(null); setNotice("");
    try { await action(controller.signal); } catch (e) { if (!controller.signal.aborted) setError(asError(e)); } finally { if (!controller.signal.aborted) setBusy(""); }
  }
  /** Generating never clears the calendar first: the current plan stays visible until real results replace it, and stays if there are none. */
  function generate() {
    clearExplanation(); setSuggestions(null);
    void run("Generating schedules", async signal => {
      const body = makeRequest(); const data = await generateSchedules(body, signal);
      if (data.term !== term) throw new Error("The backend returned a different catalog term.");
      setRequest(body); setResult(data); setAlternative(0);
      if (data.schedules.length) {
        setEmptyWhy(null); setManual(null); setHistory({ past: [], future: [] }); boardCourses.current = []; explainInBackground(body, data.schedules[0]);
      }
      else {
        const credits = Object.fromEntries(body.preferences.hardConstraints.requiredCourseIds.map(id => [id, knownCourses[id]?.credits ?? details[id]?.credits]));
        setEmptyWhy(emptyResultReason({ requiredIds: body.preferences.hardConstraints.requiredCourseIds, credits, minCredits: body.preferences.hardConstraints.minCredits, maxCredits: body.preferences.hardConstraints.maxCredits }));
        setNotice("No schedule satisfies every requirement. Your plan is unchanged."); explainInBackground(body, null);
      }
    });
  }
  /** Claude explains the best result (or why there is none) while the student looks at the calendar; failures leave the manual button. */
  function explainInBackground(body: GenerateRequest, schedule: Schedule | null) {
    explainOp.current?.abort(); const controller = new AbortController(); explainOp.current = controller; setExplaining(true);
    (schedule ? explainSchedule(body.term, schedule, body.preferences, controller.signal) : explainInfeasible(body.term, body.preferences, controller.signal))
      .then(data => { if (!controller.signal.aborted) setExplanation(data); })
      .catch(() => undefined)
      .finally(() => { if (!controller.signal.aborted) setExplaining(false); });
  }
  /** Reset the working session only: selections, candidates, temporary preferences. Saved schedules and the catalog are never touched. */
  function clearPlan() {
    const fresh = freshSession(); invalidate(); operation.current?.abort(); setSelected(fresh.selected); setForm(fresh.form); lastChatRules.current = null; setAlternative(0);
    setMoving(null); setMenu(null); setMenuPreview(null); setHoverSection(null); setCardHover(null); setDraggingCourse(null); setGhostFocus(null); setConfirmClear(false);
    setNotice("Plan cleared. Your saved schedules were kept. Add courses to start a new plan.");
  }
  const hasWork = Boolean(Object.keys(selected).length || result || manual);
  /** What the student has now, for a chat reply that arrives seconds after the question was sent. */
  const live = useRef({ selected, form, active });
  useEffect(() => { live.current = { selected, form, active }; });
  /** The chat's requests to take courses. The chat shows the errors, so they are thrown here instead of set on the planner. */
  async function planFromChat(text: string): Promise<PlanReply> {
    operation.current?.abort(); const controller = new AbortController(); operation.current = controller; setBusy("Finding times that fit"); setError(null); setNotice("");
    try { return await applyAi(text, controller.signal); }
    catch (e) { throw controller.signal.aborted ? new Error("Stopped because your plan changed. Send the message again.") : asError(e); }
    finally { if (!controller.signal.aborted) setBusy(""); }
  }
  /**
   * Ask the AI what the request means (the client rejects malformed replies), apply its scheduling rules, and have the
   * engine find options. Nothing is added here: that stays the student's click.
   */
  async function applyAi(text: string, signal: AbortSignal): Promise<PlanReply> {
    const data = await extractPreferences(term, text, signal);
    const { selected, form, active } = live.current;
    const placed = active?.sections ?? [];
    if (extractionIsEmpty(summarizeExtraction(data.preferences, data.unresolved, data.warnings), data.suggestions)) return findOptions({ term, data, form, placed }, signal);
    const said = chatRules(data), nextForm = applyChatRules(form, said, lastChatRules.current);
    lastChatRules.current = said;
    clearExplanation(); setSuggestions(null); setForm(nextForm);
    setKnownCourses(current => ({ ...Object.fromEntries(data.suggestions.map(c => [c.courseId, { courseId: c.courseId, subject: c.courseId.split("-")[0], number: c.courseId.split("-")[1], title: c.title, credits: c.credits, sectionCount: 0, predictedRating: null }])), ...current }));
    if (active) {
      // New hard rules may not suit what is already on the calendar: re-check it and say so. Nothing is removed.
      try {
        const body = buildGenerateRequest(term, Object.keys(selected).filter(id => selected[id] === "required"), Object.keys(selected).filter(id => selected[id] === "optional"), nextForm);
        const data = await checkSchedule({ term, preferences: body.preferences, courseIds: [...new Set([...boardCourses.current, ...active.sections.map(s => s.courseId)])], crns: active.sections.map(s => s.crn), includeClosedSections: body.includeClosedSections }, signal);
        setRequest(body); setManual(data);
        const conflicts = data.issues.filter(i => i.severity === "CONFLICT").length;
        if (conflicts) setNotice(`${conflicts} placement${conflicts === 1 ? "" : "s"} on your calendar ${conflicts === 1 ? "conflicts" : "conflict"} with the new rules. Nothing was removed; see “Review your section selection”.`);
      } catch { if (signal.aborted) throw new Error("aborted"); /* the preferences are still applied; the next action re-checks */ }
    }
    return findOptions({ term, data, form: nextForm, placed }, signal);
  }
  /** Put a chat option on the calendar. It replaces those courses' sections and keeps every other placed section; Undo takes it back. */
  function addOption(option: PlanOption) {
    const ids = [...new Set(option.sections.map(s => s.courseId))];
    const kept = (active?.sections ?? []).filter(s => !ids.includes(s.courseId)).map(s => s.crn);
    const next = { ...selected, ...Object.fromEntries(ids.map(id => [id, "required" as const])) };
    // Choosing a schedule that breaks a rule means giving that rule up.
    const broken = option.breaks ?? [], rules = withoutRules(form, broken);
    void run("Adding to your planner", async signal => {
      const checked = await applyCheck(signal, [...kept, ...option.sections.map(s => s.crn)], ids, undefined, next, undefined, undefined, rules);
      if (broken.length) setForm(rules);
      const conflicts = (checked?.issues ?? []).filter(i => i.severity === "CONFLICT" && i.crns.some(crn => option.sections.some(s => s.crn === crn))).length;
      setNotice(`${ids.map(courseLabel).join(", ")} added to your planner.${broken.length ? ` Your preferences now allow ${broken.map(r => r.label).join(" and ")}.` : ""}${conflicts ? " There is a conflict; see “Review your section selection”." : ""} Undo takes it back; Save schedule keeps it.`);
    });
  }
  const openDetail = useCallback(async (id: string) => {
    detailOperation.current?.abort(); const controller = new AbortController(); detailOperation.current = controller;
    setDetailId(id); setDetail(null); setDetailError(null); setDetailLoading(true); dialog.current?.showModal();
    try { const loaded = await loadCourseDetail(id, term, controller.signal); setDetail(loaded); setDetails(current => ({ ...current, [loaded.courseId]: loaded })); } catch (e) { if (!controller.signal.aborted) setDetailError(asError(e)); } finally { if (!controller.signal.aborted) setDetailLoading(false); }
  }, [term]);
  const boardKey = [...new Set(active?.sections.map(section => section.courseId) ?? [])].join(" ");
  useEffect(() => {
    // Section details for courses on the calendar, so dragging a placed section can show where it may move.
    const missing = boardKey.split(" ").filter(id => id && !details[id]);
    if (!term || !missing.length) return;
    const controller = new AbortController();
    void Promise.allSettled(missing.map(id => loadCourseDetail(id, term, controller.signal))).then(results => {
      if (controller.signal.aborted) return;
      const loaded = results.flatMap(r => r.status === "fulfilled" ? [r.value] : []);
      if (loaded.length) setDetails(current => ({ ...current, ...Object.fromEntries(loaded.map(d => [d.courseId, d])) }));
    });
    return () => controller.abort();
  }, [boardKey, term, details]);
  useEffect(() => {
    const plan = buildSemesterPlan(term, terms.find(item => item.term === term)?.name ?? term, selected, knownCourses, active?.sections);
    document.dispatchEvent(new CustomEvent("syllo:semester-plan", { detail: plan }));
  }, [term, terms, selected, knownCourses, active?.sections]);
  useEffect(() => {
    const open = (event: Event) => {
      if (!(event instanceof CustomEvent) || typeof event.detail !== "string" || !/^[A-Z]+-\d+(?:-\d+)?$/.test(event.detail)) return;
      void openDetail(event.detail);
    };
    document.addEventListener("syllo:open-semester-course", open);
    return () => document.removeEventListener("syllo:open-semester-course", open);
  }, [openDetail]);
  /** Ask the backend to check a set of CRNs. `nextSelected` applies a selection change in the same request (placing a section requires its course). */
  async function applyCheck(signal: AbortSignal, crns: string[], extraCourse?: string | string[], direction?: "undo" | "redo", nextSelected?: Record<string, "required" | "optional">, done?: string, drop?: string, rules: PreferenceForm = form, refuse?: (data: CheckResponse) => boolean) {
    const previous: Step = { crns: active?.sections.map(s => s.crn) ?? [], ...(rules !== form ? { rules: ruleFields(form) } : {}) };
    const record = () => setHistory(current => direction === "undo" ? { past: current.past.slice(0, -1), future: [...current.future, previous] } : direction === "redo" ? { past: [...current.past, previous], future: current.future.slice(0, -1) } : { past: [...current.past, previous].slice(-30), future: [] });
    if (direction && !crns.length) {
      // Back to an empty calendar: there is nothing to check, and the backend refuses a request without a required course.
      setSelected(selectionFor([])); boardCourses.current = []; record();
      setResult(null); setManual(null); setRequest(null); setEmptyWhy(null); clearExplanation(); setSuggestions(null);
      return null;
    }
    // Undo and redo also take courses off the plan, or put them back.
    const sel = nextSelected ?? (direction ? selectionFor(crns) : selected);
    const body = buildGenerateRequest(term, Object.keys(sel).filter(id => sel[id] === "required"), Object.keys(sel).filter(id => sel[id] === "optional"), rules);
    const courseIds = [...new Set([...boardCourses.current, ...(active?.sections.map(s => s.courseId) ?? []), ...[extraCourse ?? []].flat()])].filter(id => id !== drop && (!direction || sel[id]));
    if (courseIds.length > 30 || crns.length > 60) throw new Error("Manual plans support at most 30 additional courses and 60 sections.");
    const data = await checkSchedule({ term, preferences: body.preferences, courseIds, crns: [...new Set(crns)], includeClosedSections: body.includeClosedSections }, signal);
    if (refuse?.(data)) return data;
    boardCourses.current = courseIds;
    if (nextSelected) setSelected(nextSelected);
    if (direction) setSelected(sel);
    record();
    setRequest(body); setManual(data); clearExplanation(); setSuggestions(null);
    if (done) setNotice(done);
    return data;
  }
  function selectionFor(crns: string[]): Selection {
    const next = { ...selected }, courseOf = (crn: string) => active?.sections.find(s => s.crn === crn)?.courseId ?? Object.values(details).find(d => d.sections.some(s => s.crn === crn))?.courseId;
    const after = new Set(crns.map(courseOf));
    for (const section of active?.sections ?? []) if (!after.has(section.courseId)) delete next[section.courseId];
    for (const id of after) if (id) next[id] ??= "required";
    return next;
  }
  function manualCheck(crns: string[], extraCourse?: string) {
    void run("Checking sections", async signal => { await applyCheck(signal, crns, extraCourse); });
  }
  function stepBack(direction: "undo" | "redo") {
    const step = (direction === "undo" ? history.past : history.future).at(-1);
    if (!step) return;
    const rules = step.rules ? { ...form, ...step.rules } : form;
    void run("Checking sections", async signal => { await applyCheck(signal, step.crns, undefined, direction, undefined, undefined, undefined, rules); if (step.rules) setForm(rules); });
  }
  const requireCourse = (courseId: string) => ({ ...selected, [courseId]: "required" as const });
  function addCrn(crn: string, courseId?: string) {
    void run("Checking sections", async signal => { await applyCheck(signal, [...(active?.sections.map(s => s.crn) ?? []), crn], courseId, undefined, courseId ? requireCourse(courseId) : undefined); });
  }
  /** Put a whole package (a lecture with its linked lab/recitation) on the calendar, replacing that course's current sections. */
  function placePackage(courseId: string, crns: string[], label: string) {
    setMoving(null); setMenu(null);
    void run("Placing sections", async signal => { await applyCheck(signal, replaceCourse(active?.sections ?? [], courseId, crns), courseId, undefined, requireCourse(courseId), `${courseId}: ${label} placed. The backend checked links, conflicts and credits.`); });
  }
  /** Add an option from the course details. Unlike a drop, it is only placed when the backend finds nothing wrong with these sections. */
  async function placeFromDetails(courseId: string, crns: string[], label: string): Promise<PlaceResult> {
    let result: PlaceResult = { ok: false, messages: ["Something else changed the calendar first. Please try again."] };
    setMoving(null); setMenu(null);
    await run("Placing sections", async signal => {
      let reasons: string[] = [];
      const already = board.some(s => s.courseId === courseId);
      try {
        await applyCheck(signal, replaceCourse(board, courseId, crns), courseId, undefined, requireCourse(courseId), `${courseLabel(courseId)}: ${label} placed.`, undefined, undefined, data => (reasons = refusalReasons(data.issues, crns, already)).length > 0);
        result = { ok: !reasons.length, messages: reasons };
      } catch (e) { if (!signal.aborted) result = { ok: false, messages: [asError(e).message] }; }
    });
    return result;
  }
  /** A course card dropped on the calendar, or Add to plan / Add to next semester: place the first package that is open and fits the other courses; drag its sections to change it. */
  function dropCourse(courseId: string) {
    if (active?.sections.some(section => section.courseId === courseId)) { setNotice(`${courseId} is already on the calendar. Drag its sections onto a highlighted slot to switch times.`); return; }
    void run("Placing course", async signal => {
      const loaded = details[courseId] ?? await loadCourseDetail(courseId, term, signal);
      setDetails(current => ({ ...current, [loaded.courseId]: loaded }));
      const chosen = firstFittingPackage(sectionPackages(loaded), active?.sections ?? [], form.includeClosedSections);
      if (!chosen) { setSelected(requireCourse(courseId)); setNotice(`${courseId} added to your plan. It has no sections with linked meetings to place on the calendar; open its details to review them.`); return; }
      await applyCheck(signal, replaceCourse(active?.sections ?? [], courseId, chosen.crns), courseId, undefined, requireCourse(courseId), `${courseId}: ${chosen.label} placed. Drag a section onto a highlighted slot to switch.`);
    });
  }
  /** Take a course off the plan and the calendar, keeping every other placed section (never clears the whole schedule). */
  function removeCourse(courseId: string) {
    setMenu(null); setMenuPreview(null);
    const next = { ...selected }; delete next[courseId];
    const remaining = (active?.sections ?? []).filter(section => section.courseId !== courseId);
    for (const section of remaining) next[section.courseId] ??= "required";
    if (!active?.sections.some(section => section.courseId === courseId)) {
      setSelected(next); boardCourses.current = boardCourses.current.filter(id => id !== courseId); setNotice(`${courseId} removed from your plan.`); return;
    }
    if (!remaining.length) { invalidate(); setSelected(next); setNotice(`${courseId} removed. Your calendar is empty.`); return; }
    void run("Removing course", async signal => { await applyCheck(signal, remaining.map(section => section.crn), undefined, undefined, next, `${courseId} removed from the calendar. Undo brings it back.`, courseId); });
  }
  const difficultyOf = (courseId: string, crn: string) => sectionDifficulty(details[courseId], crn);
  /** Load a course's sections in the background (hovering or dragging its card) so its previews can appear without a click. */
  const prefetch = useCallback((courseId: string) => {
    if (!term || details[courseId] || prefetching.current.has(courseId)) return;
    prefetching.current.add(courseId);
    void loadCourseDetail(courseId, term).then(loaded => setDetails(current => ({ ...current, [loaded.courseId]: loaded }))).catch(() => undefined).finally(() => prefetching.current.delete(courseId));
  }, [term, details]);
  /** Hover previews wait a moment so sweeping the pointer across the list does not flicker the calendar; leaving clears at once. */
  const hoverSoon = (apply: () => void) => { window.clearTimeout(hoverTimer.current); hoverTimer.current = window.setTimeout(apply, 180); };
  const hoverOff = (apply: () => void) => { window.clearTimeout(hoverTimer.current); apply(); };
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);
  const board = active?.sections ?? [];
  const ghostOf = (courseId: string, s: DetailSection, crns: string[], droppable: boolean, note?: string): CalendarGhost =>
    ({ key: `${droppable ? "drop" : "preview"}:${s.crn}:${crns.join("+")}`, courseId, crn: s.crn, sectionCode: s.sectionCode, componentType: s.componentType, meetings: s.meetings, crns, instructors: s.instructors, difficulty: difficultyOf(courseId, s.crn), droppable, note,
      overlaps: [...new Set(board.filter(b => b.courseId !== courseId && meetingsOverlap(s.meetings, b.meetings)).map(b => b.courseId))] });
  /** While the pointer is over a drop box, also outline the sections that come with it (the lab of a lecture), unless they are already placed. */
  const companions = (courseId: string, drop: CalendarGhost | undefined) => {
    const d = details[courseId];
    if (!d || !drop) return [];
    return drop.crns.filter(crn => crn !== drop.crn && !board.some(s => s.crn === crn)).flatMap(crn => { const s = d.sections.find(x => x.crn === crn); return s ? [ghostOf(courseId, s, drop.crns, false, `Comes with ${drop.componentType.toLowerCase()} ${drop.sectionCode}`)] : []; });
  };
  let ghosts: CalendarGhost[] = [], fadedCrns: string[] = [];
  if (moving && details[moving.courseId]) {
    const drops = sectionMoves(details[moving.courseId], board, moving.crn, form.includeClosedSections).map(m => ghostOf(moving.courseId, m.section, m.crns, true, "Drop to switch"));
    const focused = drops.find(g => g.key === ghostFocus);
    ghosts = [...drops, ...companions(moving.courseId, focused)];
  } else if (draggingCourse && details[draggingCourse]) {
    const d = details[draggingCourse], others = board.filter(s => s.courseId !== d.courseId), packages = sectionPackages(d);
    const drops = [...new Set(packages.map(p => p.crns[0]))].flatMap(lectureCrn => {
      const chosen = firstFittingPackage(packages.filter(p => p.crns[0] === lectureCrn), others, form.includeClosedSections);
      const lecture = d.sections.find(s => s.crn === lectureCrn);
      return chosen && lecture ? [ghostOf(d.courseId, lecture, chosen.crns, true, "Drop here")] : [];
    });
    const focused = drops.find(g => g.key === ghostFocus);
    ghosts = [...drops, ...companions(d.courseId, focused)];
  } else if (menu && menuPreview) {
    const d = details[menu.section.courseId];
    ghosts = d ? menuPreview.sections.map(s => ghostOf(d.courseId, s, menuPreview.crns, false, "Would move here")) : [];
    fadedCrns = board.filter(s => s.courseId === menu.section.courseId && !menuPreview.crns.includes(s.crn)).map(s => s.crn);
  } else if (!menu && hoverSection && details[hoverSection.courseId]) {
    ghosts = sectionMoves(details[hoverSection.courseId], board, hoverSection.crn, form.includeClosedSections).map(m => ghostOf(hoverSection.courseId, m.section, m.crns, false, "Drag here to switch"));
  } else if (!menu && cardHover && details[cardHover] && !board.some(s => s.courseId === cardHover)) {
    const chosen = firstFittingPackage(sectionPackages(details[cardHover]), board, form.includeClosedSections);
    ghosts = chosen ? chosen.sections.map(s => ghostOf(cardHover, s, chosen.crns, false, "Would go here")) : [];
  }
  const menuOptions: SwapOption[] = menu && details[menu.section.courseId] ? swapOptions(details[menu.section.courseId], active?.sections ?? [], menu.section.crn) : [];
  const closeMenu = useCallback(() => { setMenu(null); setMenuPreview(null); }, []);
  /** Course cards: hovering previews where the course would go; dragging shows a drop box for every lecture option. */
  const cardEvents = (courseId: string) => ({
    draggable: true,
    title: "Drag onto the calendar; point at it to preview where it would go",
    onDragStart: (e: DragEvent) => { e.dataTransfer.setData(COURSE_DRAG_TYPE, courseId); e.dataTransfer.effectAllowed = "copy"; hoverOff(() => setCardHover(null)); setGhostFocus(null); setDraggingCourse(courseId); prefetch(courseId); },
    onDragEnd: () => { setDraggingCourse(null); setGhostFocus(null); },
    onPointerEnter: () => { prefetch(courseId); hoverSoon(() => setCardHover(courseId)); },
    onPointerLeave: () => hoverOff(() => setCardHover(current => current === courseId ? null : current)),
    onFocus: () => { prefetch(courseId); hoverSoon(() => setCardHover(courseId)); },
    onBlur: () => hoverOff(() => setCardHover(current => current === courseId ? null : current)),
  });
  /** Rename and delete go through the same checked write as saving; the list shown is always the list stored. */
  function persist(next: SavedPlan[]) {
    const written = writeSavedPlans(next);
    if (written.ok) setSaved(next); else setError(new Error(written.message));
  }
  function flashSaved(message: string) { setSavedNote(message); window.clearTimeout(noteTimer.current); noteTimer.current = window.setTimeout(() => setSavedNote(""), 8000); }
  /** Saves the schedule on the calendar (the selected alternative). "Saved" is shown only after the plan is read back from storage. */
  function save() {
    if (!active || !request) return;
    const courseIds = [...new Set(active.sections.map(s => s.courseId))];
    const outcome = savePlan({ name: planName((terms.find(t => t.term === term)?.name ?? term).replace(/ Semester$/, ""), courseIds, readSavedPlans()), request, crns: active.sections.map(s => s.crn), courseIds, credits: active.totalCredits });
    if (!outcome.ok) { setNotice(""); setSavedNote(""); setError(new Error(outcome.message)); return; }
    setError(null); setSaved(outcome.plans); setNotice("Schedule saved successfully! Find it under Saved schedules."); flashSaved("Schedule saved successfully!");
  }
  function loadSaved(plan: SavedPlan) {
    if (hasWork && !window.confirm("Open this saved schedule? Your current plan has not been saved and will be replaced.")) return;
    invalidate(); setTerm(plan.request.term); setForm(formFromPreferences(plan.request.preferences, { ...defaultForm, includeClosedSections: plan.request.includeClosedSections, maxResults: String(plan.request.maxResults) }));
    setSelected(Object.fromEntries([...plan.request.preferences.hardConstraints.requiredCourseIds.map(id => [id, "required"]), ...(plan.request.preferences.softPreferences?.optionalCourseIds?.value ?? []).map(id => [id, "optional"])]));
    document.querySelector<HTMLButtonElement>('[data-route="planner"]')?.click();
    void run("Refreshing saved plan", async signal => { const data = await checkSchedule({ term: plan.request.term, preferences: plan.request.preferences, courseIds: plan.courseIds ?? [], crns: plan.crns, includeClosedSections: plan.request.includeClosedSections }, signal); setManual(data); setRequest(plan.request); });
  }
  const errors = error instanceof ApiError ? error.errors : [];
  const changeTerm = (value: string) => { invalidate(); lastChatRules.current = null; setTerm(value); setSelected({}); setKnownCourses({}); setDetails({}); setMoving(null); setQ(""); setSubject(""); setSearchOpen(false); setSuggestOpen(false); setSearch({ q: "", subject: "", page: 0 }); setDetail(null); dialog.current?.close(); };
  /** Added but without a time on the calendar (no sections to place, or not placed yet): shown under the calendar so they can be removed. */
  const unplaced = Object.keys(selected).filter(id => !board.some(section => section.courseId === id));
  const courseDetails = (id: string) => { setSearchOpen(false); void openDetail(id); };
  return <>{termHost && createPortal(<label className="api-term-label">Planning term<select aria-label="Catalog term" value={term} disabled={termsLoading || !terms.length} onChange={e => changeTerm(e.target.value)}><option value="" disabled>{termsLoading ? "Loading terms…" : "Select term"}</option>{terms.map(t => <option key={t.term} value={t.term}>{t.name}</option>)}</select></label>, termHost)}{createPortal(<div className="api-planner" data-api-planner>
    <div className={`api-planner-columns${assistantOpen ? " is-assistant-open" : ""}`}>
      <div className="api-semester-main manual-planner">
        <div className="api-catalog-panel course-search-area">
          <form className="api-search" onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setSuggestOpen(false); }} onSubmit={e => { e.preventDefault(); setSuggestOpen(false); setSearchOpen(true); setSearch({ q: q.trim(), subject: subject.trim(), page: 0 }); }}>
            <CourseSearchBox term={term} subject={subject} q={q} onQ={setQ} open={suggestOpen} onOpen={open => { setSuggestOpen(open); if (open) setSearchOpen(false); }} browsing={searchOpen} onBrowse={() => setSearchOpen(true)} onPick={courseDetails} />
            <label className="api-subject-label">Subject<input aria-label="Subject filter" maxLength={10} pattern="[A-Za-z]*" value={subject} onChange={e => setSubject(e.target.value.toUpperCase())} placeholder="All subjects" /></label>
          </form>
          {termsLoading && <p role="status">Loading catalog terms…</p>}
          <ErrorNotice error={termsError} retry={() => setReload(v => v + 1)} />
          {!termsLoading && !termsError && !terms.length && <p role="status">No catalog terms are available. Ask the catalog maintainer to configure a term.</p>}
          <div id="api-search-results" className="api-search-dropdown" hidden={!searchOpen}>
            <div className="api-row"><strong>{catalog ? `${catalog.totalItems} courses found` : "Course search"}</strong><button type="button" className="api-close" aria-label="Close course search results" onClick={() => setSearchOpen(false)}>×</button></div>
            {catalogLoading && <p role="status">Loading courses…</p>}<ErrorNotice error={catalogError} retry={() => setReload(v => v + 1)} />
            {catalog && <>{!catalog.items.length && <p role="status">No courses match these filters. Try another code, subject or topic.</p>}<div className="api-course-results">{catalog.items.map(course => <article key={course.courseId} data-api-course={course.courseId} {...cardEvents(course.courseId)}>
              <div className="api-row"><strong>{course.courseId}</strong><span>{course.credits} credits · {course.sectionCount} sections</span></div><h3>{course.title}</h3><Prediction rating={course.predictedRating} compact />
              <div className="api-row"><button type="button" className="button primary" data-add-next-semester={course.courseId} disabled={Boolean(busy) || selected[course.courseId] === "required" || active?.sections.some(section => section.courseId === course.courseId)} onClick={() => dropCourse(course.courseId)}>{selected[course.courseId] === "required" || active?.sections.some(section => section.courseId === course.courseId) ? "Added to next semester" : "Add to next semester"}</button><button type="button" className="button" onClick={() => courseDetails(course.courseId)}>Details &amp; sections</button></div>
            </article>)}</div><div className="api-row api-search-pages"><button type="button" disabled={catalog.page === 0} onClick={() => setSearch(s => ({ ...s, page: s.page - 1 }))}>Previous</button><span>Page {catalog.totalPages ? catalog.page + 1 : 0} of {catalog.totalPages}</span><button type="button" disabled={catalog.page + 1 >= catalog.totalPages} onClick={() => setSearch(s => ({ ...s, page: s.page + 1 }))}>Next</button></div></>}
          </div>
        </div>
        <ErrorNotice error={error} />{notice && <p role="status">{notice}</p>}{busy && <p role="status">{busy}…</p>}
        <div className="api-schedule-workspace schedule-workspace">
          <div className="api-calendar-column schedule-calendar-column">
            <ApiWeekCalendar toolbar={<>
              <button type="button" className="button quiet sem-undo" disabled={Boolean(busy) || !history.past.length} aria-label="Undo section change" onClick={() => stepBack("undo")}>Undo</button>
              <button type="button" className="button quiet" disabled={Boolean(busy) || !history.future.length} aria-label="Redo section change" onClick={() => stepBack("redo")}>Redo</button>
              <button type="button" className="button primary sem-save" disabled={!active || !request} onClick={save}>Save schedule</button><button type="button" className="button quiet" disabled={!hasWork} onClick={() => setConfirmClear(true)}>Clear</button>{savedNote && <span className="api-save-note" role="status">{savedNote}</span>}
            </>} totalCredits={active?.totalCredits ?? 0} sections={active?.sections ?? []} onDrop={crn => addCrn(crn, detail?.sections.some(s => s.crn === crn) ? detail.courseId : undefined)} onCourseDrop={dropCourse} onRemoveCourse={section => removeCourse(section.courseId)} onSectionMenu={(section, x, y) => setMenu({ section, x, y })} difficultyFor={section => difficultyOf(section.courseId, section.crn)} onSectionDragStart={section => { setMenu(null); hoverOff(() => setHoverSection(null)); setGhostFocus(null); setMoving(section); }} onSectionHover={section => section ? (moving || draggingCourse ? undefined : (prefetch(section.courseId), hoverSoon(() => setHoverSection(section)))) : hoverOff(() => setHoverSection(null))} fadedCrns={fadedCrns} onGhostEnter={ghost => setGhostFocus(ghost.key)} onSectionDragEnd={() => { setMoving(null); setGhostFocus(null); }} ghosts={ghosts} onGhostDrop={ghost => { setDraggingCourse(null); setGhostFocus(null); placePackage(ghost.courseId, ghost.crns, `${ghost.componentType.charAt(0)}${ghost.componentType.slice(1).toLowerCase()} ${ghost.sectionCode}`); }} onRemove={crn => manualCheck(active?.sections.filter(s => s.crn !== crn).map(s => s.crn) ?? [])} onOpenCourse={courseDetails} />
            {unplaced.length > 0 && <div className="api-unplaced"><span>Not on the calendar yet:</span>{unplaced.map(id => <span className="api-unplaced-course" key={id}><button type="button" onClick={() => courseDetails(id)}>{courseLabel(id)}</button><button type="button" aria-label={`Remove ${id}`} disabled={Boolean(busy)} onClick={() => removeCourse(id)}>×</button></span>)}</div>}
            {confirmClear && <div className="api-clear-confirm" role="alertdialog" aria-label="Clear current plan"><p>Clear your current plan? Your saved schedules are kept.</p><div className="api-row"><button type="button" className="button" onClick={clearPlan}>Yes, clear</button><button type="button" className="button quiet" onClick={() => setConfirmClear(false)}>Keep plan</button></div></div>}
            {active && <ScheduleFacts schedule={active} />}
          </div>
        </div>
        {menu && <SectionMenu section={menu.section} x={menu.x} y={menu.y} options={menuOptions} loading={!details[menu.section.courseId]} difficultyOf={crn => difficultyOf(menu.section.courseId, crn)}
          onSwap={option => { setMenuPreview(null); placePackage(menu.section.courseId, option.crns, option.label); }} onPreview={setMenuPreview} onDetails={() => { const id = menu.section.courseId; setMenu(null); courseDetails(id); }} onRemove={() => removeCourse(menu.section.courseId)} onClose={closeMenu} />}
        {result && <ScheduleAlternatives result={result} selected={manual ? -1 : alternative} onSelect={index => { operation.current?.abort(); setBusy(""); setAlternative(index); setManual(null); clearExplanation(); setSuggestions(null); setError(null); }} />}
        {emptyWhy && result && !result.schedules.length && <div className="api-error" role="alert"><strong>No schedule could be generated</strong><p>{emptyWhy.text}</p>{emptyWhy.lowerMinimumTo !== null && <button type="button" className="button" onClick={() => { updateForm({ ...form, minCredits: String(emptyWhy.lowerMinimumTo) }); setEmptyWhy(null); setNotice(`Minimum credits set to ${emptyWhy.lowerMinimumTo}. Generate schedules again.`); }}>Set minimum to {emptyWhy.lowerMinimumTo} credits</button>}</div>}
        {manual && <section aria-label="Manual section validation"><h3>{manual.complete ? "Section selection is complete" : "Review your section selection"}</h3><ul>{manual.issues.map((issue, i) => <li key={i} className={issue.severity === "CONFLICT" ? "api-field-error" : ""}>{issue.severity}: {issue.message}</li>)}</ul><details><summary>Sections that could complete your selection</summary>{manual.candidates.map(c => <p key={c.crn}><button type="button" disabled={Boolean(busy) || !c.fits} onClick={() => addCrn(c.crn, c.courseId)}>{c.courseId} / {c.crn}{c.completesLecture ? " · completes lecture" : ""}</button> {c.reasons.join(" ")}</p>)}</details></section>}
        {active && request && <div className="api-actions"><button type="button" className="button" disabled={Boolean(busy)} onClick={() => void run("Explaining schedule", async signal => setExplanation(await explainSchedule(term, active, request.preferences, signal)))}>Explain selected schedule</button><button type="button" className="button" disabled={Boolean(busy)} onClick={() => void run("Finding electives", async signal => setSuggestions(await suggestElectives({ term, preferences: request.preferences, courseIds: active.sections.map(s => s.courseId), crns: active.sections.map(s => s.crn), includeClosedSections: request.includeClosedSections, q: search.q, ...(search.subject ? { subject: search.subject } : {}), limit: 5 }, signal)))}>Find electives that fit</button></div>}
        {explaining && <p role="status">AI is reviewing the result…</p>}{explanation && <section className="api-explanation"><h3>Schedule explanation</h3><p>{explanation.explanation}</p><ul>{explanation.highlights.map(h => <li key={h}>{h}</li>)}</ul></section>}{suggestions && <section><h3>Electives that fit</h3>{!suggestions.suggestions.length && <p>No matching electives fit the current selection.</p>}{suggestions.suggestions.map(s => <article key={s.courseId}><h4>{s.courseId} — {s.title}</h4><ScheduleFacts schedule={s} /><button type="button" className="button" onClick={() => manualCheck([...(active?.sections.map(section => section.crn) ?? []), ...s.sections.map(section => section.crn)], s.courseId)}>Add suggested sections</button></article>)}</section>}
      </div>
      <aside className="api-plan-panel" id="api-planning-panel" hidden={!assistantOpen} aria-label="Ask Syllo AI"><div className="api-row intelligence-heading"><div><strong>Ask Syllo AI</strong><small>Ask about courses, or say what you want to take</small></div><button type="button" className="api-close" aria-label="Close Syllo AI" onClick={() => setAssistantOpen(false)}>×</button></div>
        <SylloChat key={term} term={term} onPlan={planFromChat} onAdd={addOption} busy={Boolean(busy)} placedCrns={board.map(s => s.crn)} details={details} onNeedDetails={prefetch} />
        <details className="api-preferences-fold"><summary>Planning preferences</summary>
          <ApiPreferences value={form} onChange={updateForm} errors={errors} />
          <button type="button" className="button primary api-generate" disabled={Boolean(busy) || !term || !Object.keys(selected).length} onClick={generate}>Generate schedules</button>
        </details>
      </aside>
    </div>
<dialog className="api-course-dialog" aria-labelledby="cd-title" ref={dialog} onClose={() => { detailOperation.current?.abort(); }}>{detailId && <CourseDetailsModal key={`${term}:${detailId}`} courseId={detailId} term={term} termName={terms.find(t => t.term === term)?.name ?? ""} detail={detail} loading={detailLoading} error={detailError && <ErrorNotice error={detailError} retry={() => void openDetail(detailId)} />} busy={Boolean(busy)} board={board} onPlace={placeFromDetails} onRemove={removeCourse} onClose={() => dialog.current?.close()} />}</dialog>
  </div>, host)}{savedHost && createPortal(<div className="api-saved"><p>Stored in this browser only. Reopening a schedule checks the latest catalog and meeting data.</p>{!saved.length && <p>No saved schedules yet. Generate or build a schedule in Plan My Semester, then choose Save schedule.</p>}{saved.map(plan => <article className="saved-card" key={plan.id}><h2>{plan.name}</h2><p>{plan.courseIds.map(id => id.replace("-", " ")).join(" · ")}</p><p>{plan.request.term}{plan.credits ? ` · ${plan.credits} credits` : ""} · {plan.crns.length} sections{plan.savedAt ? ` · saved ${new Date(plan.savedAt).toLocaleDateString()}` : ""}</p><button type="button" className="button primary" onClick={() => loadSaved(plan)}>Open schedule</button><button type="button" onClick={() => { const name = window.prompt("Rename schedule", plan.name); if (name?.trim()) persist(saved.map(p => p.id === plan.id ? { ...p, name: name.trim().slice(0, 120) } : p)); }}>Rename</button><button type="button" onClick={() => persist(saved.filter(p => p.id !== plan.id))}>Delete</button></article>)}</div>, savedHost)}</>;
}
