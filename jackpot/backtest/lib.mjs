import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fairProbs, logLoss, normalise } from '../log.mjs';
import { DIVISIONS, SHRINK } from './config.mjs';

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
export const mean = (xs) => sum(xs) / xs.length;
export const top = (p) => p.indexOf(Math.max(...p));

// ---------- removing the bookmaker margin ----------

function shin(odds) {
  const q = odds.map((o) => 1 / o);
  const total = sum(q);
  const at = (z) => q.map((x) => (Math.sqrt(z * z + (4 * (1 - z) * x * x) / total) - z) / (2 * (1 - z)));
  let lo = 0;
  let hi = 0.5;
  for (let i = 0; i < 60; i++) {
    const z = (lo + hi) / 2;
    if (sum(at(z)) > 1) lo = z;
    else hi = z;
  }
  return normalise(at(lo));
}

export const MARGIN = {
  power: fairProbs,
  proportional: (odds) => normalise(odds.map((o) => 1 / o)),
  shin,
  additive: (odds) => {
    const q = odds.map((o) => 1 / o);
    const excess = (sum(q) - 1) / 3;
    return normalise(q.map((x) => Math.max(x - excess, 1e-4)));
  },
};

// ---------- reading the data ----------

/** football-data.co.uk writes dd/mm/yy or dd/mm/yyyy. Returns UTC milliseconds, or NaN. */
export function parseDate(text) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec((text ?? '').trim());
  if (!m) return NaN;
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return Date.UTC(year, Number(m[2]) - 1, Number(m[1]));
}

const triple = (row, names) => {
  const odds = names.map((n) => Number.parseFloat(row[n]));
  if (!odds.every((o) => o > 1)) return null;
  const total = sum(odds.map((o) => 1 / o));
  return total >= 1 && total <= 1.25 ? odds : null;
};
const BOOKS = ['B365', 'BW', 'GB', 'IW', 'LB', 'SB', 'WH', 'SJ', 'VC', 'BS', 'BF', 'BFD', 'BMGM', 'BV', 'CL', '1XB'];

/** Parse one season file. Fields never contain commas in this source, so a plain split is enough. */
export function parseCsv(text, div, season) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.replaceAll(',', '').trim());
  const header = lines[0].split(',').map((h) => h.trim());
  for (const need of ['Date', 'HomeTeam', 'AwayTeam', 'FTR']) {
    if (!header.includes(need)) throw new Error(`${div} ${season}: no "${need}" column`);
  }
  const rows = [];
  const skipped = { noResult: 0, noOdds: 0 };
  for (const line of lines.slice(1)) {
    const cells = line.split(',');
    const row = Object.fromEntries(header.map((h, i) => [h, cells[i]?.trim()]));
    const date = parseDate(row.Date);
    const r = ['H', 'D', 'A'].indexOf(row.FTR);
    if (r < 0 || Number.isNaN(date)) { skipped.noResult++; continue; }
    const early = triple(row, ['AvgH', 'AvgD', 'AvgA']) ?? triple(row, ['BbAvH', 'BbAvD', 'BbAvA']);
    if (!early) { skipped.noOdds++; continue; }
    rows.push({
      div, season, date, r, early, home: row.HomeTeam, away: row.AwayTeam,
      closing: triple(row, ['AvgCH', 'AvgCD', 'AvgCA']),
      books: BOOKS.map((b) => triple(row, [`${b}H`, `${b}D`, `${b}A`])).filter(Boolean),
      month: new Date(date).getUTCMonth() + 1,
      week: Math.floor((date / 864e5 + 2) / 7), // weeks run Tuesday to Monday, so a weekend stays together
    });
  }
  return { rows, skipped };
}

export function loadData(dir) {
  if (!existsSync(dir)) throw new Error(`No data in ${dir}. See jackpot/backtest/README.md.`);
  const rows = [];
  const skipped = { noResult: 0, noOdds: 0, duplicate: 0 };
  const seen = new Set();
  const files = readdirSync(dir).filter((f) => /^\d{4}-[A-Z]+\d?\.csv$/.test(f)).sort();
  if (!files.length) throw new Error(`No season files in ${dir}. See jackpot/backtest/README.md.`);
  for (const file of files) {
    const [year, div] = file.replace('.csv', '').split('-');
    if (!DIVISIONS[div]) continue;
    const parsed = parseCsv(readFileSync(join(dir, file), 'latin1').replace(/^ï»¿/, ''), div, Number(year));
    skipped.noResult += parsed.skipped.noResult;
    skipped.noOdds += parsed.skipped.noOdds;
    for (const row of parsed.rows) {
      const key = [row.div, row.date, row.home, row.away].join('|');
      if (seen.has(key)) { skipped.duplicate++; continue; }
      seen.add(key);
      rows.push(row);
    }
  }
  return { rows, skipped, files: files.length };
}

// ---------- uncertainty ----------

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Mean of value(row) with an interval from resampling whole weeks, so linked results stay together. */
export function weekly(rows, value, { reps, seed, level = 0.95 }) {
  const groups = new Map();
  for (const row of rows) {
    const g = groups.get(row.week) ?? [0, 0];
    g[0] += value(row);
    g[1]++;
    groups.set(row.week, g);
  }
  const g = [...groups.values()];
  const random = rng(seed);
  const draws = new Float64Array(reps);
  for (let i = 0; i < reps; i++) {
    let s = 0;
    let n = 0;
    for (let j = 0; j < g.length; j++) {
      const pick = g[Math.floor(random() * g.length)];
      s += pick[0];
      n += pick[1];
    }
    draws[i] = s / n;
  }
  draws.sort();
  const q = (x) => draws[Math.min(reps - 1, Math.floor(x * reps))];
  return { n: rows.length, mean: sum(g.map((x) => x[0])) / rows.length, lo: q((1 - level) / 2), hi: q((1 + level) / 2) };
}

// ---------- adjustments ----------

const season3 = (r) => (r.month >= 7 && r.month <= 10 ? 'early' : r.month >= 11 || r.month === 1 ? 'middle' : 'late');
const all = () => 'all';
const div = (r) => r.div;
const drawBand = (r) => (r.p[1] < 0.27 ? 'low' : r.p[1] < 0.29 ? 'middle' : 'high');
const gap = (r) => (Math.abs(r.p[0] - r.p[2]) < 0.05 ? 'close' : 'clear');

/** The full list tried. Each moves the odds-based percentages by the average miss seen in training. */
export const ADJUSTMENTS = [
  { name: 'Draw, all games', part: 'draw', group: all },
  { name: 'Home side, all games', part: 'home', group: all },
  { name: 'Draw and home, all games', part: 'both', group: all },
  { name: 'Draw, by division', part: 'draw', group: div },
  { name: 'Home side, by division', part: 'home', group: div },
  { name: 'Draw and home, by division', part: 'both', group: div },
  { name: 'Draw, by draw price', part: 'draw', group: drawBand },
  { name: 'Draw and home, by time of season', part: 'both', group: season3 },
  { name: 'Draw and home, by closeness', part: 'both', group: gap },
  { name: 'Sharpen or flatten', part: 'scale' },
];

function shifted(p, d, part) {
  if (part === 'home') {
    const move = (d[0] - d[2]) / 2;
    return [p[0] + move, p[1], p[2] - move];
  }
  if (part === 'draw') {
    const rest = p[0] + p[2];
    return [p[0] - (d[1] * p[0]) / rest, p[1] + d[1], p[2] - (d[1] * p[2]) / rest];
  }
  return p.map((x, i) => x + d[i]);
}

/** Fit on rows of { p, r, ... } and return a function from row to adjusted probabilities. */
export function fit(adjustment, rows) {
  if (adjustment.part === 'scale') {
    const scale = (p, k) => normalise(p.map((x) => x ** k));
    const loss = (k) => mean(rows.map((r) => logLoss(scale(r.p, k), r.r)));
    let lo = 0;
    let hi = 3;
    for (let i = 0; i < 40; i++) {
      const a = lo + (hi - lo) / 3;
      const b = hi - (hi - lo) / 3;
      if (loss(a) < loss(b)) hi = b;
      else lo = a;
    }
    const k = (lo + hi) / 2;
    return Object.assign((r) => scale(r.p, k), { fitted: { exponent: k } });
  }
  const totals = new Map();
  for (const r of rows) {
    const key = adjustment.group(r);
    const t = totals.get(key) ?? { n: 0, d: [0, 0, 0] };
    t.n++;
    r.p.forEach((x, i) => { t.d[i] += (i === r.r ? 1 : 0) - x; });
    totals.set(key, t);
  }
  const shifts = new Map([...totals].map(([k, t]) => [k, t.d.map((x) => x / (t.n + SHRINK))]));
  return Object.assign((r) => {
    const d = shifts.get(adjustment.group(r));
    return d ? normalise(shifted(r.p, d, adjustment.part).map((x) => Math.max(x, 0.01))) : r.p;
  }, { fitted: Object.fromEntries(shifts) });
}

/** Average log-loss gain over the unadjusted odds, leaving out one training season at a time. */
export function crossValidate(adjustment, rows) {
  let gain = 0;
  for (const season of new Set(rows.map((r) => r.season))) {
    const model = fit(adjustment, rows.filter((r) => r.season !== season));
    for (const r of rows) if (r.season === season) gain += logLoss(r.p, r.r) - logLoss(model(r), r.r);
  }
  return gain / rows.length;
}

// ---------- tickets ----------

/** Distribution of the number correct when each pick lands independently. */
export function countDistribution(ps) {
  let d = [1];
  for (const p of ps) {
    const next = new Array(d.length + 1).fill(0);
    d.forEach((x, i) => { next[i] += x * (1 - p); next[i + 1] += x * p; });
    d = next;
  }
  return d;
}

/** Deal each week's games into non-overlapping tickets, repeatedly, and compare counts with the calculation. */
export function tickets(rows, { size, atLeast, deals, reps, seed }) {
  const random = rng(seed);
  const weeks = new Map();
  for (const r of rows) weeks.set(r.week, [...(weeks.get(r.week) ?? []), r]);
  const per = []; // one entry per usable week: tickets dealt, then actual and calculated totals
  const actual = new Array(size + 1).fill(0);
  const expected = new Array(size + 1).fill(0);
  let distinct = 0;
  for (const games of weeks.values()) {
    const n = Math.floor(games.length / size);
    if (!n) continue;
    distinct += n;
    const w = { n: n * deals, hit: atLeast.map(() => 0), calc: atLeast.map(() => 0) };
    for (let k = 0; k < deals; k++) {
      const deck = games.slice();
      for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
      }
      for (let t = 0; t < n; t++) {
        const card = deck.slice(t * size, (t + 1) * size);
        const correct = card.filter((r) => top(r.p) === r.r).length;
        const d = countDistribution(card.map((r) => Math.max(...r.p)));
        actual[correct]++;
        d.forEach((x, i) => { expected[i] += x; });
        atLeast.forEach((a, i) => {
          if (correct >= a) w.hit[i]++;
          w.calc[i] += sum(d.slice(a));
        });
      }
    }
    per.push(w);
  }
  const total = sum(per.map((w) => w.n));
  const draws = atLeast.map(() => []);
  for (let b = 0; b < reps; b++) {
    const s = atLeast.map(() => 0);
    let n = 0;
    for (let j = 0; j < per.length; j++) {
      const w = per[Math.floor(random() * per.length)];
      n += w.n;
      w.hit.forEach((x, i) => { s[i] += x; });
    }
    s.forEach((x, i) => draws[i].push(x / n));
  }
  return {
    distinct, weeks: per.length, deals,
    actual: actual.map((x) => x / total), calculated: expected.map((x) => x / total),
    atLeast: atLeast.map((a, i) => {
      const sorted = draws[i].sort((x, y) => x - y);
      return { correct: a, calculated: sum(per.map((w) => w.calc[i])) / total, actual: sum(per.map((w) => w.hit[i])) / total,
        lo: sorted[Math.floor(0.025 * reps)], hi: sorted[Math.floor(0.975 * reps)] };
    }),
  };
}
