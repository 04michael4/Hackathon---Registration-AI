"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { askCourseChat } from "@/lib/api/scheduleClient";
import type { CourseDetail } from "@/lib/api/types";
import { asChatMessages, cardCourses, teachersOf, type PlanOption, type PlanReply, type ThreadMessage } from "@/lib/planChat";

/**
 * The planner's one AI assistant. Questions are answered by the backend from the catalog; a request to take courses goes to
 * `onPlan`, which returns real options from the scheduling engine, each with a button for the calendar. Nothing is stored.
 */
export function SylloChat({ term, onPlan, onAdd, busy, placedCrns, details, onNeedDetails }: Readonly<{ details: Record<string, CourseDetail>; onNeedDetails: (courseId: string) => void; term: string; onPlan: (request: string) => Promise<PlanReply>; onAdd: (option: PlanOption) => void; busy: boolean; placedCrns: string[] }>) {
  const [draft, setDraft] = useState(""), [messages, setMessages] = useState<ThreadMessage[]>([]), [waiting, setWaiting] = useState(""), [error, setError] = useState("");
  const log = useRef<HTMLDivElement>(null), pending = useRef<AbortController | null>(null);

  useEffect(() => () => pending.current?.abort(), []);
  // Show the start of a new reply: with options it can be taller than the log.
  useEffect(() => { const last = log.current?.lastElementChild; if (log.current && last instanceof HTMLElement) log.current.scrollTop = last.offsetTop - 8; }, [messages, waiting, error]);

  const send = async (event?: FormEvent) => {
    event?.preventDefault();
    const text = draft.trim();
    if (!text || waiting || busy || !term) return;
    const next: ThreadMessage[] = [...messages, { role: "USER", text }];
    const controller = new AbortController();
    pending.current = controller;
    setMessages(next); setDraft(""); setError(""); setWaiting("Looking through the course data…");
    try {
      const { reply, planRequest } = await askCourseChat(term, asChatMessages(next), controller.signal);
      let answer: ThreadMessage = { role: "ASSISTANT", text: reply };
      if (planRequest) {
        setWaiting("Finding times that fit…");
        answer = { role: "ASSISTANT", ...await onPlan(planRequest) };
      }
      if (!controller.signal.aborted) setMessages([...next, answer]);
    } catch (problem) {
      if (controller.signal.aborted) return;
      // Put the message back so it can be sent again.
      setMessages(messages); setDraft(text);
      setError(problem instanceof Error ? problem.message : "The request failed. Please retry.");
    } finally {
      if (!controller.signal.aborted) setWaiting("");
    }
  };

  return <section className="syllo-chat" aria-label="Chat with Syllo AI">
    <div className="syllo-chat-log" ref={log} role="log" aria-live="polite" tabIndex={0}>
      {!messages.length && <p className="syllo-chat-hint">Try “I would like to take CSE 109 and MATH 205 before 12pm” or “Which CSE courses don’t meet on Friday?”</p>}
      {messages.map((m, i) => <div key={i} className={m.role === "USER" ? "from-student" : "from-syllo"}><p>{m.text}</p>
        {m.options?.map((option, n) => <OptionCard key={n} option={option} title={option.title ?? `Option ${n + 1}`} added={option.sections.every(s => placedCrns.includes(s.crn))} busy={busy} onAdd={() => onAdd(option)} details={details} onNeedDetails={onNeedDetails} />)}</div>)}
      {waiting && <p className="syllo-chat-hint">{waiting}</p>}
      {error && <p className="syllo-chat-error" role="alert">{error}</p>}
    </div>
    <form onSubmit={send}>
      <textarea id="syllo-chat-input" rows={2} maxLength={2000} value={draft} aria-label="Message Syllo AI" placeholder="Ask, or say what you want to take…" onChange={e => setDraft(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) void send(e); }} />
      <button type="submit" disabled={Boolean(waiting) || busy || !term || !draft.trim()}>Send</button>
    </form>
    <small>AI can be wrong, so check course details. Messages go to an outside AI service: don’t enter personal information.</small>
  </section>;
}

function OptionCard({ option, title, added, busy, onAdd, details, onNeedDetails }: Readonly<{ details: Record<string, CourseDetail>; onNeedDetails: (courseId: string) => void; option: PlanOption; title: string; added: boolean; busy: boolean; onAdd: () => void }>) {
  return <article className="syllo-option" aria-label={title}>
    <header><strong>{title}</strong><span>{option.credits} credits</span></header>
    {cardCourses(option).map(course => <div key={course.id}><CourseName name={course.name} option={option} detail={details[course.id]} onNeed={() => onNeedDetails(course.id)} />{course.times.map(time => <span key={time}>{time}</span>)}</div>)}
    {option.breaks && option.breaks.length > 0 && <p className="syllo-option-breaks">Has {option.breaks.map(r => r.label).join(", ")}</p>}
    <button type="button" disabled={added || busy} onClick={onAdd} aria-label={added ? `${title} is on your planner` : `Add ${title} to planner`}>{added ? "✓ On your planner" : "Add to planner"}</button>
  </article>;
}

/** The course name on an option: pointing at it, focusing it or clicking it shows who teaches it, their rating and the credits. A click keeps it open. */
function CourseName({ name, option, detail, onNeed }: Readonly<{ name: string; option: PlanOption; detail: CourseDetail | undefined; onNeed: () => void }>) {
  const [card, setCard] = useState<{ left: number; top: number; pinned: boolean } | null>(null);
  const button = useRef<HTMLButtonElement>(null), id = useId(), open = card !== null;
  const show = (pinned: boolean) => {
    const box = button.current?.getBoundingClientRect();
    if (!box) return;
    onNeed();
    // Beside the panel when there is room, otherwise under the name (above it near the bottom of the screen).
    const beside = box.left >= 300;
    setCard({ pinned, left: beside ? box.left - 292 : Math.max(8, Math.min(box.left, window.innerWidth - 288)), top: beside ? Math.max(8, Math.min(box.top - 8, window.innerHeight - 220)) : box.bottom + 210 > window.innerHeight ? Math.max(8, box.top - 200) : box.bottom + 6 });
  };
  useEffect(() => {
    if (!open) return;
    const close = () => setCard(null);
    const outside = (e: PointerEvent) => { if (!(e.target instanceof Node && button.current?.contains(e.target))) close(); };
    document.addEventListener("pointerdown", outside); window.addEventListener("scroll", close, true); window.addEventListener("resize", close);
    return () => { document.removeEventListener("pointerdown", outside); window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close); };
  }, [open]);
  const teachers = detail ? teachersOf(detail, option) : [];
  return <><button type="button" ref={button} className="syllo-course-name" aria-expanded={open} aria-describedby={open ? id : undefined}
    onPointerEnter={e => { if (e.pointerType === "mouse" && !card) show(false); }} onPointerLeave={() => { if (!card?.pinned) setCard(null); }}
    onFocus={() => { if (!card) show(false); }} onBlur={() => setCard(null)} onClick={() => { if (card?.pinned) setCard(null); else show(true); }}
    onKeyDown={e => { if (e.key === "Escape" && card) { e.stopPropagation(); setCard(null); } }}>{name}</button>
    {card && createPortal(<div className="syllo-course-card" id={id} role="tooltip" ref={node => { node?.style.setProperty("left", `${card.left}px`); node?.style.setProperty("top", `${card.top}px`); }}>
      <strong>{name}</strong>
      {!detail ? <p>Loading details…</p> : <>
        <span>{detail.credits} credits</span>
        {!teachers.length && <p>Professor not listed yet</p>}
        {teachers.map(t => <div key={t.name}><b>{t.name}</b>
          {t.quality ? <><span className="syllo-rating">★ {t.quality}<small> / 5</small></span>{t.difficulty && <span>Difficulty {t.difficulty} / 10</span>}<small>{t.basis}</small></> : <span>No rating yet</span>}</div>)}</>}
    </div>, document.body)}</>;
}
