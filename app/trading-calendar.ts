import chineseDays from "chinese-days";

export const TRADING_CALENDAR_VERSION = "CN-2026.2";
const HOLIDAY_DATA_FIRST_YEAR = 2004;
const HOLIDAY_DATA_LAST_YEAR = 2026;

// The exchange has published the 2026 closures. Use the State Council
// 2027 holiday notice provisionally, excluding every weekend as before.
// https://chinajob.mohrss.gov.cn/h5/c/2026-11-09/635850.shtml
const interim2027: [string, string, string][] = [
  ["01-01", "01-03", "元旦"], ["02-05", "02-13", "春节"],
  ["04-03", "04-05", "清明节"], ["05-01", "05-05", "劳动节"],
  ["06-09", "06-09", "端午节"], ["09-15", "09-15", "中秋节"],
  ["10-01", "10-07", "国庆节"],
];
export function provisionalDate(day: string) {
  return day > "2026-12-31";
}

export function validDay(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = parseDate(day);
  return Number.isFinite(date.getTime()) && formatDate(date) === day;
}

function parseDate(dateText: string) {
  return new Date(`${dateText}T12:00:00Z`);
}

function formatDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

function shanghaiParts(now: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
  return {
    date: `${part("year")}-${part("month")}-${part("day")}`,
    hour: Number(part("hour")),
    minute: Number(part("minute")),
  };
}

export function exchangeDayDetail(dateText: string) {
  const date = parseDate(dateText);
  const day = date.getUTCDay();
  const year = date.getUTCFullYear();
  const weekend = day === 0 || day === 6;
  const holidaySupported = year >= HOLIDAY_DATA_FIRST_YEAR && year <= HOLIDAY_DATA_LAST_YEAR;
  const interim = year === 2027 ? interim2027.find(([first, last]) => dateText.slice(5) >= first && dateText.slice(5) <= last) : undefined;
  const holiday = holidaySupported ? chineseDays.isHoliday(dateText) : Boolean(interim);
  const detail = holidaySupported ? chineseDays.getDayDetail(dateText) : { name: "", work: !weekend };
  return {
    date: dateText,
    isTradingDay: !weekend && !holiday,
    isHoliday: holiday,
    isWeekend: weekend,
    name: holiday ? (interim?.[2] ?? detail.name) : weekend ? "周末休市" : "交易日",
    source: holidaySupported ? TRADING_CALENDAR_VERSION : year === 2027 ? "CN-2027-PROVISIONAL" : "WEEKDAY_FALLBACK",
  };
}

export function isExchangeTradingDay(dateText: string) {
  return exchangeDayDetail(dateText).isTradingDay;
}

export function previousExchangeTradingDay(dateText: string) {
  const date = parseDate(dateText);
  do date.setUTCDate(date.getUTCDate() - 1); while (!isExchangeTradingDay(formatDate(date)));
  return formatDate(date);
}

export function addExchangeTradingDays(dateText: string, count: number) {
  const date = parseDate(dateText);
  const direction = count >= 0 ? 1 : -1;
  let remaining = Math.abs(count);
  while (remaining > 0) {
    date.setUTCDate(date.getUTCDate() + direction);
    if (isExchangeTradingDay(formatDate(date))) remaining -= 1;
  }
  return formatDate(date);
}

export function exchangeTradingDatesBetween(startDate: string, endDate: string) {
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  const dates: string[] = [];
  for (const cursor = new Date(start); cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const date = formatDate(cursor);
    if (isExchangeTradingDay(date)) dates.push(date);
  }
  return dates;
}

export function calendarEntriesBetween(startDate: string, endDate: string) {
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  const entries: ReturnType<typeof exchangeDayDetail>[] = [];
  for (const cursor = new Date(start); cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    entries.push(exchangeDayDetail(formatDate(cursor)));
  }
  return entries;
}

export function latestExpectedTradingDate(now = new Date()) {
  const current = shanghaiParts(now);
  const beforePublication = current.hour < 16 || (current.hour === 16 && current.minute < 20);
  if (!isExchangeTradingDay(current.date) || beforePublication) return previousExchangeTradingDay(current.date);
  return current.date;
}

export function nextScheduledRun(now = new Date()) {
  const current = shanghaiParts(now);
  const beforeSchedule = current.hour < 16 || (current.hour === 16 && current.minute < 20);
  const date = isExchangeTradingDay(current.date) && beforeSchedule ? current.date : addExchangeTradingDays(current.date, 1);
  return new Date(`${date}T16:20:00+08:00`).toISOString();
}

export function missingSessions(available: string[], start: string, end: string) {
  const observed = new Set(available);
  const expected = exchangeTradingDatesBetween(start, end);
  const missing = expected.filter(day => !observed.has(day));
  const gaps: Array<{ start: string; end: string; count: number }> = [];
  let current: typeof gaps[number] | undefined;
  for (const day of expected) {
    if (observed.has(day)) { current = undefined; continue; }
    if (!current) {
      current = { start: day, end: day, count: 0 };
      gaps.push(current);
    }
    current.end = day;
    current.count++;
  }
  return { missing, gaps, expectedCount: expected.length };
}
