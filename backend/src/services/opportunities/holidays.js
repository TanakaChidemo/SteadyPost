/**
 * Days businesses commonly post about, per country (F11, #24.2): the calendar
 * moment trigger's source. Kept in the repo, chosen by the business profile's
 * country.
 *
 * Only days that suit a cheerful post are listed. Memorial and remembrance
 * days (e.g. ANZAC Day, Youth Day in South Africa) are left out on purpose:
 * a promotional nudge for them would be in poor taste. Holidays that follow
 * a lunar or Islamic calendar (Diwali, Eid, Lunar New Year) need a table of
 * dates per year and aren't included yet.
 *
 * Each rule gives a day of a year:
 *   { fixed: "MM-DD" }
 *   { month, weekday, nth }      nth weekday of the month (0 = Sunday); nth -1 is the last
 *   { easter: n }                n days after Western Easter Sunday (negative for before)
 *   ...and any of them may add { plus: n } days.
 */
const { addDays, weekday } = require("./localDate");

const DAYS = {
  new_years_day: { name: "New Year's Day", fixed: "01-01" },
  valentines_day: { name: "Valentine's Day", fixed: "02-14" },
  st_patricks_day: { name: "St Patrick's Day", fixed: "03-17" },
  pancake_day: { name: "Pancake Day", easter: -47 },
  mothering_sunday: { name: "Mothering Sunday", easter: -21 },
  easter_sunday: { name: "Easter Sunday", easter: 0 },
  mothers_day_may: { name: "Mother's Day", month: 5, weekday: 0, nth: 2 },
  fathers_day_june: { name: "Father's Day", month: 6, weekday: 0, nth: 3 },
  fathers_day_september: { name: "Father's Day", month: 9, weekday: 0, nth: 1 },
  halloween: { name: "Halloween", fixed: "10-31" },
  black_friday: { name: "Black Friday", month: 11, weekday: 4, nth: 4, plus: 1 },
  christmas_eve: { name: "Christmas Eve", fixed: "12-24" },
  christmas_day: { name: "Christmas Day", fixed: "12-25" },
  boxing_day: { name: "Boxing Day", fixed: "12-26" },
  new_years_eve: { name: "New Year's Eve", fixed: "12-31" },

  // United States
  us_independence_day: { name: "Independence Day", fixed: "07-04" },
  us_labor_day: { name: "Labor Day", month: 9, weekday: 1, nth: 1 },
  us_thanksgiving: { name: "Thanksgiving", month: 11, weekday: 4, nth: 4 },
  cyber_monday: { name: "Cyber Monday", month: 11, weekday: 4, nth: 4, plus: 4 },
  // United Kingdom
  gb_early_may_bank_holiday: { name: "Early May bank holiday", month: 5, weekday: 1, nth: 1 },
  gb_spring_bank_holiday: { name: "Spring bank holiday", month: 5, weekday: 1, nth: -1 },
  gb_summer_bank_holiday: { name: "Summer bank holiday", month: 8, weekday: 1, nth: -1 },
  gb_bonfire_night: { name: "Bonfire Night", fixed: "11-05" },
  // Ireland
  ie_st_stephens_day: { name: "St Stephen's Day", fixed: "12-26" },
  // Canada
  ca_canada_day: { name: "Canada Day", fixed: "07-01" },
  ca_labour_day: { name: "Labour Day", month: 9, weekday: 1, nth: 1 },
  ca_thanksgiving: { name: "Thanksgiving", month: 10, weekday: 1, nth: 2 },
  // South Africa
  za_womens_day: { name: "National Women's Day", fixed: "08-09" },
  za_heritage_day: { name: "Heritage Day", fixed: "09-24" },
  za_day_of_goodwill: { name: "Day of Goodwill", fixed: "12-26" },
  // Zimbabwe
  zw_independence_day: { name: "Independence Day", fixed: "04-18" },
  africa_day: { name: "Africa Day", fixed: "05-25" },
  // Nigeria
  ng_childrens_day: { name: "Children's Day", fixed: "05-27" },
  ng_independence_day: { name: "Independence Day", fixed: "10-01" },
  // Kenya
  ke_madaraka_day: { name: "Madaraka Day", fixed: "06-01" },
  ke_jamhuri_day: { name: "Jamhuri Day", fixed: "12-12" },
  // Ghana
  gh_independence_day: { name: "Independence Day", fixed: "03-06" },
  // India
  in_republic_day: { name: "Republic Day", fixed: "01-26" },
  in_independence_day: { name: "Independence Day", fixed: "08-15" },
};

/** Used when the country is empty or not in the list below. */
const DEFAULT_DAYS = ["new_years_day", "valentines_day", "new_years_eve"];

const COUNTRIES = {
  US: {
    aliases: ["us", "usa", "united states", "united states of america", "america"],
    days: ["new_years_day", "valentines_day", "st_patricks_day", "easter_sunday", "mothers_day_may", "fathers_day_june",
      "us_independence_day", "us_labor_day", "halloween", "us_thanksgiving", "black_friday", "cyber_monday",
      "christmas_eve", "christmas_day", "new_years_eve"],
  },
  GB: {
    aliases: ["gb", "uk", "united kingdom", "great britain", "britain", "england", "scotland", "wales", "northern ireland"],
    days: ["new_years_day", "valentines_day", "pancake_day", "mothering_sunday", "easter_sunday",
      "gb_early_may_bank_holiday", "gb_spring_bank_holiday", "fathers_day_june", "gb_summer_bank_holiday", "halloween",
      "gb_bonfire_night", "black_friday", "christmas_eve", "christmas_day", "boxing_day", "new_years_eve"],
  },
  IE: {
    aliases: ["ie", "ireland", "republic of ireland", "eire"],
    days: ["new_years_day", "valentines_day", "st_patricks_day", "mothering_sunday", "easter_sunday", "fathers_day_june",
      "halloween", "black_friday", "christmas_eve", "christmas_day", "ie_st_stephens_day", "new_years_eve"],
  },
  CA: {
    aliases: ["ca", "canada"],
    days: ["new_years_day", "valentines_day", "easter_sunday", "mothers_day_may", "fathers_day_june", "ca_canada_day",
      "ca_labour_day", "ca_thanksgiving", "halloween", "black_friday", "christmas_eve", "christmas_day", "boxing_day",
      "new_years_eve"],
  },
  AU: {
    aliases: ["au", "australia"],
    days: ["new_years_day", "valentines_day", "easter_sunday", "mothers_day_may", "fathers_day_september",
      "black_friday", "christmas_eve", "christmas_day", "boxing_day", "new_years_eve"],
  },
  NZ: {
    aliases: ["nz", "new zealand", "aotearoa"],
    days: ["new_years_day", "valentines_day", "easter_sunday", "mothers_day_may", "fathers_day_september",
      "black_friday", "christmas_eve", "christmas_day", "boxing_day", "new_years_eve"],
  },
  ZA: {
    aliases: ["za", "south africa", "rsa"],
    days: ["new_years_day", "valentines_day", "easter_sunday", "mothers_day_may", "fathers_day_june", "za_womens_day",
      "za_heritage_day", "black_friday", "christmas_eve", "christmas_day", "za_day_of_goodwill", "new_years_eve"],
  },
  ZW: {
    aliases: ["zw", "zimbabwe"],
    days: ["new_years_day", "valentines_day", "easter_sunday", "zw_independence_day", "mothers_day_may", "africa_day",
      "fathers_day_june", "black_friday", "christmas_eve", "christmas_day", "boxing_day", "new_years_eve"],
  },
  NG: {
    aliases: ["ng", "nigeria"],
    days: ["new_years_day", "valentines_day", "mothering_sunday", "easter_sunday", "ng_childrens_day", "fathers_day_june",
      "ng_independence_day", "black_friday", "christmas_eve", "christmas_day", "boxing_day", "new_years_eve"],
  },
  KE: {
    aliases: ["ke", "kenya"],
    days: ["new_years_day", "valentines_day", "easter_sunday", "mothers_day_may", "ke_madaraka_day", "fathers_day_june",
      "ke_jamhuri_day", "black_friday", "christmas_eve", "christmas_day", "boxing_day", "new_years_eve"],
  },
  GH: {
    aliases: ["gh", "ghana"],
    days: ["new_years_day", "valentines_day", "gh_independence_day", "easter_sunday", "mothers_day_may",
      "fathers_day_june", "black_friday", "christmas_eve", "christmas_day", "boxing_day", "new_years_eve"],
  },
  IN: {
    aliases: ["in", "india", "bharat"],
    days: ["new_years_day", "in_republic_day", "valentines_day", "mothers_day_may", "fathers_day_june",
      "in_independence_day", "christmas_day", "new_years_eve"],
  },
};

const normalise = (text) =>
  String(text || "")
    .toLowerCase()
    .replace(/[.]/g, "")
    .replace(/^the\s+/, "")
    .replace(/\s+/g, " ")
    .trim();

const ALIASES = new Map(Object.entries(COUNTRIES).flatMap(([code, c]) => c.aliases.map((a) => [a, code])));

/** The country code for a profile's free-text country ("UK", "United Kingdom", "gb"…), or null. */
function countryCode(country) {
  return ALIASES.get(normalise(country)) || null;
}

/** Western Easter Sunday of `year` as ymd (anonymous Gregorian algorithm). */
function easterSunday(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function nthWeekday(year, month, wd, nth) {
  const mm = String(month).padStart(2, "0");
  if (nth > 0) {
    const first = `${year}-${mm}-01`;
    return addDays(first, ((wd - weekday(first) + 7) % 7) + (nth - 1) * 7);
  }
  const last = addDays(month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`, -1);
  return addDays(last, -((weekday(last) - wd + 7) % 7));
}

/** The ymd that `rule` falls on in `year`. */
function dateOf(rule, year) {
  let ymd;
  if (rule.fixed) ymd = `${year}-${rule.fixed}`;
  else if (rule.easter !== undefined) ymd = addDays(easterSunday(year), rule.easter);
  else ymd = nthWeekday(year, rule.month, rule.weekday, rule.nth);
  return rule.plus ? addDays(ymd, rule.plus) : ymd;
}

/**
 * The days for `country` falling from `fromYmd` to `toYmd`, both included,
 * in date order: [{ id, name, date }].
 */
function holidaysBetween(country, fromYmd, toYmd) {
  const code = countryCode(country);
  const ids = code ? COUNTRIES[code].days : DEFAULT_DAYS;
  const firstYear = Number(fromYmd.slice(0, 4));
  const lastYear = Number(toYmd.slice(0, 4));
  const found = [];
  for (let year = firstYear; year <= lastYear; year += 1) {
    for (const id of ids) {
      const date = dateOf(DAYS[id], year);
      if (date >= fromYmd && date <= toYmd) found.push({ id, name: DAYS[id].name, date });
    }
  }
  return found.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
}

module.exports = { DAYS, COUNTRIES, DEFAULT_DAYS, countryCode, easterSunday, dateOf, holidaysBetween };
