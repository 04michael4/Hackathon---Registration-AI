import type { CourseCondition, CourseDetail, Enrollment, PrerequisiteRule, ScheduleSection } from "./api/types";
import { clock, courseLabel } from "./planSession";
import { meetingsOverlap, type DetailSection } from "./sectionPackages";

/** One way to take the course: a lecture (or standalone section) and, for each linked kind, the sections the catalog links to that lecture. */
export interface ClassOption { number: number; lecture: DetailSection; components: { type: string; sections: DetailSection[] }[] }

/** Built only from the published lecture links, never from section numbers, so every choice inside an option is compatible. */
export function classOptions(detail: CourseDetail): ClassOption[] {
  return detail.sections.filter(s => !s.lectureLink).map((lecture, index) => {
    const linked = detail.sections.filter(s => s.lectureLink === lecture.crn);
    return { number: index + 1, lecture, components: [...new Set(linked.map(s => s.componentType))].map(type => ({ type, sections: linked.filter(s => s.componentType === type) })) };
  });
}

/** The linked sections to start with: the ones on the calendar, else the first that is open and overlaps nothing, else the first. */
export function startingPicks(option: ClassOption, board: readonly ScheduleSection[], courseId: string): Record<string, string> {
  const others = board.filter(s => s.courseId !== courseId).flatMap(s => s.meetings);
  const taken = [...others, ...option.lecture.meetings], picks: Record<string, string> = {};
  for (const { type, sections } of option.components) {
    const pick = sections.find(s => board.some(b => b.crn === s.crn)) ?? sections.find(s => s.status !== "CLOSED" && !meetingsOverlap(s.meetings, taken)) ?? sections[0];
    picks[type] = pick.crn; taken.push(...pick.meetings);
  }
  return picks;
}

/** The sections an option adds with these picks: always the lecture and exactly one of each linked kind. */
export const chosenSections = (option: ClassOption, picks: Record<string, string>): DetailSection[] =>
  [option.lecture, ...option.components.map(c => c.sections.find(s => s.crn === picks[c.type]) ?? c.sections[0])];

/** The other courses on the calendar that meet at the same time. A hint for the card; the backend decides when the option is added. */
export const clashes = (sections: readonly DetailSection[], board: readonly ScheduleSection[], courseId: string): string[] =>
  [...new Set(board.filter(b => b.courseId !== courseId && sections.some(s => meetingsOverlap(s.meetings, b.meetings))).map(b => courseLabel(b.courseId)))];

const DAY: Record<string, string> = { MONDAY: "Mon", TUESDAY: "Tue", WEDNESDAY: "Wed", THURSDAY: "Thu", FRIDAY: "Fri", SATURDAY: "Sat", SUNDAY: "Sun" };
export const dayNames = (days: readonly string[]) => days.map(day => DAY[day] ?? day);
/** "9:20–10:35 AM", naming the half of the day once when both ends share it. */
export function timeRange(start: string, end: string): string {
  const from = clock(start), to = clock(end);
  return `${from.slice(-2) === to.slice(-2) ? from.slice(0, -3) : from}–${to}`;
}
/** Null while no room is published; the catalog stores that as "TBA" and similar. */
export const placeName = (location: string | null) => !location || /^(tba|tbd|to be (determined|announced))$/i.test(location.trim()) ? null : location.replaceAll(" | ", ", ");
/** "Last, First" as Banner lists it, in reading order. Anything else is left alone. */
export function personName(name: string): string {
  const parts = name.split(",").map(part => part.trim());
  return parts.length === 2 && parts[0] && parts[1] ? `${parts[1]} ${parts[0]}` : name;
}
export const kindName = (type: string) => type.charAt(0) + type.slice(1).toLowerCase().replaceAll("_", " ");
export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
export const listed = (items: string[], word = "and") => items.length < 3 ? items.join(` ${word} `) : `${items.slice(0, -1).join(", ")} ${word} ${items.at(-1)}`;

/** The heading over a group of the rule. */
export const ruleHeading = (rule: PrerequisiteRule) => rule.args.length < 2 ? "Complete" : rule.op === "AND" ? "Complete all of these" : rule.args.length === 2 ? "Complete either of these" : "Complete one of these";
const STANDINGS = ["first-year", "sophomore", "junior", "senior", "graduate"];
const standingNames = (text: string): string[] | null => {
  const items = text.split(",").map(item => item.trim());
  return items.every(item => STANDINGS.includes(item)) ? STANDINGS.filter(s => items.includes(s)).map(s => s === "first-year" || s === "graduate" ? `${s} students` : `${s}s`) : null;
};
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const courses = (text: string) => text.split("/").map(item => courseLabel(item.trim()));

/** Banner's own names for the codes it stores. A code that is not here leaves the stored sentence untouched. */
const COLLEGES: Record<string, string> = { AS: "Arts and Sciences", BU: "Business", EN: "Engineering and Applied Science", IC: "Intercollegiate Programs" };
const MAJORS: Record<string, string> = { CRSC: "Computer Science", CSE: "Computer Science and Engineering" };
function codeNames(text: string, names: Record<string, string>): string[] | null {
  const all = text.split(",").map(code => code.trim());
  // Banner prints "Computer Science (AS) (CRSC)": that AS is the college of the major, which the catalog stored as a major of its own.
  const codes = names === MAJORS && all.includes("CRSC") ? all.filter(code => code !== "AS") : all;
  return codes.every(code => names[code]) ? codes.map(code => names[code]) : null;
}

/**
 * A stored condition in plain words with the same meaning. A sentence whose shape is not recognised is shown exactly as stored, so nothing
 * is lost or guessed when the catalog's wording changes.
 */
export function plainCondition({ code, message }: CourseCondition): string {
  if (code === "CLASS_STANDING") {
    const match = /^(Open to these class standings only|Not open to these class standings): (.+)$/.exec(message), names = match && standingNames(match[2]);
    if (names) return match[1].startsWith("Open") ? `Only ${listed(names)} can register.` : `${capital(listed(names))} can’t register.`;
  }
  if (code === "LEVEL" && message === "Open to these levels only: graduate") return "Only graduate-level students can register.";
  if (code === "COLLEGE" || code === "MAJOR") {
    const match = /^(Open|Not open) to students (?:in these colleges|with these majors)(?: only)? \(Banner codes\): (.+)$/.exec(message);
    const names = match && codeNames(match[2], code === "COLLEGE" ? COLLEGES : MAJORS);
    if (names) { const who = `${code === "COLLEGE" ? "students in" : "students studying"} ${listed(names, "or")}`; return match[1] === "Open" ? `Only ${who} can register.` : `${capital(who)} can’t register.`; }
  }
  if (code === "DEPARTMENT_APPROVAL" && message === "Department permission is required.") return "You need the department’s permission.";
  if (code === "CREDIT_EXCLUSION") {
    const match = /^(No credit for both this course and|Cannot be taken with existing credit for) (.+?)\.?$/.exec(message);
    if (match) return match[1].startsWith("No") ? `You can’t earn credit for both this course and ${listed(courses(match[2]), "or")}.` : `You can’t take this if you already have credit for ${listed(courses(match[2]), "or")}.`;
  }
  if (code === "COMMON_EXAMS") {
    const exam = /^Has common evening exams \((\d\d:\d\d)-(\d\d:\d\d)\) on ([^.]+)\./.exec(message);
    if (exam) return `Evening exams on ${listed(exam[3].split(",").map(d => d.trim()))}, ${timeRange(exam[1], exam[2])}. Conflicts with these aren’t checked.`;
  }
  if (code === "ARRANGED_MEETING") return "Also has a required meeting at a time to be arranged, which won’t show on your calendar.";
  if (code === "ENROLLMENT_RESTRICTION") return "Has enrollment restrictions Syllo can’t read. Check them in Banner.";
  if (code === "SECTION_TYPE") { const type = /^Banner lists this section as "([^"]+)"/.exec(message); if (type) return `Listed as ${type[1]}. Ask the department whether you can register.`; }
  return message;
}

/** Who can take the course. Everything else about a condition belongs to the class times, or is not shown to students. */
const TIME_CODES = ["COMMON_EXAMS", "ARRANGED_MEETING"], OTHER_PLACES = ["PREREQUISITE", "COREQUISITE", "LINKED_COMPONENTS", "CROSS_LISTING", ...TIME_CODES];
export const restrictions = (detail: CourseDetail): string[] => detail.conditions.filter(c => !OTHER_PLACES.includes(c.code)).map(plainCondition);
/** What the student should know about the class times before choosing, including that a lab is unconfirmed or might be missing here. */
export function timeNotes(detail: CourseDetail): string[] {
  const notes = detail.conditions.filter(c => TIME_CODES.includes(c.code)).map(plainCondition);
  if (!detail.conditions.some(c => c.code === "LINKED_COMPONENTS")) return notes;
  const kinds = [...new Set(detail.sections.filter(s => s.lectureLink).map(s => kindName(s.componentType).toLowerCase()))];
  return [...notes, kinds.length ? `Confirm the ${listed(kinds)} requirement in Banner.` : "Check in Banner whether a lab or recitation is also required."];
}

/**
 * Banner's text-only prerequisite as the choices it lists, or null unless it is one plain "Or" list and every item is understood.
 * A letter is a minimum grade. "TR" has no published meaning, so it is left out rather than explained.
 */
export function bannerChoices(text: string): string[] | null {
  if (/[()]|\bAnd\b/.test(text)) return null;
  const items = text.split(" Or ").map(item => {
    const course = /^(.+) (\d{3}) Undergraduate (TR|[A-F][+-]?)$/.exec(item), score = /^([A-Za-z ]+?) (\d{1,3})$/.exec(item);
    return course ? `${course[1].replace("&", " & ")} ${course[2]}${course[3] === "TR" ? "" : ` with ${course[3]} or better`}` : score && !/Undergraduate|Graduate/.test(item) ? `${score[1]}${/score$/i.test(score[1]) ? "" : " score"} of ${score[2]}` : null;
  });
  return items.every(item => item !== null) ? items : null;
}

export interface SeatState { label: "Seats Available" | "Filling Up" | "Full" | "Waitlist Available" | "Open" | "Closed"; tone: "good" | "warn" | "bad"; remaining: number | null; waitlistRemaining: number | null }
/** Null when nothing is known: a missing count is never read as zero, and an OPEN/CLOSED flag alone never becomes a number. */
export function seatState(section: { status: string; enrollment?: Enrollment | null }): SeatState | null {
  const e = section.enrollment;
  if (e && e.maximum !== null && e.enrolled !== null) {
    const remaining = Math.max(0, e.maximum - e.enrolled);
    const waitlistRemaining = e.waitlistCapacity !== null && e.waitlisted !== null ? Math.max(0, e.waitlistCapacity - e.waitlisted) : null;
    if (remaining > 0) return remaining <= e.maximum * 0.2 ? { label: "Filling Up", tone: "warn", remaining, waitlistRemaining } : { label: "Seats Available", tone: "good", remaining, waitlistRemaining };
    return waitlistRemaining ? { label: "Waitlist Available", tone: "warn", remaining, waitlistRemaining } : { label: "Full", tone: "bad", remaining, waitlistRemaining };
  }
  if (section.status === "OPEN") return { label: "Open", tone: "good", remaining: null, waitlistRemaining: null };
  if (section.status === "CLOSED") return { label: "Closed", tone: "bad", remaining: null, waitlistRemaining: null };
  return null;
}

/** The backend's sentence with course codes as students write them and without the CRNs, which stay under Registration details. */
const plainIssue = (message: string) => message.replace(/\b\d{5} \(([A-Z]+-\d+(?:-\d+)?)\)/g, "$1").replace(/\b([A-Z]{2,5})-(\d{3})\b/g, "$1 $2");

/** Why the backend's check means this option must not be added, in its own words; empty when it can. Gaps elsewhere in the plan do not count. */
export function refusalReasons(issues: readonly { type: string; severity: string; crns: string[]; message: string }[], crns: string[], alreadyPlaced: boolean): string[] {
  return issues.filter(i => i.crns.some(crn => crns.includes(crn)) || (i.type === "OVER_MAX_CREDITS" && !alreadyPlaced)).map(i => plainIssue(i.message));
}
