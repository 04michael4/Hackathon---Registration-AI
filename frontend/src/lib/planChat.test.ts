import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultForm } from "./api/scheduleClient";
import type { CourseDetail, ExtractResponse, Schedule, ScheduleSection } from "./api/types";
import { applyChatRules, asChatMessages, cardCourses, chatRules, findOptions, teachersOf } from "./planChat";
import { rulesOf, withoutRules } from "./scheduleRules";

const WEEKDAYS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"] as const;
const noon = { days: [...WEEKDAYS], start: "12:00", end: "23:59" };
const section = (crn: string, courseId: string, credits: number, day: typeof WEEKDAYS[number], start: string, end: string): ScheduleSection =>
  ({ crn, courseId, sectionCode: "010", title: courseId, credits, meetings: [{ days: [day], start, end, location: null }] });
const lecture = section("1", "CSE-109", 4, "MONDAY", "09:20", "10:35"), lab = section("2", "CSE-109", 0, "FRIDAY", "09:20", "10:35"), math = section("3", "MATH-205", 3, "TUESDAY", "10:45", "12:00");
const placedEco = section("9", "ECO-001", 4, "THURSDAY", "08:00", "09:00");
const schedule: Schedule = { rank: 1, score: 100, totalCredits: 7, overload: false, scoreBreakdown: {}, sections: [lecture, lab, math] };
const extraction = (over: Partial<ExtractResponse> = {}, hard: Partial<ExtractResponse["preferences"]["hardConstraints"]> = {}): ExtractResponse => ({
  preferences: { hardConstraints: { requiredCourseIds: ["CSE-109", "MATH-205"], minCredits: 12, maxCredits: 18, blockedTimes: [noon], ...hard }, softPreferences: {} },
  unresolved: [], warnings: ["Credit range not mentioned; used defaults 12–18"], suggestions: [], ...over });
/** The backend's answer when an option is checked next to the calendar. */
const checked = (issues: object[] = []) => ({ ...schedule, complete: !issues.length, issues, candidates: [] });
const engine = (...replies: ({ schedules: Schedule[]; diagnostics?: string[] } | ReturnType<typeof checked>)[]) => {
  const fetcher = vi.fn();
  for (const r of replies) fetcher.mockResolvedValueOnce(Response.json({ term: "2027-SPRING", diagnostics: [], searchLimitReached: false, electiveAdvice: [], ...r }));
  vi.stubGlobal("fetch", fetcher);
  return (call: number) => JSON.parse(fetcher.mock.calls[call][1].body);
};
const ask = (data: ExtractResponse, placed: ScheduleSection[] = [], form = applyChatRules(defaultForm, chatRules(data), null)) => findOptions({ term: "2027-SPRING", data, form, placed });
afterEach(() => vi.unstubAllGlobals());

describe("options for a chat request", () => {
  it("turns “CSE 109 and MATH 205 before 12pm” into engine options without the 12-credit minimum", async () => {
    const sent = engine({ schedules: [schedule] });
    const reply = await ask(extraction());
    expect(sent(0)).toMatchObject({ maxResults: 10, preferences: { hardConstraints: { requiredCourseIds: ["CSE-109", "MATH-205"], minCredits: 1, maxCredits: 18, blockedTimes: [noon] }, softPreferences: { minimizeGaps: { weight: 1 } } } });
    expect(reply.options).toEqual([{ credits: 7, sections: [lecture, lab, math], breaks: [] }]);
    expect(reply.text).toBe("This fits for CSE109 and MATH205.");
  });
  it("keeps what is on the calendar, except courses the student asks for again", async () => {
    const sent = engine({ schedules: [schedule] }, checked());
    expect((await ask(extraction(), [placedEco, lecture, lab])).options).toHaveLength(1);
    expect(sent(1).crns).toEqual(["9", "1", "2", "3"]);
    expect(sent(0).preferences.hardConstraints).toMatchObject({ maxCredits: 14, blockedTimes: [noon, { days: ["THURSDAY"], start: "08:00", end: "09:00" }] });
  });
  it("says when the calendar is the problem", async () => {
    engine({ schedules: [] }, { schedules: [schedule] });
    const blocked = await ask(extraction(), [placedEco]);
    expect(blocked.options).toEqual([]); expect(blocked.text).toBe("CSE109 and MATH205 don’t fit with ECO001 on your calendar. Remove one of those and ask again.");
  });
  it("never offers a course that earns no credit next to one on the calendar, whatever their times", async () => {
    const message = "There is no credit for both ECO-001 and MATH-205. Keep one.";
    engine({ schedules: [schedule] }, checked([{ type: "CREDIT_EXCLUSION", severity: "CONFLICT", crns: ["3", "9"], message }]), { schedules: [schedule] });
    expect(await ask(extraction(), [placedEco])).toEqual({ options: [], text: `CSE109 and MATH205 can’t be added to your calendar. ${message}` });
  });
  it("says there is no credit for both instead of blaming the times", async () => {
    const diagnostic = "CSE-109 and MATH-205 can't both be taken: there is no credit for both. Keep one.";
    engine({ schedules: [], diagnostics: [diagnostic] });
    expect(await ask(extraction())).toEqual({ options: [], text: diagnostic });
  });
  it("lists interest matches, and schedules them only when credits were given", async () => {
    const suggestions = [{ courseId: "CSE-160", title: "Intro to Data Science", credits: 3, reason: "Matches data" }];
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const listed = await ask(extraction({ suggestions, warnings: ["Credit range not mentioned; used defaults 12–18", "No required courses were identified; add them before generating schedules."] }, { requiredCourseIds: [] }));
    expect(fetcher).not.toHaveBeenCalled(); expect(listed.text).toBe("Which of these do you want?\n• CSE160 Intro to Data Science");
    const sent = engine({ schedules: [schedule] });
    const filled = await ask(extraction({ suggestions, warnings: [] }, { minCredits: 15, maxCredits: 16 }));
    expect(sent(0).preferences.softPreferences.optionalCourseIds.value).toEqual(["CSE-160"]);
    expect(filled.text).toContain("7 credits, below the 15 you asked for");
  });
  it("reports unmatched courses and empty requests", async () => {
    engine({ schedules: [schedule] });
    expect((await ask(extraction({ unresolved: ["BIO 999"] }))).text).toContain("could not match “BIO 999”");
    expect((await ask(extraction({}, { requiredCourseIds: [], blockedTimes: [] }))).text).toContain("couldn’t find a course or a time");
  });
  it("says when an optional course the student named was left out", async () => {
    engine({ schedules: [schedule] });
    const data = extraction(); data.preferences.softPreferences = { optionalCourseIds: { value: ["CSE-017"], weight: 2 } };
    expect((await ask(data)).text).toBe("This fits for CSE109 and MATH205. CSE017 doesn’t fit with it.");
  });
  it("shows only course names and times, and never two options that look the same", async () => {
    expect(cardCourses({ credits: 7, sections: [lecture, lab, { ...math, title: "Linear Methods" }] })).toEqual([
      { id: "CSE-109", name: "CSE109 CSE-109", times: ["Mon 9:20am~10:35am", "Fri 9:20am~10:35am"] },
      { id: "MATH-205", name: "MATH205 Linear Methods", times: ["Tue 10:45am~12:00pm"] }]);
    const twin = { ...schedule, rank: 2, sections: [lecture, { ...lab, crn: "22", sectionCode: "061" }, math] };
    const later = { ...schedule, rank: 3, sections: [lecture, section("23", "CSE-109", 0, "FRIDAY", "10:45", "12:00"), math] };
    engine({ schedules: [schedule, twin, later] });
    expect((await ask(extraction())).options.map(o => o.sections[1].crn)).toEqual(["2", "23"]);
  });
  it("names only the professors of the option's own sections", () => {
    const rating = (name: string, count: number) => ({ name, predictedQuality: 4.62, predictedDifficulty: 2.93, confidence: "HIGH", ratingCount: count, courseSpecific: true });
    const detail = { courseId: "CSE-109", credits: 4, sections: [
      { crn: "1", instructors: ["Doe, Jane"], instructorRatings: [rating("Doe, Jane", 49)] }, { crn: "2", instructors: ["Doe, Jane", "Roe, Sam"], instructorRatings: [] },
      { crn: "7", instructors: ["Else, Someone"], instructorRatings: [rating("Else, Someone", 2)] }, { crn: "8", instructors: [], instructorRatings: [] }] } as unknown as CourseDetail;
    expect(teachersOf(detail, { credits: 4, sections: [lecture, lab] })).toEqual([
      { name: "Jane Doe", quality: "4.6", difficulty: "5.3", basis: "Predicted from 49 past ratings" }, { name: "Sam Roe", quality: null, difficulty: null, basis: "Predicted" }]);
    expect(teachersOf(detail, { credits: 4, sections: [{ ...lecture, crn: "7" }] })[0].basis).toBe("Predicted from only 2 past ratings");
    expect(teachersOf(detail, { credits: 4, sections: [{ ...lecture, crn: "8" }] })).toEqual([]);
  });
  it("sends earlier options to the AI as text", () => {
    expect(asChatMessages([{ role: "ASSISTANT", text: "Here.", options: [{ credits: 3, sections: [math] }] }])).toEqual([{ role: "ASSISTANT", text: "Here.\nOption 1: MATH 205 section 010 Tue 10:45 AM–12:00 PM" }]);
  });
});

/** A stand-in for the scheduling engine: every combination of these packages that keeps the hard rules. */
const catalog: Record<string, ScheduleSection[][]> = {
  "CSE-109": [[lecture, lab]], "MATH-205": [[math], [section("4", "MATH-205", 3, "MONDAY", "12:10", "13:25")]],
  "CSE-017": [[section("5", "CSE-017", 3, "MONDAY", "09:20", "10:10")]], "ART-001": [[section("6", "ART-001", 3, "FRIDAY", "13:00", "14:00")]] };
const solve = () => vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => {
  const { requiredCourseIds, blockedTimes, latestStart } = JSON.parse(init.body).preferences.hardConstraints;
  const hits = (a: { days: string[]; start: string; end: string }, b: typeof a) => a.days.some(d => b.days.includes(d)) && a.start < b.end && b.start < a.end;
  let combos: ScheduleSection[][] = [[]];
  for (const id of requiredCourseIds as string[]) combos = combos.flatMap(c => catalog[id].filter(p => p.flatMap(s => s.meetings).every(m => !blockedTimes.some((b: typeof m) => hits(m, b)) && !(latestStart && m.start >= latestStart) && !c.flatMap(s => s.meetings).some(o => hits(m, o)))).map(p => [...c, ...p]));
  return Response.json({ term: "2027-SPRING", diagnostics: [], searchLimitReached: false, electiveAdvice: [], schedules: combos.map((sections, i) => ({ ...schedule, rank: i + 1, sections })) });
}));
const friday = { days: ["FRIDAY" as const], start: "00:00", end: "23:59" };

describe("a request that can't be met", () => {
  it("names the course in the way, offers what fits, then the closest schedule with everything", async () => {
    solve();
    const reply = await ask(extraction({}, { blockedTimes: [noon, friday] }));
    expect(reply.text).toBe("CSE109 isn’t possible without Friday classes, but MATH205 is.");
    expect(reply.options.map(o => [o.title, o.sections.map(s => s.crn), o.breaks?.map(b => b.label)])).toEqual([
      ["Fits your request", ["3"], []], ["If you still want CSE109", ["1", "2", "3"], ["Friday classes"]]]);
  });
  it("gives the same answer when the AI read the rules as wishes", async () => {
    solve();
    const data = extraction({}, { blockedTimes: [friday] });
    data.preferences.softPreferences = { latestEnd: { value: "12:00", weight: 5 }, daysOff: { value: ["FRIDAY"], weight: 3 } };
    expect((await ask(data)).options.map(o => o.sections.map(s => s.crn))).toEqual([["3"], ["1", "2", "3"]]);
  });
  it("explains one course alone, courses that overlap, and a course that breaks two rules", async () => {
    solve();
    expect(await ask(extraction({}, { requiredCourseIds: ["CSE-109"], blockedTimes: [friday] }))).toMatchObject({ text: "CSE109 isn’t possible without Friday classes.", options: [{ title: "Closest option" }] });
    expect(await ask(extraction({}, { requiredCourseIds: ["CSE-109", "CSE-017"] }))).toEqual({ text: "CSE109 and CSE017 can’t be taken together because their times overlap.", options: [] });
    const both = await ask(extraction({}, { requiredCourseIds: ["CSE-109", "CSE-017"], blockedTimes: [friday] }));
    expect(both.text).toBe("CSE109 isn’t possible without Friday classes, but CSE017 is."); expect(both.options.map(o => o.title)).toEqual(["Fits your request", "If you want CSE109 instead"]);
    const art = await ask(extraction({}, { requiredCourseIds: ["ART-001"], blockedTimes: [noon, friday] }));
    expect(art.text).toBe("ART001 isn’t possible with those times."); expect(art.options[0].breaks?.map(b => b.label)).toEqual(["classes after 12:00pm", "Friday classes"]);
  });
  it("gives up only the broken rules when such a schedule is added", () => {
    const form = { ...defaultForm, blockedTimes: [noon, { ...friday, days: ["TUESDAY" as const, "FRIDAY" as const] }], daysOff: ["FRIDAY" as const] };
    expect(withoutRules(form, rulesOf(form, true).filter(r => r.label === "Friday classes"))).toEqual({ ...form, blockedTimes: [noon, { ...friday, days: ["TUESDAY"] }], daysOff: [] });
  });
});

describe("chat rules and the planning preferences", () => {
  it("keeps the student's own settings and drops only rules from the previous chat request", () => {
    const work = { days: ["TUESDAY" as const], start: "15:00", end: "17:00" };
    const own = { ...defaultForm, maxCredits: "16", daysOff: ["FRIDAY" as const], blockedTimes: [work] };
    const first = chatRules(extraction({}, { latestStart: "11:00" })), applied = applyChatRules(own, first, null);
    expect(applied).toMatchObject({ maxCredits: "16", daysOff: ["FRIDAY"], latestStart: "11:00", blockedTimes: [work, noon] });
    const second = chatRules(extraction({}, { blockedTimes: [] }));
    expect(applyChatRules(applied, second, first)).toEqual(own);
    expect(applyChatRules({ ...applied, latestStart: "10:00" }, second, first).latestStart).toBe("10:00");
  });
});
