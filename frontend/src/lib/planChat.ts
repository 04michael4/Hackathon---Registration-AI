import { buildGenerateRequest, checkSchedule, defaultForm, formFromPreferences, generateSchedules, type PreferenceForm } from "./api/scheduleClient";
import { toTenPoint } from "./difficulty";
import type { ChatMessage, CourseDetail, ExtractResponse, ScheduleSection, TimeBlock } from "./api/types";
import { minutesBreaking, formWith, rulesOf, shortClock, type Rule } from "./scheduleRules";
import { clock, courseLabel, creditsMentioned, extractionIsEmpty, shortDays, summarizeExtraction } from "./planSession";

/** One way to take the requested courses. Every section and time comes from the scheduling engine. */
/** `title` replaces "Option 1"; `breaks` are the requested rules this schedule does not keep. */
export interface PlanOption { credits: number; sections: ScheduleSection[]; title?: string; breaks?: Rule[] }
export interface PlanReply { text: string; options: PlanOption[] }
export interface ThreadMessage extends ChatMessage { options?: PlanOption[] }

const MAX_OPTIONS = 3;
/** More are requested than shown, because options that differ only in section number look the same to the student. */
const SEARCHED = 10;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const courseIdsOf = (sections: ScheduleSection[]) => [...new Set(sections.map(s => s.courseId))];
/** A lecture and its lab carry the course's credits once (the other section has 0), so count each course once. */
const creditsOf = (sections: ScheduleSection[]) => courseIdsOf(sections).reduce((sum, id) => sum + Math.max(...sections.filter(s => s.courseId === id).map(s => s.credits)), 0);

export const meetingText = (section: ScheduleSection) => section.meetings.length
  ? section.meetings.map(m => `${shortDays(m.days)} ${clock(m.start)}–${clock(m.end)}`).join(", ") : "Time not set";
/** What an option card shows: "CSE109 Systems Software" and "Mon/Wed 9:20am~10:35am", labs included, no section numbers or CRNs. */
export const cardCourses = (option: PlanOption) => courseIdsOf(option.sections).map(id => {
  const own = option.sections.filter(s => s.courseId === id);
  const times = own.flatMap(s => s.meetings.length ? s.meetings.map(m => `${shortDays(m.days)} ${shortClock(m.start)}~${shortClock(m.end)}`) : ["Time not set"]);
  return { id, name: `${id.replace("-", "")} ${own[0].title}`, times: [...new Set(times)] };
});
export interface Teacher { name: string; quality: string | null; difficulty: string | null; basis: string }
/**
 * Who teaches the sections of this option, with their predicted ratings. Only these sections count: another section's professor or
 * the course average would be misleading, so an unlisted professor gives an empty list.
 */
export function teachersOf(detail: CourseDetail, option: PlanOption): Teacher[] {
  const crns = new Set(option.sections.map(s => s.crn)), found = new Map<string, Teacher>();
  for (const section of detail.sections.filter(s => crns.has(s.crn))) {
    for (const name of section.instructors) {
      const rating = (section.instructorRatings ?? []).find(r => r.name === name);
      if (found.has(name) && !rating) continue;
      const count = rating?.ratingCount ?? null;
      found.set(name, { name: name.split(", ").reverse().join(" "),
        quality: rating?.predictedQuality?.toFixed(1) ?? null, difficulty: typeof rating?.predictedDifficulty === "number" ? toTenPoint(rating.predictedDifficulty).toFixed(1) : null,
        basis: count === null ? "Predicted" : `Predicted from ${count < 10 ? "only " : ""}${count} past rating${count === 1 ? "" : "s"}` });
    }
  }
  return [...found.values()];
}
const optionText = (option: PlanOption, index: number) => `${option.title ?? `Option ${index + 1}`}: ${option.sections.map(s => `${courseLabel(s.courseId)} section ${s.sectionCode} ${meetingText(s)}`).join("; ")}`;
/** What the AI is sent: earlier options as text, so a follow-up such as "is option 2 earlier?" can be understood. */
export const asChatMessages = (thread: ThreadMessage[]): ChatMessage[] =>
  thread.map(m => ({ role: m.role, text: [m.text, ...(m.options ?? []).map(optionText)].join("\n") }));

/**
 * Applies the rules from a chat request to the planning preferences. Something the request does not mention keeps the student's
 * own setting, but a rule that only came from the previous chat request (`last`) is dropped, so "afternoons are fine after all" works.
 */
export function applyChatRules(form: PreferenceForm, said: PreferenceForm, last: PreferenceForm | null): PreferenceForm {
  const next: Record<string, unknown> = { ...form };
  for (const key of Object.keys(defaultForm) as (keyof PreferenceForm)[]) {
    if (key === "blockedTimes" || key === "maxResults" || key === "includeClosedSections") continue;
    if (!same(said[key], defaultForm[key])) next[key] = said[key];
    else if (last && !same(last[key], defaultForm[key]) && same(form[key], last[key])) next[key] = defaultForm[key];
  }
  const own = form.blockedTimes.filter(b => !last?.blockedTimes.some(old => same(old, b)));
  next.blockedTimes = [...own, ...said.blockedTimes.filter(b => !own.some(mine => same(mine, b)))];
  return next as unknown as PreferenceForm;
}
export const chatRules = (data: ExtractResponse) => formFromPreferences(data.preferences, defaultForm);

const code = (courseId: string) => courseId.replace("-", "");
const list = (items: string[]) => items.join(" and ").replace(/ and (?=.* and )/g, ", ");
const names = (ids: string[]) => list(ids.map(code));
const looks = (o: PlanOption) => JSON.stringify(cardCourses(o).map(c => [c.id, [...c.times].sort()]).sort());

/**
 * Answers a request to take courses, in a sentence or two plus option cards. The AI only supplied the course names and rules
 * (`data`); the scheduling engine finds the combinations. Sections already on the calendar (`placed`) are kept: their times are
 * blocked, unless the request names that course. When the request can't be met, the reply names the course and rule in the way,
 * offers what does fit, and then the closest schedule with everything.
 */
export async function findOptions(input: { term: string; data: ExtractResponse; form: PreferenceForm; placed: ScheduleSection[] }, signal?: AbortSignal): Promise<PlanReply> {
  const { term, data, form } = input, hard = data.preferences.hardConstraints;
  const said = summarizeExtraction(data.preferences, data.unresolved, data.warnings);
  // The only extra the student must see: a course that was not found. ("No required courses" is handled below.)
  const attention = said.attention.filter(a => !/^No required/.test(a)).map(a => `\n\n${a}`).join("");
  if (extractionIsEmpty(said, data.suggestions)) return { text: `I couldn’t find a course or a time in that. Try “I want MATH 021 and no classes before 10 AM”.${attention}`, options: [] };

  // Courses that only match an interest are scheduled when the student asked for a number of credits; otherwise they are listed.
  const fill = creditsMentioned(data.warnings);
  const found = data.suggestions.filter(c => !hard.requiredCourseIds.includes(c.courseId));
  const required = [...hard.requiredCourseIds];
  const named = data.preferences.softPreferences?.optionalCourseIds?.value ?? [];
  const optional = [...new Set([...named, ...(fill ? found.map(c => c.courseId) : [])])].filter(id => !required.includes(id)).slice(0, 10);
  if (!required.length && optional.length) required.push(optional.shift()!);
  const matches = fill || !found.length ? "" : `\n${found.map(c => `• ${code(c.courseId)} ${c.title}`).join("\n")}`;
  if (!required.length) return { text: `${matches ? `Which of these do you want?${matches}` : "Got it, I’ll plan around that. Which courses do you want to take?"}${attention}`, options: [] };

  const wanted = new Set([...required, ...optional]);
  const kept = input.placed.filter(s => !wanted.has(s.courseId)), keptCredits = creditsOf(kept);
  const occupied: TimeBlock[] = kept.flatMap(s => s.meetings.map(m => ({ days: m.days, start: m.start, end: m.end })));
  // Filling a number of credits needs room, so there wishes stay wishes.
  const rules = rulesOf(form, !fill), shown = rulesOf(form, true);
  const toOption = (s: { totalCredits: number; sections: ScheduleSection[] }): PlanOption => ({ credits: s.totalCredits, sections: s.sections, breaks: shown.filter(r => minutesBreaking(r, s.sections) > 0) });
  // Two courses alone are below the usual 12-credit minimum, so the minimum is only reported, never a reason to find nothing.
  let noCredit = "";
  /** Only the times of placed courses are blocked, so ask whether an option may be taken next to them: ECO 325 and MKT 325 may not. */
  const besidePlaced = async (options: PlanOption[]) => {
    const key = (o: PlanOption) => courseIdsOf(o.sections).sort().join(" "), refused = new Map<string, string | undefined>();
    await Promise.all(options.filter((o, i) => options.findIndex(other => key(other) === key(o)) === i).map(async o => {
      const sections = [...kept, ...o.sections], courseIds = courseIdsOf(sections);
      const checked = await checkSchedule({ term, preferences: buildGenerateRequest(term, courseIds, [], form).preferences, courseIds, crns: sections.map(s => s.crn), includeClosedSections: true }, signal);
      refused.set(key(o), checked.issues.find(i => i.type === "CREDIT_EXCLUSION")?.message);
    }));
    noCredit ||= [...refused.values()].find(Boolean) ?? "";
    return options.filter(o => !refused.get(key(o)));
  };
  const search = async (courses: string[], keep: Rule[] = rules, around = true) => {
    const found = await generateSchedules(buildGenerateRequest(term, courses, optional.filter(id => !courses.includes(id)), {
    ...formWith(form, keep, rules.filter(r => !keep.includes(r))), minCredits: "1", maxCredits: String(Math.max(1, Number(form.maxCredits) - (around ? keptCredits : 0))), maxResults: String(SEARCHED),
    gapsWeight: form.gapsWeight === "0" ? "1" : form.gapsWeight, blockedTimes: [...formWith(form, keep).blockedTimes, ...(around ? occupied : [])],
  }), signal);
    noCredit ||= found.diagnostics.find(d => d.includes("no credit for both")) ?? "";
    const options = found.schedules.map(toOption);
    return around && kept.length && options.length ? besidePlaced(options) : options;
  };

  const all = await search(required);
  if (all.length) {
    const options = all.filter((o, i) => all.findIndex(other => looks(other) === looks(o)) === i).slice(0, MAX_OPTIONS);
    const total = options[0].credits + keptCredits, missing = named.filter(id => !options[0].sections.some(s => s.courseId === id));
    return { options, text: `${options.length === 1 ? "This fits" : `Here are the ${options.length} best options`} for ${names(courseIdsOf(options[0].sections))}.${
      missing.length ? ` ${names(missing)} doesn’t fit with ${options.length === 1 ? "it" : "option 1"}.` : ""}${
      fill && total < Number(form.minCredits) ? ` That makes ${total} credits, below the ${form.minCredits} you asked for.` : ""}${matches ? `\n\nAlso matching your interest:${matches}` : ""}${attention}` };
  }

  if (kept.length && (await search(required, rules, false)).length) {
    if (noCredit) return { options: [], text: `${names(required)} can’t be added to your calendar. ${noCredit}${attention}` };
    return { options: [], text: `${names(required)} ${required.length === 1 ? "doesn’t" : "don’t"} fit with ${names(courseIdsOf(kept))} on your calendar. Remove one of those and ask again.${attention}` };
  }
  if (noCredit) return { options: [], text: `${noCredit}${attention}` };
  // Which courses are in the way, and which single rule (if one is enough) they need dropped.
  const alone = required.length === 1 ? [undefined] : await Promise.all(required.map(async id => (await search([id]))[0]));
  const fits = required.filter((_, i) => alone[i]), blocked = required.filter((_, i) => !alone[i]);
  const broken = (o: PlanOption) => rules.reduce((sum, r) => sum + minutesBreaking(r, o.sections), 0);
  const closest = async (courses: string[]) => {
    const drops = await Promise.all(rules.map(r => search(courses, rules.filter(other => other !== r))));
    const found = drops.some(d => d.length) ? drops.flat() : rules.length ? await search(courses, []) : [];
    // "Not possible without Friday classes" is only true when no other single rule would do instead.
    const culprit = drops.filter(d => d.length).length === 1 ? rules[drops.findIndex(d => d.length)] : undefined;
    return { option: found.sort((a, b) => broken(a) - broken(b))[0], because: culprit ? ` without ${culprit.label}` : found.length ? " with those times" : "" };
  };
  let nearest = await closest(required), title = blocked.length && fits.length ? `If you still want ${names(blocked)}` : "Closest option";
  // The blocked course may also overlap the others; then it is offered on its own.
  if (!nearest.option && blocked.length && fits.length) { nearest = await closest(blocked); title = `If you want ${names(blocked)} instead`; }
  const partial = blocked.length && fits.length ? (await search(fits))[0] : undefined;

  const tooMany = keptCredits + alone.reduce((sum, o) => sum + (o?.credits ?? 0), 0) > Number(form.maxCredits);
  const problem = blocked.length ? `${names(blocked)} ${blocked.length === 1 ? "isn’t" : "aren’t"} possible${nearest.because}`
    : `${names(required)} can’t be taken together${nearest.because || (tooMany ? `: they go over your maximum of ${form.maxCredits} credits` : " because their times overlap")}`;
  const options = [...(partial ? [{ ...partial, title: "Fits your request" }] : []), ...(nearest.option ? [{ ...nearest.option, title }] : [])];
  return { options, text: `${problem}${partial ? `, but ${names(fits)} ${fits.length === 1 ? "is" : "are"}` : ""}.${nearest.option || !blocked.length ? "" : " I couldn’t find any other times that work."}${attention}` };
}
