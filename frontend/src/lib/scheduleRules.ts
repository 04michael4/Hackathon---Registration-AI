import type { PreferenceForm } from "./api/scheduleClient";
import type { Day, ScheduleSection, TimeBlock } from "./api/types";
import { clock, shortDays } from "./planSession";

/** One thing the student asked for, in the words used to say a schedule breaks it: "Friday classes", "classes after 12:00pm". */
export type Rule = { label: string } & ({ block: TimeBlock } | { latestStart: string });

const DAY_START = "00:00", DAY_END = "23:59";
const WEEK: Day[] = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"];
export const shortClock = (time: string) => clock(time).replace(" ", "").toLowerCase();
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const wholeDay = (b: TimeBlock) => b.start === DAY_START && b.end === DAY_END;
const wholeWeek = (b: TimeBlock) => WEEK.every(d => (b.days as string[]).includes(d));

function label(b: TimeBlock) {
  if (wholeDay(b)) return `${b.days.map(d => d[0] + d.slice(1).toLowerCase()).join("/")} classes`;
  const days = wholeWeek(b) ? "" : ` on ${shortDays(b.days)}`;
  return b.start === DAY_START ? `classes before ${shortClock(b.end)}${days}` : b.end === DAY_END ? `classes after ${shortClock(b.start)}${days}` : `classes ${shortDays(b.days)} ${shortClock(b.start)}~${shortClock(b.end)}`;
}

/** Everything asked for. Wishes ("prefer Fridays off") are included when `wishes` is set, so they are tried as rules first. */
export function rulesOf(form: PreferenceForm, wishes: boolean): Rule[] {
  const blocks = [...form.blockedTimes];
  if (wishes) {
    if (form.daysOff.length) blocks.push({ days: form.daysOff, start: DAY_START, end: DAY_END });
    if (form.earliest > DAY_START) blocks.push({ days: WEEK, start: DAY_START, end: form.earliest });
    if (form.latest) blocks.push({ days: WEEK, start: form.latest, end: DAY_END });
  }
  const rules: Rule[] = blocks.flatMap(b => wholeDay(b) ? b.days.map(day => ({ ...b, days: [day] })) : [b]).map(block => ({ label: label(block), block }));
  if (form.latestStart) rules.push({ label: `classes starting after ${shortClock(form.latestStart)}`, latestStart: form.latestStart });
  return rules.filter((r, i) => rules.findIndex(other => other.label === r.label) === i);
}

/** The weekly minutes of class that break a rule; 0 when it is kept. */
export function minutesBreaking(rule: Rule, sections: ScheduleSection[]): number {
  return sections.flatMap(s => s.meetings).reduce((sum, m) => {
    if ("latestStart" in rule) return sum + (m.start >= rule.latestStart ? (minutes(m.start) - minutes(rule.latestStart) + 1) * m.days.length : 0);
    const shared = Math.min(minutes(m.end), minutes(rule.block.end)) - Math.max(minutes(m.start), minutes(rule.block.start));
    return sum + (shared > 0 ? shared * m.days.filter(d => rule.block.days.includes(d)).length : 0);
  }, 0);
}

/** The preferences that enforce exactly `rules`. Each `dropped` rule becomes the strongest wish instead, so the engine still stays close to it. */
export function formWith(form: PreferenceForm, rules: Rule[], dropped: Rule[] = []): PreferenceForm {
  const next: PreferenceForm = { ...form, blockedTimes: rules.flatMap(r => "block" in r ? [r.block] : []), latestStart: rules.flatMap(r => "latestStart" in r ? [r.latestStart] : [])[0] ?? "" };
  for (const rule of dropped) {
    if ("latestStart" in rule) { next.latest = rule.latestStart; next.latestWeight = "5"; }
    else if (wholeDay(rule.block)) { next.daysOff = [...new Set([...next.daysOff, ...rule.block.days])]; next.daysWeight = "5"; }
    else if (rule.block.start === DAY_START) { next.earliest = rule.block.end; next.earliestWeight = "5"; }
    else if (rule.block.end === DAY_END) { next.latest = rule.block.start; next.latestWeight = "5"; }
  }
  return next;
}

/** The preferences a dropped rule can live in, so Undo brings back the rules and leaves every other setting alone. */
export const ruleFields = ({ blockedTimes, daysOff, earliest, latest, latestStart }: PreferenceForm) => ({ blockedTimes, daysOff, earliest, latest, latestStart });

/** The student chose a schedule that breaks `broken`: take those rules out of the preferences, so the calendar does not report them as conflicts. */
export function withoutRules(form: PreferenceForm, broken: Rule[]): PreferenceForm {
  if (!broken.length) return form;
  const labels = new Set(broken.map(r => r.label)), gone = (block: TimeBlock) => labels.has(label(block));
  return { ...form,
    blockedTimes: form.blockedTimes.flatMap(b => {
      const days = wholeDay(b) ? b.days.filter(day => !gone({ ...b, days: [day] })) : gone(b) ? [] : b.days;
      return days.length ? [{ ...b, days }] : [];
    }),
    daysOff: form.daysOff.filter(day => !gone({ days: [day], start: DAY_START, end: DAY_END })),
    earliest: form.earliest && gone({ days: WEEK, start: DAY_START, end: form.earliest }) ? "" : form.earliest,
    latest: form.latest && gone({ days: WEEK, start: form.latest, end: DAY_END }) ? "" : form.latest,
    latestStart: broken.some(r => "latestStart" in r) ? "" : form.latestStart };
}
