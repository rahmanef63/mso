import type { WorkflowGraphNode } from "@/lib/contracts/workflow-graph";
import { normalizeWorkflowRunAt, parseWorkflowCron, validateWorkflowSchedule } from "@/lib/contracts/workflow-schedule";

function parts(date: Date, timeZone: string): number[] {
  return zoneParts(date, timeZone);
}

const zoneFormatters = new Map<string, Intl.DateTimeFormat>();
function zoneParts(date: Date, timeZone: string): number[] {
  let formatter = zoneFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", { timeZone, minute: "2-digit", hour: "2-digit", day: "2-digit", month: "2-digit", weekday: "short", hourCycle: "h23" });
    zoneFormatters.set(timeZone, formatter);
  }
  const values = Object.fromEntries(formatter.formatToParts(date).map(part => [part.type, part.value]));
  return [Number(values.minute), Number(values.hour), Number(values.day), Number(values.month), ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(values.weekday)];
}

// Next minute boundary strictly after `now`. The scheduler evaluates whole minutes, so a run can
// never land between two boundaries.
function nextMinuteStart(now: Date): Date {
  return new Date((Math.floor(now.getTime() / 60000) + 1) * 60000);
}

/**
 * Earliest instant strictly after `now` whose minute the scheduler would fire on, or null when the
 * saved cadence has no further run (a `runAt` instant already passed).
 *
 * This is a preview of the saved cadence, not a scheduler claim: every candidate is confirmed with
 * `scheduleBucket`, so it can never advertise a minute the scheduler would skip.
 */
export function nextScheduleRun(node: WorkflowGraphNode, now = new Date(), fallbackZone = "UTC"): string | null {
  if (node.type !== "schedule") return null;
  if (!Number.isFinite(now.getTime())) throw new Error("invalid scheduler clock");
  const config = node.config, mode = validateWorkflowSchedule(config, fallbackZone);
  if (mode === "runAt") {
    const instant = normalizeWorkflowRunAt(config.runAt);
    return Date.parse(instant) > now.getTime() ? instant : null;
  }
  if (mode === "interval") {
    const every = Number(config.everyMinutes ?? 60), minute = Math.floor(now.getTime() / 60000);
    return new Date((Math.floor(minute / every) + 1) * every * 60000).toISOString();
  }
  const zone = typeof config.timezone === "string" && config.timezone ? config.timezone : fallbackZone;
  const [minutes, hours, daysOfMonth, months, weekdays] = parseWorkflowCron(config.cron);
  const tokens = String(config.cron).trim().split(/\s+/), restrictedDays = !tokens[2].startsWith("*") && !tokens[4].startsWith("*");
  const dayMatches = (day: number, weekday: number) => config.dayMatch === "or" && restrictedDays
    ? daysOfMonth.includes(day) || weekdays.includes(weekday)
    : daysOfMonth.includes(day) && weekdays.includes(weekday);
  const start = nextMinuteStart(now);
  let hourStart = new Date(start); hourStart.setUTCMinutes(0, 0, 0);
  for (let hour = 0; hour < 366 * 24; hour += 1, hourStart = new Date(hourStart.getTime() + 3_600_000)) {
    const current = zoneParts(hourStart, zone), following = zoneParts(new Date(hourStart.getTime() + 3_600_000), zone);
    // Zones on a half-hour offset plus a half-hour DST shift (Australia/Lord_Howe) can repeat or
    // skip a local minute inside one UTC hour, so one arithmetic candidate per cron minute is not
    // enough: 02:30 local can land at both :00 and :30 of the same UTC hour. Detect that by asking
    // whether the local hour advanced by exactly one; if it did not, scan the 60 minutes and let
    // `scheduleBucket` decide. Transitions are a few hours a year, so this stays off the hot path.
    const steady = following[0] === current[0] && following[1] === (current[1] + 1) % 24;
    if (!steady) {
      for (let index = 0; index < 60; index += 1) {
        const time = hourStart.getTime() + index * 60000;
        if (time <= now.getTime()) continue;
        const instant = new Date(time);
        if (scheduleBucket(node, instant, fallbackZone)) return instant.toISOString();
      }
      continue;
    }
    for (const minute of minutes) {
      const offset = (minute - current[0] + 60) % 60, time = hourStart.getTime() + offset * 60000;
      if (time <= now.getTime()) continue;
      const local = current[0] + offset < 60 ? current : following;
      if (!hours.includes(local[1]) || !months.includes(local[3]) || !dayMatches(local[2], local[4])) continue;
      const instant = new Date(time);
      if (scheduleBucket(node, instant, fallbackZone)) return instant.toISOString();
    }
  }
  return null;
}

export function scheduleBucket(node: WorkflowGraphNode, now = new Date(), fallbackZone = "UTC"): string | null {
  if (node.type !== "schedule") return null;
  if (!Number.isFinite(now.getTime())) throw new Error("invalid scheduler clock");
  const config = node.config, mode = validateWorkflowSchedule(config, fallbackZone);
  const zone = typeof config.timezone === "string" && config.timezone ? config.timezone : fallbackZone;
  if (mode === "runAt") {
    const instant = normalizeWorkflowRunAt(config.runAt);
    return now.getTime() >= Date.parse(instant) ? `runAt:${instant}` : null;
  }
  const minute = Math.floor(now.getTime() / 60000);
  if (mode === "interval") return minute % Number(config.everyMinutes ?? 60) === 0 ? `${zone}:${minute}` : null;
  const cron = String(config.cron), fields = parseWorkflowCron(cron), local = parts(now, zone);
  const matches = fields.map((field, index) => field.includes(local[index]));
  const tokens = cron.trim().split(/\s+/), restrictedDays = !tokens[2].startsWith("*") && !tokens[4].startsWith("*");
  // Legacy graphs retain AND. New editor configs explicitly choose conventional OR.
  const day = config.dayMatch === "or" && restrictedDays ? matches[2] || matches[4] : matches[2] && matches[4];
  return matches[0] && matches[1] && matches[3] && day ? `${zone}:${minute}` : null;
}
