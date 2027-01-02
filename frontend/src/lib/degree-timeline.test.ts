import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";

import { describe, expect, it } from "vitest";

type Timeline = { start: string; end: string; summers: string[]; leaves: string[] };
type Term = { id: string; label: string; season: string; order: number; past: boolean; recorded: boolean; leave: boolean };
interface TimelineLogic {
  graduationLabel(id: string): string;
  nextRegularTerm(id: string): string;
  normalizeTimeline(raw: unknown, fallback: Timeline, recorded: string[]): Timeline;
  timelineTerms(timeline: Timeline, recorded: string[]): Term[];
  termStatuses(terms: Term[], today: Date): Record<string, string>;
  focusTerms(terms: Term[], statuses: Record<string, string>): Term[];
  academicYears(terms: Term[]): { number: number; label: string; terms: Term[] }[];
}
type TimelineResult = { ok: boolean; reason?: string; displaced?: string[]; staged?: string[]; terms?: string[] };
interface Store {
  terms: Term[];
  state: { timeline: Timeline; degree: Record<string, string[]>; bucket: string[]; electives: Record<string, string | null>; review: { status: string } };
  historicalCredits: number;
  completed: Set<string>;
  statuses(): Record<string, string>;
  changeTimeline(patch: Partial<Timeline>, options?: { stage?: boolean; label?: string }): TimelineResult;
  moveDegree(id: string, from: string, to: string): { ok: boolean; reasons: string[] };
  moveCourses(ids: string[], to: string): { ok: boolean; reasons: string[] };
  undo(): boolean;
  redo(): boolean;
  degreeAudit(): { valid: boolean; graduation: string };
}

const logic = createRequire(import.meta.url)("../../public/reference/planner-logic.js") as TimelineLogic;
const RECORDED = ["fall-2024", "spring-2025", "fall-2025", "spring-2026", "fall-2026"];
const BASE: Timeline = { start: "fall-2024", end: "spring-2028", summers: [], leaves: [] };
const ids = (terms: Term[]) => terms.map((t) => t.id);

/** Statuses and the focused view for a timeline on a given day (month is 1-based). */
function on(year: number, month: number, day: number, patch: Partial<Timeline> = {}, recorded = RECORDED) {
  const terms = logic.timelineTerms({ ...BASE, ...patch }, recorded);
  const statuses = logic.termStatuses(terms, new Date(year, month - 1, day));
  return { terms, statuses, focus: logic.focusTerms(terms, statuses).map((t) => `${t.id} ${statuses[t.id]}`) };
}

describe("focused semesters", () => {
  it("shows the last completed semester and the next two", () => {
    expect(on(2027, 1, 2).focus).toEqual(["fall-2026 completed", "spring-2027 upcoming", "fall-2027 planned"]);
  });

  it("keeps a semester in progress in view, with the one after it", () => {
    expect(on(2027, 3, 1).focus).toEqual(["fall-2026 completed", "spring-2027 in-progress", "fall-2027 upcoming"]);
    expect(on(2026, 10, 1, {}, RECORDED.slice(0, 4)).focus).toEqual(["spring-2026 completed", "fall-2026 in-progress", "spring-2027 upcoming"]);
  });

  it("moves on when a semester is over but not recorded yet", () => {
    expect(on(2027, 6, 1).focus).toEqual(["spring-2027 ended", "fall-2027 upcoming", "spring-2028 planned"]);
  });

  it("shows a leave in between without giving it one of the three places", () => {
    expect(on(2027, 1, 2, { leaves: ["spring-2027"] }).focus).toEqual(["fall-2026 completed", "spring-2027 leave", "fall-2027 upcoming", "spring-2028 planned"]);
  });

  it("includes an added summer", () => {
    expect(on(2027, 1, 2, { summers: ["summer-2027"] }).focus).toEqual(["fall-2026 completed", "spring-2027 upcoming", "summer-2027 planned"]);
  });

  it("fills the view for a new student and for one about to graduate", () => {
    expect(on(2024, 7, 1, {}, []).focus).toEqual(["fall-2024 upcoming", "spring-2025 planned", "fall-2025 planned"]);
    expect(on(2028, 1, 2, {}, [...RECORDED, "spring-2027", "fall-2027"]).focus).toEqual(["spring-2027 completed", "fall-2027 completed", "spring-2028 upcoming"]);
    expect(on(2028, 7, 1, {}, [...RECORDED, "spring-2027", "fall-2027", "spring-2028"]).focus).toHaveLength(3);
  });
});

describe("timeline rules", () => {
  it("lists every semester of an extended plan in order, grouped by academic year", () => {
    const { terms, statuses } = on(2027, 1, 2, { end: "fall-2029", summers: ["summer-2028"], leaves: ["fall-2028"] });
    expect(ids(terms)).toEqual([...RECORDED, "spring-2027", "fall-2027", "spring-2028", "summer-2028", "fall-2028", "spring-2029", "fall-2029"]);
    expect(statuses["fall-2028"]).toBe("leave");
    expect(logic.academicYears(terms).map((y) => [y.number, y.label, y.terms.length])).toEqual([[1, "2024–25", 2], [2, "2025–26", 2], [3, "2026–27", 2], [4, "2027–28", 3], [5, "2028–29", 2], [6, "2029–30", 1]]);
  });

  it("never lets stored data hide a recorded semester", () => {
    expect(logic.normalizeTimeline({ start: "fall-2026", end: "fall-2025", leaves: ["fall-2025", "nonsense"] }, BASE, RECORDED)).toEqual(BASE);
    expect(logic.normalizeTimeline({ start: "fall-2025", end: "spring-2026", leaves: ["fall-2025"] }, BASE, RECORDED)).toEqual({ start: "fall-2024", end: "fall-2026", summers: [], leaves: [] });
    expect(logic.normalizeTimeline(null, BASE, RECORDED)).toEqual(BASE);
  });

  it("names the next fall or spring and the graduation month", () => {
    expect(["fall-2027", "spring-2028", "summer-2028"].map(logic.nextRegularTerm)).toEqual(["spring-2028", "fall-2028", "fall-2028"]);
    expect(["spring-2028", "summer-2028", "fall-2028"].map(logic.graduationLabel)).toEqual(["May 2028", "August 2028", "December 2028"]);
  });
});

/** The real store on a fixed day, because statuses depend on the date. Pass the same storage to reload it. */
function load(storage = new Map<string, string>(), today = "2027-01-02T12:00:00") {
  const window: { Syllo?: Store } = {};
  class FixedDate extends Date {
    constructor(...args: [] | [string | number]) { super(args.length ? args[0] : today); }
  }
  const context = vm.createContext({ window, Date: FixedDate, crypto: globalThis.crypto, localStorage: { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v) } });
  for (const file of ["planner-logic.js", "data.js"]) vm.runInContext(fs.readFileSync(path.join(process.cwd(), "public", "reference", file), "utf8"), context);
  const S = window.Syllo as Store;
  Object.assign(S, { showToast: () => {} });
  return { S, storage };
}
/** Every course in the plan, wherever it is, to prove that none is lost. */
const everything = (S: Store) => [...Object.values(S.state.degree).flat(), ...S.state.bucket, ...Object.values(S.state.electives).filter(Boolean)].sort();

describe("changing the timeline", () => {
  it("extends graduation and opens the new semesters for planning", () => {
    const { S } = load();
    expect(S.changeTimeline({ end: "spring-2029" }).ok).toBe(true);
    expect(ids(S.terms).slice(-2)).toEqual(["fall-2028", "spring-2029"]);
    expect(S.moveDegree("cse399", "spring-2028", "spring-2029").ok).toBe(true);
    expect(S.state.degree["spring-2029"]).toEqual(["cse399"]);
  });

  it("reports the graduation the student chose, also when the last courses end earlier", () => {
    const { S } = load();
    Object.assign(S.state.electives, { "elective-a": "eco001", "elective-b": "art003" });
    expect(S.degreeAudit()).toMatchObject({ valid: true, graduation: "May 2028" });
    S.changeTimeline({ end: "fall-2028" });
    expect(S.degreeAudit()).toMatchObject({ valid: true, graduation: "December 2028" });
  });

  it("asks before a shorter plan or a leave takes courses out of their semester, then stages them in one undo step", () => {
    for (const patch of [{ end: "fall-2027" }, { leaves: ["spring-2028"] }]) {
      const { S } = load();
      S.state.electives["elective-a"] = "art003";
      const before = everything(S), degree = JSON.stringify(S.state.degree);
      const asked = S.changeTimeline(patch);
      expect(asked.ok).toBe(false);
      expect([...(asked.displaced ?? [])]).toEqual(expect.arrayContaining(["cse399", "phil114"]));
      expect(JSON.stringify(S.state.degree)).toBe(degree);
      expect(S.changeTimeline(patch, { stage: true }).ok).toBe(true);
      expect(S.state.bucket).toEqual(expect.arrayContaining(["cse399", "phil114"]));
      expect(everything(S)).toEqual(before);
      S.undo();
      expect(S.state.bucket).toHaveLength(0);
      expect(JSON.stringify(S.state.degree)).toBe(degree);
      expect(ids(S.terms)).toContain("spring-2028");
      S.redo();
      expect(everything(S)).toEqual(before);
    }
  });

  it("refuses to cut off or pause a recorded semester, and keeps the record", () => {
    const { S } = load();
    for (const patch of [{ start: "fall-2025" }, { end: "spring-2026" }, { leaves: ["fall-2025"] }]) {
      const result = S.changeTimeline(patch, { stage: true });
      expect(result.ok).toBe(false);
      expect(result.reason).toContain("academic record");
    }
    expect(S.changeTimeline({ start: "fall-2023" }).ok).toBe(true);
    expect(S.statuses()["fall-2023"]).toBe("no-record");
    expect(S.historicalCredits).toBe(82);
    expect(S.completed.has("cse007")).toBe(true);
  });

  it("refuses a plan with no open semester and courses in a leave", () => {
    const { S } = load();
    expect(S.changeTimeline({ leaves: ["spring-2027", "fall-2027", "spring-2028"] }, { stage: true }).ok).toBe(false);
    S.changeTimeline({ end: "fall-2028", leaves: ["fall-2028"] });
    expect(S.moveDegree("cse399", "spring-2028", "fall-2028").reasons).toEqual(["Fall 2028 is a leave of absence."]);
    expect(S.moveCourses(["cse399"], "fall-2028").reasons).toEqual(["Fall 2028 is a leave of absence."]);
  });

  it("keeps an ending summer when the plan grows past it", () => {
    const { S } = load();
    S.changeTimeline({ end: "summer-2028" });
    S.changeTimeline({ end: "fall-2028" });
    expect(ids(S.terms).slice(-3)).toEqual(["spring-2028", "summer-2028", "fall-2028"]);
  });

  it("survives a reload, and sends an approved plan back to draft", () => {
    const { S, storage } = load();
    S.state.review.status = "approved";
    S.changeTimeline({ end: "spring-2029", leaves: ["fall-2028"], summers: ["summer-2027"] });
    expect(S.state.review.status).toBe("draft");
    const again = load(storage).S;
    expect(JSON.stringify(again.state.timeline)).toBe(JSON.stringify(S.state.timeline));
    expect(ids(again.terms)).toEqual(ids(S.terms));
  });

  it("stages courses that stored data left in a semester outside the plan", () => {
    const { S, storage } = load();
    S.changeTimeline({ end: "spring-2029" });
    S.moveDegree("cse399", "spring-2028", "spring-2029");
    const stored = JSON.parse(storage.get("syllo-planning-v3") ?? "{}");
    stored.timeline.end = "spring-2028";
    storage.set("syllo-planning-v3", JSON.stringify(stored));
    expect(load(storage).S.state.bucket).toContain("cse399");
  });
});
