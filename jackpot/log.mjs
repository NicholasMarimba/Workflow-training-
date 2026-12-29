// Jackpot results log. Usage:
//   node jackpot/log.mjs check                         validate every card file
//   node jackpot/log.mjs report [--forecast first]     score settled matches (default: latest forecast per card)
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CARDS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'cards');
const OUTCOMES = ['1', 'X', '2'];
const MATCH_KEYS = new Set(['n', 'home', 'away', 'closing', 'score']);
const ROW_KEYS = new Set(['n', 'probs', 'pick', 'lowConfidence', 'adj', 'adjReason']);
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

/** Remove the bookmaker margin with the power method: find k where sum((1/odds)^k) = 1. */
export function fairProbs(odds) {
  const q = odds.map((o) => 1 / o);
  let lo = 0.5;
  let hi = 5;
  for (let i = 0; i < 100; i++) {
    const k = (lo + hi) / 2;
    if (sum(q.map((x) => x ** k)) > 1) lo = k;
    else hi = k;
  }
  return normalise(q.map((x) => x ** lo));
}

export function normalise(p) {
  const total = sum(p);
  return p.map((x) => x / total);
}

/** Index of the 90-minute result (0 home, 1 draw, 2 away), or null if unplayed or void. */
export function resultIndex(score) {
  if (score === null || score === 'void') return null;
  const [home, away] = score.split('-').map(Number);
  return home > away ? 0 : home === away ? 1 : 2;
}

export const brier = (p, r) => sum(p.map((x, i) => (x - (i === r ? 1 : 0)) ** 2));
export const logLoss = (p, r) => -Math.log(Math.max(p[r], 1e-12));

/** 1 if the likeliest outcome landed; a tie for favourite shares the credit. */
export function favouriteHit(p, r) {
  const top = Math.max(...p);
  const tied = p.map((x, i) => (top - x < 1e-9 ? i : -1)).filter((i) => i >= 0);
  return tied.includes(r) ? 1 / tied.length : 0;
}

const isTriple = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);

export function validateCard(card) {
  const errors = [];
  const need = (ok, message) => { if (!ok) errors.push(message); };
  if (!card || !Array.isArray(card.matches) || !Array.isArray(card.forecasts)) {
    return ['needs "matches" and "forecasts" lists'];
  }
  const kickoff = Date.parse(card.firstKickoff);
  need(typeof card.id === 'string' && card.id !== '', 'needs an "id"');
  need(Number.isFinite(kickoff), '"firstKickoff" must be an ISO date-time');
  need(card.matches.length > 0, 'has no matches');

  card.matches.forEach((m, i) => {
    const at = `match ${m.n}`;
    need(m.n === i + 1, `${at}: expected number ${i + 1}`);
    need(m.home && m.away, `${at}: needs home and away`);
    for (const key of Object.keys(m)) need(MATCH_KEYS.has(key), `${at}: unknown field "${key}"`);
    need(m.score === null || m.score === 'void' || (typeof m.score === 'string' && /^\d{1,2}-\d{1,2}$/.test(m.score)),
      `${at}: score must be null, "void" or like "2-1"`);
    if (m.closing !== null) {
      const total = isTriple(m.closing) && m.closing.every((o) => o > 1) ? sum(m.closing.map((o) => 1 / o)) : NaN;
      need(total >= 1 && total <= 1.25,
        `${at}: closing must be null or [1, X, 2] decimal odds from one bookmaker (sum of 1/odds between 1.00 and 1.25)`);
    }
  });

  need(card.forecasts.length > 0, 'has no forecasts');
  let previous = -Infinity;
  card.forecasts.forEach((f, i) => {
    const name = `forecast ${i + 1}`;
    const made = Date.parse(f.madeAt);
    need(Number.isFinite(made), `${name}: "madeAt" must be an ISO date-time`);
    need(!(made >= kickoff), `${name}: made after the first kick-off`);
    need(!(made <= previous), `${name}: must be later than the one before it`);
    previous = made;
    if (!Array.isArray(f.rows)) return void errors.push(`${name}: needs "rows"`);
    need(f.rows.length === card.matches.length, `${name}: has ${f.rows.length} rows for ${card.matches.length} matches`);
    f.rows.forEach((row, j) => {
      const at = `${name}, match ${row.n}`;
      need(row.n === j + 1, `${at}: expected number ${j + 1}`);
      for (const key of Object.keys(row)) need(ROW_KEYS.has(key), `${at}: unknown field "${key}"`);
      if (row.probs === null) return need(row.pick === null, `${at}: no probabilities, so pick must be null`);
      need(isTriple(row.probs) && row.probs.every((p) => p > 0) && Math.abs(sum(row.probs) - 100) <= 2,
        `${at}: probs must be three percentages adding to about 100`);
      need(OUTCOMES.includes(row.pick), `${at}: pick must be "1", "X" or "2"`);
      if (row.adj !== undefined) {
        need(isTriple(row.adj) && Math.abs(sum(row.adj)) < 1e-6 && Boolean(row.adjReason),
          `${at}: adj must be three percentage-point changes adding to 0, with an adjReason`);
      }
    });
  });
  return errors;
}

export function loadCards(dir = CARDS_DIR) {
  const ids = new Set();
  return readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((file) => {
    let card;
    try {
      card = JSON.parse(readFileSync(join(dir, file), 'utf8').replace(/^\uFEFF/, ''));
    } catch (e) {
      throw new Error(`${file}: ${e.message}`);
    }
    const errors = validateCard(card);
    if (ids.has(card?.id)) errors.push(`duplicate id "${card.id}"`);
    ids.add(card?.id);
    if (errors.length) throw new Error(errors.map((e) => `${file}: ${e}`).join('\n'));
    return card;
  });
}

/** One record per played match that has a probability in this forecast. */
export function settledRows(card, forecast) {
  return card.matches.flatMap((m, i) => {
    const row = forecast.rows[i];
    const r = resultIndex(m.score);
    if (r === null || row.probs === null) return [];
    const p = normalise(row.probs);
    const pick = OUTCOMES.indexOf(row.pick);
    return [{ p, r, pickProb: p[pick], hit: pick === r ? 1 : 0, adjusted: Boolean(row.adj?.some((x) => x !== 0)),
      closing: m.closing && fairProbs(m.closing) }];
  });
}

const pct = (x) => `${(100 * x).toFixed(1)}%`;
const mean = (xs) => sum(xs) / xs.length;

function table(header, rows) {
  const all = [header, ...rows].map((r) => r.map(String));
  const widths = header.map((_, i) => Math.max(...all.map((r) => r[i].length)));
  const line = (r) => r.map((c, i) => (i ? c.padStart(widths[i]) : c.padEnd(widths[i]))).join('  ').trimEnd();
  return [line(all[0]), widths.map((w) => '-'.repeat(w)).join('  '), ...all.slice(1).map(line)].join('\n');
}

function calibration(pairs, width) {
  const bands = new Map();
  for (const [p, hit] of pairs) {
    const lo = Math.floor((p * 100 + 1e-9) / width) * width;
    bands.set(lo, [...(bands.get(lo) ?? []), [p, hit]]);
  }
  return table(['Stated', 'Count', 'Average stated', 'Landed', 'Actual'],
    [...bands].sort((a, b) => a[0] - b[0]).map(([lo, xs]) => {
      const hits = sum(xs.map((x) => x[1]));
      return [`${lo}-${lo + width}%`, xs.length, pct(mean(xs.map((x) => x[0]))), hits, pct(hits / xs.length)];
    }));
}

export function report(cards, which = 'last') {
  const out = [];
  const pooled = [];
  const perCard = [];
  for (const card of cards) {
    const chosen = which === 'first' ? 0 : card.forecasts.length - 1;
    const played = card.matches.filter((m) => m.score !== null).length;
    card.forecasts.forEach((f, i) => {
      const rows = settledRows(card, f);
      if (i === chosen) pooled.push(...rows);
      perCard.push([card.id, `${i + 1}${i === chosen ? '*' : ''}`, `${played}/${card.matches.length}`, rows.length,
        rows.length ? sum(rows.map((x) => x.hit)) : '-',
        rows.length ? sum(rows.map((x) => x.pickProb)).toFixed(1) : '-',
        rows.length ? mean(rows.map((x) => brier(x.p, x.r))).toFixed(3) : '-']);
    });
  }
  out.push(table(['Card', 'Forecast', 'Settled', 'Scored', 'Correct', 'Expected', 'Brier'], perCard),
    '* used in the totals below');
  if (!pooled.length) return [...out, '', 'No scores entered yet, so there is nothing to score.'].join('\n');

  const n = pooled.length;
  const expected = sum(pooled.map((x) => x.pickProb));
  const spread = 2 * Math.sqrt(sum(pooled.map((x) => x.pickProb * (1 - x.pickProb))));
  out.push('', `PICKS: ${sum(pooled.map((x) => x.hit))} correct of ${n}. Expected ${expected.toFixed(1)}; ` +
    `luck alone usually gives ${Math.max(0, expected - spread).toFixed(1)} to ${Math.min(n, expected + spread).toFixed(1)}.`,
  '', 'CALIBRATION OF PICKS', calibration(pooled.map((x) => [x.pickProb, x.hit]), 5),
  '', 'CALIBRATION OF ALL 1/X/2 PROBABILITIES',
  calibration(pooled.flatMap((x) => x.p.map((p, i) => [p, i === x.r ? 1 : 0])), 10));

  const scores = (label, rows, get) => [label, rows.length,
    mean(rows.map((x) => brier(get(x), x.r))).toFixed(3), mean(rows.map((x) => logLoss(get(x), x.r))).toFixed(3)];
  const lines = [scores('Forecast', pooled, (x) => x.p), scores('Even thirds (no skill)', pooled, () => [1 / 3, 1 / 3, 1 / 3])];
  const priced = pooled.filter((x) => x.closing);
  if (priced.length) {
    lines.push(scores('Forecast, matches with closing odds', priced, (x) => x.p),
      scores('Closing odds, same matches', priced, (x) => x.closing));
  }
  out.push('', 'ACCURACY (lower is better)', table(['', 'Matches', 'Brier', 'Log loss'], lines));

  out.push('', 'AGAINST THE FAVOURITE');
  if (priced.length) {
    const fav = sum(priced.map((x) => favouriteHit(x.closing, x.r)));
    out.push(`On ${priced.length} matches with closing odds: picks ${sum(priced.map((x) => x.hit))} correct, ` +
      `closing favourite ${Number(fav.toFixed(2))} correct.`);
  } else out.push('No closing odds entered yet.');
  const adjusted = pooled.filter((x) => x.adjusted).length;
  out.push(adjusted ? `${adjusted} of ${n} forecasts included an adjustment to the market odds.`
    : 'No forecast adjusts the market odds, so any gap reflects odds moving or differing between bookmakers, not skill.');
  if (n < 370) {
    out.push('', `SAMPLE: ${n} matches is too few to judge. It takes about 370 (22 cards of 17) for a 5-point error in the picks to stand out from luck.`);
  }
  return out.join('\n');
}

function main([command, ...args]) {
  const usage = 'Usage: node jackpot/log.mjs check | report [--forecast first|last]';
  const which = args.length === 0 ? 'last' : args[0] === '--forecast' && args.length === 2 ? args[1] : null;
  if (command === 'check' && args.length === 0) {
    const cards = loadCards();
    console.log(`${cards.length} card file(s) valid.`);
  } else if (command === 'report' && ['first', 'last'].includes(which)) {
    console.log(report(loadCards(), which));
  } else {
    throw new Error(usage);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
