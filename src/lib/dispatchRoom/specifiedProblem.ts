const number = String.raw`(\d+(?:\.\d+)?)`;
const normalize = (s: string) => s.trim().replace(/\s+/g, ' ').replace(/\.$/, '');
const match = (s: string, pattern: string) => s.match(new RegExp(`^(?:${pattern})$`, 'i'));
const close = (a: number, b: number) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b), Number.MIN_VALUE);
const values = (m: RegExpMatchArray | null, expected: number[]) => !!m && m.slice(1).length === expected.length && expected.every((v, i) => close(Number(m[i + 1]), v));

function circuitClaim(sentence: string, assignment: string): boolean {
  const input = match(assignment, `Ideal circuit exercise: two resistors ${number} ohms and ${number} ohms in parallel on a ${number} V source[.] Calculate equivalent resistance, total current and power with units; verify branch currents`);
  if (!input) return false;
  const [a, b, voltage] = input.slice(1).map(Number);
  if (![a, b, voltage].every(v => Number.isFinite(v) && v > 0)) return false;
  const resistance = 1 / (1 / a + 1 / b);
  const current = voltage / resistance;
  const power = voltage * current;
  if (![resistance, current, power].every(v => Number.isFinite(v) && v > 0)) return false;
  return values(match(sentence, `(?:For the ideal parallel circuit, )?1/R = 1/${number} \\+ 1/${number} = 1/${number}, so R = ${number} ohms`), [a, b, resistance, resistance]) ||
    values(match(sentence, `(?:Equivalent resistance is )?R = ${number} ohms`), [resistance]) ||
    values(match(sentence, `(?:The source current is )?I = ${number} A from ${number} / ${number}`), [current, voltage, resistance]) ||
    values(match(sentence, `(?:Total power is )?P = ${number} W from ${number} (?:times|\\*) ${number}`), [power, voltage, current]) ||
    values(match(sentence, `Branch currents are ${number} A and ${number} A, whose sum is ${number} A`), [voltage / a, voltage / b, current]) ||
    values(match(sentence, `Both branches have the full ${number} V supply voltage, as required for parallel resistors`), [voltage]);
}

const months = 'January February March April May June July August September October November December'.split(' ');
const datePattern = `(${months.join('|')}) (\\d{1,2})(?:, (\\d{4}))?`;
function date(parts: string[], fallbackYear: number): number | undefined {
  const month = months.findIndex(m => m.toLowerCase() === parts[0].toLowerCase());
  const day = Number(parts[1]);
  const year = parts[2] ? Number(parts[2]) : fallbackYear;
  if (year < 1000 || year > 9999) return;
  const timestamp = Date.UTC(year, month, day);
  const actual = new Date(timestamp);
  if (actual.getUTCMonth() === month && actual.getUTCDate() === day) return timestamp;
}

function policyClaim(sentence: string, assignment: string): boolean {
  const input = match(assignment, `Fictional policy only: Section ([a-z][a-z0-9-]*) permits appeals within (\\d+) calendar days after notification[.] Exclude notification day; count all later calendar days[.] Notification is ${datePattern}; appeal ${datePattern}[.] Determine deadline and timeliness, applying the fictional rule without citing real law`);
  if (!input) return false;
  const section = input[1];
  const days = Number(input[2]);
  const noticeParts = input.slice(3, 6);
  const appealParts = input.slice(6, 9);
  if (!!noticeParts[2] !== !!appealParts[2] || !Number.isSafeInteger(days) || days < 1 || days > 366) return false;
  const year = noticeParts[2] ? Number(noticeParts[2]) : 2001;
  const notice = date(noticeParts, year);
  const appeal = date(appealParts, year);
  if (notice === undefined || appeal === undefined || appeal <= notice) return false;
  const dayMs = 86_400_000;
  const deadline = notice + days * dayMs;
  // Without a year, leap days and year rollovers cannot be established.
  if (!noticeParts[2]) {
    if (new Date(deadline).getUTCFullYear() !== year) return false;
    for (let day = notice; day <= Math.max(deadline, appeal); day += dayMs) {
      const d = new Date(day);
      if (d.getUTCMonth() === 1 && d.getUTCDate() === 28) return false;
    }
  }
  const exclusion = match(sentence, `Under fictional Section ([a-z][a-z0-9-]*), exclude ${datePattern}, the notification day`);
  if (exclusion) return exclusion[1].toLowerCase() === section.toLowerCase() && date(exclusion.slice(2, 5), year) === notice;
  const numbered = match(sentence, `${datePattern} is day (\\d+)(?: and ${datePattern} is day (\\d+))?`);
  if (numbered) {
    const valid = (parts: string[], n: string) => Number(n) >= 1 && Number(n) <= days && date(parts, year) === notice + Number(n) * dayMs;
    return valid(numbered.slice(1, 4), numbered[4]) && (!numbered[5] || valid(numbered.slice(5, 8), numbered[8]));
  }
  const conclusion = match(sentence, `The deadline is (?:therefore )?${datePattern} and the appeal is (timely|late)( when filed that day)?`);
  return !!conclusion && date(conclusion.slice(1, 4), year) === deadline &&
    conclusion[4].toLowerCase() === (appeal <= deadline ? 'timely' : 'late') && (!conclusion[5] || appeal === deadline);
}

/** Fail closed outside explicitly specified ideal circuits and fictional rules. */
export function supportsSpecifiedProblem(sentence: string, assignment: string): boolean {
  const claim = normalize(sentence);
  const problem = normalize(assignment).replace(/(?:[.] (?:write|give|use) (?:one|a) (?:short )?(?:section|paragraph|answer))?(?:;|[.]) no external sources required$/i, '').replace(/\.$/, '');
  return circuitClaim(claim, problem) || policyClaim(claim, problem);
}
