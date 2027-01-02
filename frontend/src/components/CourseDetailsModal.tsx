"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { CourseDetail, InstructorRating, ObservedRating, PrerequisiteRule, ScheduleSection } from "@/lib/api/types";
import { bannerChoices, chosenSections, clashes, classOptions, dayNames, kindName, listed, personName, placeName, plural, restrictions, ruleHeading, seatState, startingPicks, timeNotes, timeRange, type ClassOption } from "@/lib/courseFacts";
import { courseLabel } from "@/lib/planSession";
import type { DetailSection } from "@/lib/sectionPackages";
import { Prediction } from "./CatalogCourseDetails";
import { RatingHistoryChart } from "./RatingHistoryChart";

const FIRST_OPTIONS = 6;
const catalogSearch = (courseId: string) => `https://catalog.lehigh.edu/search/?P=${encodeURIComponent(courseId.split("-").slice(0, 2).join(" "))}`;

/** What happened when the student pressed Add: placed, or the backend's reasons why not. */
export interface PlaceResult { ok: boolean; messages: string[] }
interface Props {
  courseId: string; termName: string; term: string; detail: CourseDetail | null; loading: boolean; error: ReactNode; busy: boolean; board: readonly ScheduleSection[];
  onPlace: (courseId: string, crns: string[], label: string) => Promise<PlaceResult>; onRemove: (courseId: string) => void; onClose: () => void;
}
type OptionProps = Readonly<{ course: CourseDetail; board: readonly ScheduleSection[]; busy: boolean; onPlace: Props["onPlace"]; onRemove: Props["onRemove"] }>;

const Link = ({ href, children }: Readonly<{ href: string; children: ReactNode }>) => <a className="cd-link" href={href} target="_blank" rel="noopener noreferrer">{children}<span className="syllo-sr-only"> (opens in a new tab)</span></a>;

/** One instructor's numbers, real reviews and predictions kept apart. A profile or prediction without values counts as missing. */
interface Ratings { observed: ObservedRating | undefined; predicted: InstructorRating | undefined }
const ratingsOf = (course: CourseDetail, name: string): Ratings => ({
  observed: course.observedRatings.find(r => r.name === name && r.rating !== null),
  predicted: course.sections.flatMap(s => s.instructorRatings).find(r => r.name === name && (r.predictedQuality !== null || r.predictedDifficulty !== null)),
});
const isRated = (course: CourseDetail, name: string) => { const r = ratingsOf(course, name); return Boolean(r.observed || r.predicted); };
const ratedFirst = (course: CourseDetail, names: string[]) => [...names].sort((a, b) => Number(isRated(course, b)) - Number(isRated(course, a)));

function Score({ label, value }: Readonly<{ label: string; value: number | null }>) {
  return <div className="cd-score"><dt>{label}</dt><dd>{value === null ? "–" : <><strong>{value.toFixed(1)}</strong><small>/5</small></>}</dd>
    {value !== null && <dd aria-hidden="true"><svg viewBox="0 0 50 4" preserveAspectRatio="none" focusable="false"><rect className="cd-score-track" width="50" height="4" rx="2" /><rect className="cd-score-fill" width={value * 10} height="4" rx="2" /></svg></dd>}</div>;
}

/** The numbers on a class card: what students said, then what Syllo predicts. */
function Scores({ course, name, named }: Readonly<{ course: CourseDetail; name: string; named: boolean }>) {
  const { observed, predicted } = ratingsOf(course, name);
  return <div className="cd-scores">{named && <p className="cd-scores-name">{personName(name)}</p>}
    <section className="cd-source is-real" aria-label={`Rate My Professors, ${personName(name)}`}><p>Rate My Professors</p>
      {observed ? <><dl><Score label="Rating" value={observed.rating} /><Score label="Difficulty" value={observed.difficulty} /></dl><small><Link href={observed.profileUrl}>{plural(observed.ratingCount, "review")}</Link>{observed.lowSample && " · very few"}</small></> : <small>No reviews found</small>}</section>
    <section className="cd-source is-predicted" aria-label={`Syllo prediction, ${personName(name)}`}><p>Syllo prediction</p>
      {predicted ? <><dl><Score label="Quality" value={predicted.predictedQuality} /><Score label="Difficulty" value={predicted.predictedDifficulty} /></dl>{predicted.confidence && <small>{kindName(predicted.confidence)} confidence</small>}</> : <small>Not available</small>}</section>
  </div>;
}

function Meetings({ section, rooms }: Readonly<{ section: DetailSection; rooms: boolean }>) {
  if (!section.meetings.length) return <p className="cd-when">Time not announced</p>;
  return <>{section.meetings.map((m, i) => <p className="cd-when" key={i}>{dayNames(m.days).map(day => <span className="cd-day" key={day}>{day}</span>)}<span>{timeRange(m.start, m.end)}</span>{rooms && <small>{placeName(m.location) ?? "Room not announced"}</small>}</p>)}</>;
}

function OptionCard({ option, rooms, course, board, busy, onPlace, onRemove }: OptionProps & Readonly<{ option: ClassOption; rooms: boolean }>) {
  const [picks, setPicks] = useState(() => startingPicks(option, board, course.courseId));
  const [result, setResult] = useState<PlaceResult | null>(null);
  const chosen = chosenSections(option, picks), overlaps = clashes(chosen, board, course.courseId);
  const placed = board.filter(s => s.courseId === course.courseId).map(s => s.crn);
  const onCalendar = placed.length === chosen.length && chosen.every(s => placed.includes(s.crn));
  const people = ratedFirst(course, option.lecture.instructors), names = people.map(personName), rated = people.filter(name => isRated(course, name)), seats = seatState(option.lecture);
  const fits = board.some(s => s.courseId !== course.courseId) && !overlaps.length;
  return <article className={`cd-option${onCalendar ? " is-placed" : ""}`} aria-label={`Option ${option.number}`}>
    <div className="cd-option-main">
      <div><h4>{names.length > 2 ? `${names[0]} and ${names.length - 1} others` : listed(names) || "Instructor not announced"}</h4><Meetings section={option.lecture} rooms={rooms} /></div>
      <div className="cd-option-ratings">{rated.map(name => <Scores key={name} course={course} name={name} named={people.length > 1} />)}{people.length > 0 && !rated.length && <p className="cd-muted">No ratings yet</p>}</div>
      <div className="cd-option-side">
        {seats && <span className={`cd-badge is-${seats.tone}`}>{seats.label}{seats.remaining ? ` · ${seats.remaining} left` : ""}</span>}
        {!onCalendar && overlaps.length > 0 && <span className="cd-badge is-bad">Overlaps {listed(overlaps)}</span>}{!onCalendar && fits && <span className="cd-badge is-good">Fits your calendar</span>}
        {onCalendar ? <button type="button" className="button" disabled={busy} onClick={() => { setResult(null); onRemove(course.courseId); }}>Remove</button>
          : <button type="button" className="button primary" disabled={busy} onClick={() => { setResult(null); void onPlace(course.courseId, chosen.map(s => s.crn), chosen.map(s => `${kindName(s.componentType)} ${s.sectionCode}`).join(" + ")).then(setResult); }}>{placed.length ? "Switch to this" : "Add to Calendar"}</button>}
      </div>
    </div>
    {option.components.map(({ type, sections }) => <fieldset className="cd-picks" key={type}>
      <legend>{sections.length > 1 ? `Choose a ${kindName(type).toLowerCase()}` : `Includes this ${kindName(type).toLowerCase()}`}</legend>
      {sections.map(s => { const hits = clashes([s], board, course.courseId), others = s.instructors.filter(n => !option.lecture.instructors.includes(n)).map(personName); return <label key={s.crn} className={picks[type] === s.crn ? "is-picked" : ""}>
        <input type="radio" name={`${option.lecture.crn}-${type}`} checked={picks[type] === s.crn} onChange={() => { setPicks({ ...picks, [type]: s.crn }); setResult(null); }} />
        <span>{s.meetings.length ? s.meetings.map(m => `${dayNames(m.days).join("/")} ${timeRange(m.start, m.end)}`).join(", ") : "Time not announced"}
          {others.length > 0 && <small>{listed(others)}</small>}{rooms && s.meetings.length > 0 && <small>{[...new Set(s.meetings.map(m => placeName(m.location) ?? "Room not announced"))].join(", ")}</small>}
          {seatState(s)?.label === "Closed" && <small className="is-bad">Closed</small>}{hits.length > 0 && <small className="is-bad">Overlaps {listed(hits)}</small>}</span>
      </label>; })}
    </fieldset>)}
    <div role="status" className="cd-result">{onCalendar && <p className="is-ok"><strong>On your calendar.</strong> To register, enter CRN {listed(chosen.map(s => s.crn))} in Banner.</p>}
      {result && !result.ok && <div className="is-refused"><strong>Not added.</strong> {result.messages.join(" ")}</div>}</div>
  </article>;
}

function ClassOptions(props: OptionProps) {
  const { course, board } = props;
  const [all, setAll] = useState(false), [fitting, setFitting] = useState(false);
  const options = classOptions(course), notes = timeNotes(course);
  const fits = (o: ClassOption) => !clashes(chosenSections(o, startingPicks(o, board, course.courseId)), board, course.courseId).length;
  const matching = fitting ? options.filter(fits) : options, shown = all ? matching : matching.slice(0, FIRST_OPTIONS);
  const rooms = course.sections.some(s => s.meetings.some(m => placeName(m.location)));
  const rated = options.some(o => o.lecture.instructors.some(name => isRated(course, name)));
  if (!options.length) return <section><h3>Class options</h3><p>No classes are published for this term.</p></section>;
  return <section>
    <div className="cd-bar"><h3>{plural(options.length, "class option")}{!rooms && <small>Rooms not announced yet</small>}</h3>
      {options.length > 3 && board.some(s => s.courseId !== course.courseId) && <label className="cd-filter"><input type="checkbox" checked={fitting} onChange={e => setFitting(e.target.checked)} />Only show options that fit</label>}</div>
    {!matching.length && <p>Nothing fits beside your other courses.</p>}
    <div className="cd-options">{shown.map(o => <OptionCard key={o.lecture.crn} option={o} rooms={rooms} {...props} />)}</div>
    {shown.length < matching.length && <button type="button" className="button" onClick={() => setAll(true)}>Show all {matching.length} options</button>}
    {notes.length > 0 && <ul className="cd-list cd-muted">{notes.map(note => <li key={note}>{note}</li>)}</ul>}
    {rated && <p className="cd-muted">Rate My Professors scores cover all of a professor’s courses. Higher difficulty is harder, but doesn’t guarantee a hard class.</p>}
  </section>;
}

function Rule({ rule, top = false }: Readonly<{ rule: PrerequisiteRule; top?: boolean }>) {
  if (!rule.op) return <div className="cd-course"><strong>{courseLabel(rule.courseId ?? "")}</strong>{rule.title && <span>{rule.title}</span>}{rule.concurrent && <small>Can be taken in the same semester</small>}</div>;
  return <div className={`cd-rule${top ? " is-top" : ""}${rule.args.every(a => !a.op) && rule.op === "OR" ? " is-row" : ""}`}><p>{ruleHeading(rule)}</p><ul>{rule.args.map((arg, i) => <li key={i}>{i > 0 && <span className="cd-join">{rule.op === "AND" ? "and" : "or"}</span>}<Rule rule={arg} /></li>)}</ul></div>;
}

/** "None listed" only when somebody looked; a missing record is said to be missing. */
const noneListed = (status: string | null | undefined) => status === "NONE_LISTED" || status === "USER_CONFIRMED_NONE" ? "None listed" : "Not available. Check Banner.";

function Requirements({ course }: Readonly<{ course: CourseDetail }>) {
  const r = course.requirements, sentences = course.conditions.filter(c => c.code === "PREREQUISITE").map(c => c.message), corequisites = course.conditions.filter(c => c.code === "COREQUISITE").map(c => c.message);
  const wording = r?.prerequisiteSourceText, choices = wording ? bannerChoices(wording) : null, limits = restrictions(course);
  return <div className="cd-needs">
    <section><h3>Prerequisites</h3>
      {r?.prerequisiteRule ? <Rule rule={r.prerequisiteRule} top />
        : choices ? <div className="cd-rule is-top"><p>{choices.length > 1 ? "Have one of these" : "Have this"}</p><ul className="cd-list">{choices.map(choice => <li key={choice}>{choice}</li>)}</ul></div>
          : sentences.length || wording ? <p>{wording ?? sentences.join(" ")}</p> : <p>{noneListed(r?.prerequisiteStatus)}</p>}</section>
    <section><h3>Corequisites</h3>
      {corequisites.length ? <ul className="cd-list">{corequisites.map(text => <li key={text}>{text}</li>)}</ul> : <p>{noneListed(r?.corequisiteStatus)}</p>}</section>
    <section><h3>Who can register</h3>
      {limits.length ? <ul className="cd-list">{limits.map(text => <li key={text}>{text}</li>)}</ul> : <p>{noneListed(r?.restrictionStatus) === "None listed" ? "No restrictions listed" : noneListed(null)}</p>}
      <p className="cd-muted">Banner checks your record when you register.</p></section>
  </div>;
}

/** The analytics behind "See Details": the course prediction, then every instructor's figures and yearly graph. */
function Analytics({ course, term }: Readonly<{ course: CourseDetail; term: string }>) {
  const match = /^(\d{4})-([A-Z]+)$/.exec(term), names = ratedFirst(course, [...new Set(course.sections.flatMap(s => s.instructors))]);
  const yearsOf = (name: string) => course.ratingHistory.find(h => h.name === name)?.years ?? [];
  const known = names.filter(name => isRated(course, name) || yearsOf(name).length), missing = names.filter(name => !yearsOf(name).length).map(personName);
  return <>
    <h3>Course prediction</h3>
    <Prediction rating={course.predictedRating} />
    <h3>Professor ratings over time</h3>
    {known.some(name => yearsOf(name).length) && <p className="cd-muted">Average student ratings per year, from 1 to 5. The dashed step is this term’s prediction. Hollow points rest on few ratings.</p>}
    {known.map(name => {
      const { observed, predicted } = ratingsOf(course, name), years = yearsOf(name);
      const facts = <dl className="cd-facts">
        {observed && <div><dt>Rate My Professors</dt><dd>{[observed.wouldTakeAgainPercent !== null && `${Math.round(observed.wouldTakeAgainPercent)}% would take again`, plural(observed.ratingCount, "review"), observed.department,
          !observed.matchConfirmed && "matched by name", observed.fetchedAt && `read ${new Date(observed.fetchedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`].filter(Boolean).join(" · ")}</dd></div>}
        {predicted && <div><dt>Syllo prediction</dt><dd>{[predicted.predictedQuality !== null && `Quality ${predicted.predictedQuality.toFixed(2)}`, predicted.predictedDifficulty !== null && `difficulty ${predicted.predictedDifficulty.toFixed(2)}`,
          predicted.ratingCount !== null && `from ${plural(predicted.ratingCount, "earlier rating")} ${predicted.courseSpecific ? "for this course" : "across their courses"}`].filter(Boolean).join(" · ")}</dd></div>}
      </dl>;
      return years.length ? <RatingHistoryChart key={name} name={personName(name)} years={years} predicted={predicted ? { quality: predicted.predictedQuality, difficulty: predicted.predictedDifficulty } : null}
        predictedYear={match ? Number(match[1]) : new Date().getFullYear() + 1} predictedLabel={`${match ? `${kindName(match[2])} ${match[1]}` : "Next term"} (predicted)`}>{facts}</RatingHistoryChart>
        : <div className="rating-chart" key={name}><h4>{personName(name)}</h4>{facts}</div>;
    })}
    {missing.length > 0 ? <p className="cd-muted">No rating history: {listed(missing)}</p> : !names.length && <p className="cd-muted">Instructors aren’t announced yet, so there is no history to show.</p>}
  </>;
}

/** Everything inside the course dialog, on one page: what the course is, what it requires, its classes and ratings, and the analytics on demand. */
export function CourseDetailsModal({ courseId, termName, term, detail, loading, error, busy, board, onPlace, onRemove, onClose }: Readonly<Props>) {
  const [more, setMore] = useState(false);
  const analytics = useRef<HTMLDivElement>(null);
  // The button stays in view at the bottom, so bring the section to the reader once it has unfolded.
  useEffect(() => {
    if (!more) return;
    const timer = setTimeout(() => analytics.current?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }), 260);
    return () => clearTimeout(timer);
  }, [more]);
  return <div className="cd">
    <header className="cd-head"><div><p>{courseLabel(courseId)}{detail && ` · ${plural(detail.credits, "credit")}`}{termName && ` · ${termName}`}</p><h2 id="cd-title">{detail?.title ?? "Course details"}</h2></div>
      <button type="button" className="api-dialog-close" aria-label="Close course details" onClick={onClose}>×</button></header>
    {loading && <p role="status" className="cd-state">Loading course details…</p>}{error && <div className="cd-state">{error}</div>}
    {detail && <>
      <div className="cd-panel" role="region" aria-labelledby="cd-title" tabIndex={0}>
        <p className="cd-prose">{detail.description ?? <>No description in Syllo yet. <Link href={catalogSearch(detail.courseId)}>Read it in the Lehigh catalog</Link></>}</p>
        <Requirements course={detail} />
        <ClassOptions course={detail} board={board} busy={busy} onPlace={onPlace} onRemove={onRemove} />
        <div className={`cd-more${more ? " is-open" : ""}`} id="cd-more" ref={analytics} inert={!more}><div><Analytics course={detail} term={term} /></div></div>
      </div>
      <footer className="cd-foot"><button type="button" className="button" aria-expanded={more} aria-controls="cd-more" onClick={() => setMore(!more)}>{more ? "Show Less" : "See Details"}</button>{!more && <span>Rating graphs and professor history</span>}</footer>
    </>}
  </div>;
}
