import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CourseCondition, CourseDetail, Enrollment, PrerequisiteRule, ScheduleSection } from "../lib/api/types";
import { bannerChoices, chosenSections, clashes, classOptions, personName, plainCondition, refusalReasons, restrictions, ruleHeading, seatState, startingPicks, timeNotes, timeRange } from "../lib/courseFacts";
import type { DetailSection } from "../lib/sectionPackages";
import { CourseDetailsModal } from "./CourseDetailsModal";

// Synthetic people and sections only.
const section = (crn: string, componentType: string, lectureLink: string | null, days: string[], start: string, end: string, more: Partial<DetailSection> = {}): DetailSection =>
  ({ crn, sectionCode: crn.slice(-3), componentType, lectureLink, credits: lectureLink ? 0 : 3, status: "UNKNOWN", instructors: ["Fixture, Alpha"], instructorRatings: [], meetings: [{ days, start, end, location: "TBA" }], ...more });
const course = (sections: DetailSection[], more: Partial<CourseDetail> = {}): CourseDetail =>
  ({ courseId: "CSE-099", subject: "CSE", number: "099", title: "Synthetic Course", credits: 3, description: null, predictedRating: null, conditions: [], sections, ratingHistory: [], observedRatings: [], requirements: null, ...more });
const placed = (courseId: string, s: DetailSection): ScheduleSection => ({ crn: s.crn, courseId, sectionCode: s.sectionCode, title: "", credits: 3, meetings: s.meetings as ScheduleSection["meetings"] });
const one = (courseId: string, concurrent = false): PrerequisiteRule => ({ op: null, args: [], courseId, title: null, concurrent });
const group = (op: "AND" | "OR", ...args: PrerequisiteRule[]): PrerequisiteRule => ({ op, args, courseId: null, title: null, concurrent: false });
const condition = (code: string, message: string): CourseCondition => ({ code, message, evidenceLevel: "BANNER", outcome: "UNVERIFIED" });
const html = (detail: CourseDetail, board: ScheduleSection[] = []) => renderToStaticMarkup(createElement(CourseDetailsModal, { courseId: detail.courseId, termName: "Spring 2027", term: "2027-SPRING", detail, loading: false, error: null, busy: false, board, onPlace: async () => ({ ok: true, messages: [] }), onRemove: () => undefined, onClose: () => undefined }));

const lectureA = section("90010", "LECTURE", null, ["MONDAY", "WEDNESDAY"], "09:00", "10:15"), lectureB = section("90020", "LECTURE", null, ["TUESDAY"], "09:00", "10:15");
const labA1 = section("90011", "LAB", "90010", ["FRIDAY"], "09:00", "10:15"), labA2 = section("90012", "LAB", "90010", ["FRIDAY"], "13:00", "14:15"), labB = section("90021", "LAB", "90020", ["FRIDAY"], "09:00", "10:15");
const recitation = section("90013", "RECITATION", "90010", ["FRIDAY"], "13:00", "13:50"), recitationLate = section("90014", "RECITATION", "90010", ["FRIDAY"], "15:00", "15:50");

describe("class options", () => {
  it("makes one option per lecture, whatever its number of meeting days, with only its own linked sections", () => {
    const options = classOptions(course([lectureA, labA1, labA2, lectureB, labB]));
    expect(options.map(o => [o.number, o.lecture.crn, o.components.map(c => c.sections.map(s => s.crn))])).toEqual([[1, "90010", [["90011", "90012"]]], [2, "90020", [["90021"]]]]);
  });
  it("always adds the lecture with one of every required kind, avoiding overlaps when it can", () => {
    const [option] = classOptions(course([lectureA, labA1, labA2, recitation, recitationLate]));
    const other = placed("MATH-099", section("80001", "LECTURE", null, ["FRIDAY"], "09:30", "10:00"));
    const picks = startingPicks(option, [other], "CSE-099");
    expect(picks).toEqual({ LAB: "90012", RECITATION: "90014" });
    expect(chosenSections(option, picks).map(s => s.crn)).toEqual(["90010", "90012", "90014"]);
    expect(chosenSections(option, {}).map(s => s.componentType)).toEqual(["LECTURE", "LAB", "RECITATION"]);
    expect(clashes([labA1], [other], "CSE-099")).toEqual(["MATH 099"]);
  });
  it("starts from the sections already on the calendar and ignores closed ones otherwise", () => {
    const [option] = classOptions(course([lectureA, { ...labA1, status: "CLOSED" }, labA2]));
    expect(startingPicks(option, [], "CSE-099")).toEqual({ LAB: "90012" });
    expect(startingPicks(option, [placed("CSE-099", labA1)], "CSE-099")).toEqual({ LAB: "90011" });
  });
  it("refuses on problems of these sections and on too many credits, not on gaps elsewhere in the plan", () => {
    const issue = (type: string, crns: string[]) => ({ type, severity: "X", crns, message: type });
    expect(refusalReasons([issue("TIME_CONFLICT", ["90010", "1"]), issue("MISSING_LINKED_SECTION", ["90010"]), issue("UNDER_MIN_CREDITS", []), issue("TIME_CONFLICT", ["1", "2"])], ["90010"], false)).toEqual(["TIME_CONFLICT", "MISSING_LINKED_SECTION"]);
    expect(refusalReasons([{ type: "TIME_CONFLICT", severity: "CONFLICT", crns: ["90010"], message: "90010 (CSE-099) and 80001 (CSE-398-042) meet at the same time." }], ["90010"], false)).toEqual(["CSE 099 and CSE 398-042 meet at the same time."]);
    expect(refusalReasons([issue("OVER_MAX_CREDITS", [])], ["90010"], false)).toEqual(["OVER_MAX_CREDITS"]);
    expect(refusalReasons([issue("OVER_MAX_CREDITS", [])], ["90010"], true)).toEqual([]);
  });
});

describe("plain wording", () => {
  it("keeps AND and OR apart", () => {
    const rule = group("AND", group("OR", one("MATH-022"), one("MATH-052"), one("MATH-032")), one("CSE-017", true));
    expect([ruleHeading(rule), ruleHeading(rule.args[0]), ruleHeading(group("OR", one("CSE-004"), one("CSE-007")))]).toEqual(["Complete all of these", "Complete one of these", "Complete either of these"]);
  });
  it("rewrites stored conditions without changing who is allowed, and leaves unknown wording alone", () => {
    const say = (code: string, message: string) => plainCondition(condition(code, message));
    expect(say("CLASS_STANDING", "Not open to these class standings: first-year")).toBe("First-year students can’t register.");
    expect(say("CLASS_STANDING", "Open to these class standings only: graduate, junior, senior")).toBe("Only juniors, seniors and graduate students can register.");
    expect(say("CLASS_STANDING", "Open to these class standings only: graduate, visiting")).toBe("Open to these class standings only: graduate, visiting");
    expect(say("COLLEGE", "Open to students in these colleges only (Banner codes): EN")).toBe("Only students in Engineering and Applied Science can register.");
    expect(say("COLLEGE", "Not open to students in these colleges (Banner codes): BU, IC")).toBe("Students in Business or Intercollegiate Programs can’t register.");
    expect(say("COLLEGE", "Open to students in these colleges only (Banner codes): EN, ZZ")).toBe("Open to students in these colleges only (Banner codes): EN, ZZ");
    expect(say("MAJOR", "Open to students with these majors only (Banner codes): AS, CRSC, CSE")).toBe("Only students studying Computer Science or Computer Science and Engineering can register.");
    expect(say("CREDIT_EXCLUSION", "No credit for both this course and CSE 498 / DSCI 421 / ECE 303.")).toBe("You can’t earn credit for both this course and CSE 498, DSCI 421 or ECE 303.");
    expect(say("CREDIT_EXCLUSION", "Cannot be taken with existing credit for CSE 003.")).toBe("You can’t take this if you already have credit for CSE 003.");
    expect(say("COMMON_EXAMS", "Has common evening exams (16:25-17:40) on Feb 22, Apr 5. Make sure…")).toContain("Feb 22 and Apr 5, 4:25–5:40 PM");
    expect(say("SOMETHING_NEW", "Stored sentence.")).toBe("Stored sentence.");
  });
  it("sorts conditions by the question they answer and leaves cross-listings out", () => {
    const detail = course([lectureA, labA1], { conditions: [condition("PREREQUISITE", "Prerequisite: CSE 007"), condition("LEVEL", "Open to these levels only: graduate"), condition("LINKED_COMPONENTS", "x"), condition("CROSS_LISTING", "y"), condition("NOT_CHECKED", "Not checked yet.")] });
    expect(restrictions(detail)).toEqual(["Only graduate-level students can register.", "Not checked yet."]);
    expect(timeNotes(detail)).toEqual(["Confirm the lab requirement in Banner."]);
    expect(timeNotes({ ...detail, sections: [lectureA] })).toEqual(["Check in Banner whether a lab or recitation is also required."]);
  });
  it("reads Banner's plain lists with their minimum grades, and nothing it does not fully understand", () => {
    expect(bannerChoices("ALEKS Math Placement 76 Or AP Calculus AB 4 Or AP Calc AB Subscore 4 Or Mathematics 000 Undergraduate TR Or Mathematics 001 Undergraduate C-")).toEqual(["ALEKS Math Placement score of 76", "AP Calculus AB score of 4", "AP Calc AB Subscore of 4", "Mathematics 000", "Mathematics 001 with C- or better"]);
    expect(bannerChoices("Industrial&Systems Engineering 111 Undergraduate TR")).toEqual(["Industrial & Systems Engineering 111"]);
    for (const text of ["Marketing 111 Undergraduate TR And Economics 146 Undergraduate TR", "( Math 021 Undergraduate TR Or Math 031 Undergraduate TR )", "Math 021 Undergraduate TR Or Permission"]) expect(bannerChoices(text)).toBeNull();
  });
  it("formats names and times", () => {
    expect([personName("Fixture, Alpha"), personName("Staff"), timeRange("09:20", "10:35"), timeRange("10:45", "12:00")]).toEqual(["Alpha Fixture", "Staff", "9:20–10:35 AM", "10:45 AM–12:00 PM"]);
  });
});

describe("seats", () => {
  const seats = (maximum: number | null, enrolled: number | null, waitlistCapacity: number | null = null, waitlisted: number | null = null): { status: string; enrollment: Enrollment } => ({ status: "UNKNOWN", enrollment: { maximum, enrolled, waitlistCapacity, waitlisted, asOf: null } });
  it("names each state and never reads a missing count as zero", () => {
    expect(seatState(seats(50, 10))).toMatchObject({ label: "Seats Available", remaining: 40, waitlistRemaining: null });
    expect(seatState(seats(50, 45))).toMatchObject({ label: "Filling Up", remaining: 5 });
    expect(seatState(seats(50, 50, 10, 3))).toMatchObject({ label: "Waitlist Available", waitlistRemaining: 7 });
    expect(seatState(seats(50, 52, 10, 10))).toMatchObject({ label: "Full", remaining: 0 });
    expect(seatState(seats(50, 50))).toMatchObject({ label: "Full", waitlistRemaining: null });
    expect(seatState(seats(null, 50))).toBeNull();
    expect(seatState({ status: "UNKNOWN" })).toBeNull();
    expect(seatState({ status: "CLOSED" })).toMatchObject({ label: "Closed", remaining: null });
  });
});

describe("course details dialog", () => {
  const predicted = { name: "Fixture, Alpha", predictedQuality: 3.66, predictedDifficulty: 2.95, confidence: "LOW" as const, ratingCount: 12, courseSpecific: true };
  const observed = { name: "Fixture, Alpha", rating: 4.4, difficulty: 3.1, wouldTakeAgainPercent: 80, ratingCount: 20, lowSample: false, profileUrl: "https://www.ratemyprofessors.com/professor/1", department: null, matchConfirmed: true, fetchedAt: null };
  const history = [{ name: "Fixture, Alpha", years: [{ year: 2025, quality: 4, difficulty: 3, ratings: 8, lowSample: false }] }];
  const mainView = (out: string) => out.slice(0, out.indexOf('id="cd-more"'));
  it("shows the description, requirements, class times and both kinds of rating on one page, without tabs", () => {
    const out = html(course([{ ...lectureA, instructorRatings: [predicted] }, labA1], { observedRatings: [observed], description: "What it is about.", ratingHistory: history })), main = mainView(out);
    expect(out).not.toContain('role="tab"');
    for (const text of ["What it is about.", "Prerequisites", "Corequisites", "Alpha Fixture</h4>", "9:00–10:15 AM", "Add to Calendar"]) expect(main).toContain(text);
    const real = main.slice(main.indexOf('is-real"'), main.indexOf('is-predicted"')), guess = main.slice(main.indexOf('is-predicted"'));
    expect(real).toContain("Rate My Professors"); expect(real).toMatch(/Rating<\/dt><dd><strong>4\.4<\/strong><small>\/5/); expect(real).toContain("<strong>3.1</strong>"); expect(real).toContain("20 reviews");
    expect(guess).toContain("Syllo prediction"); expect(guess).toContain("<strong>3.7</strong>"); expect(guess).toContain("Low confidence"); expect(guess).toContain("doesn’t guarantee");
  });
  it("keeps the graphs closed and out of reach until See Details is pressed", () => {
    const out = html(course([{ ...lectureA, instructorRatings: [predicted] }], { observedRatings: [observed], ratingHistory: history }));
    expect(mainView(out)).not.toContain("rating-chart"); expect(out).toMatch(/<div class="cd-more" id="cd-more" inert="">/); expect(out).toMatch(/aria-expanded="false" aria-controls="cd-more">See Details</);
    const more = out.slice(out.indexOf('id="cd-more"')); expect(more).toContain("rating-chart-plot"); expect(more).toContain("80% would take again"); expect(more).toContain("from 12 earlier ratings for this course");
  });
  it("leaves a missing side of the ratings missing", () => {
    const onlyReal = mainView(html(course([lectureA], { observedRatings: [observed] }))), onlyGuess = mainView(html(course([{ ...lectureA, instructorRatings: [predicted] }])));
    expect(onlyReal).toContain("Not available"); expect(onlyReal).not.toContain("3.7"); expect(onlyGuess).toContain("No reviews found"); expect(onlyGuess).not.toContain("4.4");
  });
  it("tells no requirements apart from missing information", () => {
    const requirements = (status: string | null) => ({ prerequisiteStatus: status, prerequisiteRule: null, prerequisiteSourceText: null, corequisiteStatus: status, restrictionStatus: status, crossListings: [] });
    const none = html(course([lectureA], { requirements: requirements("NONE_LISTED") })), missing = html(course([lectureA]));
    expect(none.match(/None listed/g)).toHaveLength(2); expect(none).not.toContain("Not available. Check Banner."); expect(missing.match(/Not available\. Check Banner\./g)).toHaveLength(3);
  });
  it("names every rated instructor of a shared class", () => {
    const out = mainView(html(course([{ ...lectureA, instructors: ["Fixture, Beta", "Fixture, Alpha"] }], { observedRatings: [observed] })));
    expect(out).toContain("Alpha Fixture and Beta Fixture</h4>"); expect(out.match(/cd-scores-name/g)).toHaveLength(1);
  });
  it("gives one short note when an instructor has no ratings, and no technical words", () => {
    const out = mainView(html(course([lectureA], { conditions: [condition("LINKED_COMPONENTS", "x")] })));
    expect(out.match(/No ratings yet/g)).toHaveLength(1); expect(out).not.toMatch(/UNKNOWN|UNVERIFIED|BANNER|Confidence unavailable|No prediction available|90010/);
  });
  it("escapes catalog text", () => {
    const out = html(course([{ ...lectureA, instructors: ["<script>x</script>"] }], { description: "<img src=x onerror=1>" }));
    expect(out).not.toContain("<script>"); expect(out).not.toContain("<img");
  });
});
