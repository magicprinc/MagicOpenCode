// Deterministic local time context for prompts. Computing the date, weekday,
// time and timezone in code (instead of asking the model to infer "today")
// avoids a clock call to the model and makes relative deadlines and freshness
// questions answerable with an explicit anchor.
/**
 * @param {Date} [now]
 * @param {{ timeZone?: string }} [options]
 * @returns {{ date: string, weekday: string, time: string, timeZone: string }}
 */
export function currentTimeContext(now = new Date(), { timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone } = {}) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  /** @param {string} type */
  const part = type => parts.find(item => item.type === type)?.value ?? "";
  const date = `${part("year")}-${part("month")}-${part("day")}`;
  const weekday = new Intl.DateTimeFormat("ru-RU", { timeZone, weekday: "long" }).format(now);
  const time = new Intl.DateTimeFormat("ru-RU", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(now);
  return { date, weekday, time, timeZone };
}
