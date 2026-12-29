// Backtest the jackpot method on past seasons. Usage: node jackpot/backtest/run.mjs [data-folder]
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brier, logLoss } from '../log.mjs';
import * as cfg from './config.mjs';
import { ADJUSTMENTS, MARGIN, crossValidate, fit, loadData, mean, tickets, top, weekly } from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const { rows: raw, skipped, files } = loadData(process.argv[2] ?? join(here, 'data'));
const boot = { reps: cfg.REPS, seed: cfg.SEED };
const within = (x, [lo, hi]) => x >= lo && x < hi;
const seasons = ([a, b]) => (r) => r.season >= a && r.season <= b;
const priced = (rows, method, field) => rows.filter((r) => r[field]).map((r) => ({ ...r, p: MARGIN[method](r[field]) }));
const actual = (i) => (r) => (r.r === i ? 1 : 0);
const pickProb = (r) => Math.max(...r.p);
const pickHit = (r) => (top(r.p) === r.r ? 1 : 0);

// Games are always selected on the earlier odds, because a jackpot is set before closing odds exist.
const base = priced(raw, 'power', 'early');
const even = base.filter((r) => within(pickProb(r), cfg.EVEN));
const train = even.filter(seasons(cfg.TRAIN));
const test = even.filter(seasons(cfg.TEST));
const reprice = (rows, method, field) => priced(rows, method, field);

/** Stated against actual, for picks and for each result. miss = actual minus stated. */
function summary(rows) {
  const line = (said, did) => {
    const miss = weekly(rows, (r) => did(r) - said(r), boot);
    return { stated: mean(rows.map(said)), actual: mean(rows.map(did)), miss: miss.mean, lo: miss.lo, hi: miss.hi };
  };
  return {
    n: rows.length,
    pick: line(pickProb, pickHit),
    home: line((r) => r.p[0], actual(0)),
    draw: line((r) => r.p[1], actual(1)),
    away: line((r) => r.p[2], actual(2)),
    brier: mean(rows.map((r) => brier(r.p, r.r))),
    logLoss: mean(rows.map((r) => logLoss(r.p, r.r))),
  };
}

function bands(rows, said, did, width) {
  const groups = new Map();
  for (const r of rows) {
    const k = Math.floor(said(r) / width + 1e-9);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups].sort((a, b) => a[0] - b[0]).filter(([, g]) => g.length >= 200).map(([k, g]) => {
    const w = weekly(g, did, { ...boot, reps: 2000 });
    return { from: k * width, n: g.length, stated: mean(g.map(said)), actual: w.mean, lo: w.lo, hi: w.hi };
  });
}

const out = {
  data: { files, matches: raw.length, skipped, evenTrain: train.length, evenTest: test.length,
    testWithClosing: test.filter((r) => r.closing).length, firstTest: new Date(Math.min(...test.map((r) => r.date))),
    lastTest: new Date(Math.max(...test.map((r) => r.date))), evenShare: even.length / base.length },
  rules: { even: cfg.EVEN, train: cfg.TRAIN, test: cfg.TEST, adjustmentsTried: ADJUSTMENTS.length, marginMethods: Object.keys(MARGIN) },
};

const withClosing = test.filter((r) => r.closing);
out.calibration = {
  trainEarlier: summary(train),
  testEarlier: summary(test),
  sameGamesEarlier: summary(withClosing),
  sameGamesClosing: summary(reprice(withClosing, 'power', 'closing')),
};
out.bands = {
  pick: bands(test, pickProb, pickHit, 0.01),
  draw: bands(test, (r) => r.p[1], actual(1), 0.01),
};

out.margin = Object.keys(MARGIN).map((method) => {
  const row = { method };
  for (const [name, rows, field] of [['trainEarlier', train, 'early'], ['testEarlier', test, 'early'], ['testClosing', test, 'closing']]) {
    row[name] = summary(reprice(rows, method, field));
  }
  return row;
});
// The live method removes the margin per bookmaker and then averages; the main test uses the published average odds.
const perBook = test.filter((r) => r.books.length >= 2);
out.perBookmaker = {
  averageOdds: summary(perBook),
  eachThenAveraged: summary(perBook.map((r) => {
    const ps = r.books.map(MARGIN.power);
    return { ...r, p: [0, 1, 2].map((i) => mean(ps.map((p) => p[i]))) };
  })),
};

out.drawBySeason = [...new Set(even.map((r) => r.season))].sort().map((season) => {
  const g = even.filter((r) => r.season === season);
  return { season, ...summary(g).draw, n: g.length };
});
out.drawByDivision = Object.keys(cfg.DIVISIONS).map((div) => {
  const [a, b] = [train, test].map((rows) => rows.filter((r) => r.div === div));
  return { division: cfg.DIVISIONS[div], train: a.length ? { n: a.length, ...summary(a).draw } : null,
    test: b.length ? { n: b.length, ...summary(b).draw } : null };
});

// Adjustments: choose on training seasons by cross-validation, then judge on the test seasons.
const closingTest = reprice(test, 'power', 'closing');
out.adjustments = ADJUSTMENTS.map((a) => {
  const model = fit(a, train);
  const judge = (rows, level) => weekly(rows, (r) => logLoss(r.p, r.r) - logLoss(model(r), r.r), { ...boot, level });
  const changed = test.filter((r) => top(model(r)) !== top(r.p));
  const double = (p) => { const low = p.indexOf(Math.min(...p)); return (r) => (r.r === low ? 0 : 1); };
  const doubleGain = weekly(test, (r) => double(model(r))(r) - double(r.p)(r), boot);
  const pickGain = weekly(test, (r) => (top(model(r)) === r.r ? 1 : 0) - pickHit(r), boot);
  return { name: a.name, fitted: model.fitted, trainGain: crossValidate(a, train), testEarlier: judge(test, 0.95),
    testEarlierAllTried: judge(test, 1 - 0.05 / ADJUSTMENTS.length), testClosing: judge(closingTest, 0.95),
    picksChanged: changed.length, drawPicks: test.filter((r) => top(model(r)) === 1).length,
    extraCorrectPer17: { mean: 17 * pickGain.mean, lo: 17 * pickGain.lo, hi: 17 * pickGain.hi },
    doublesPer100: { mean: 100 * doubleGain.mean, lo: 100 * doubleGain.lo, hi: 100 * doubleGain.hi } };
});
const best = out.adjustments.reduce((a, b) => (b.trainGain > a.trainGain ? b : a));
out.decision = {
  chosenOnTraining: best.trainGain > 0 ? best.name : 'none',
  recommend: best.trainGain > 0 && best.testEarlier.lo > 0 && best.testClosing.lo > 0,
};

// Added after the first run, so exploratory: what waiting for closing odds is worth on the same games.
const pairs = withClosing.map((r) => ({ ...r, late: MARGIN.power(r.closing) }));
const paired = (f) => { const w = weekly(pairs, f, boot); return { mean: w.mean, lo: w.lo, hi: w.hi }; };
out.closingVersusEarlier = {
  n: pairs.length,
  pickRate: paired((r) => (top(r.late) === r.r ? 1 : 0) - pickHit(r)),
  logLossGain: paired((r) => logLoss(r.p, r.r) - logLoss(r.late, r.r)),
  picksChanged: pairs.filter((r) => top(r.late) !== top(r.p)).length / pairs.length,
};

// Simple rules people use, for scale.
const rule = (f) => { const w = weekly(test, f, boot); return { rate: w.mean, lo: w.lo, hi: w.hi }; };
out.simpleRules = { favourite: rule(pickHit), alwaysHome: rule(actual(0)), alwaysDraw: rule(actual(1)), alwaysAway: rule(actual(2)) };
const clear = test.filter((r) => { const s = [...r.p].sort((a, b) => b - a); return s[0] - s[1] < 0.02; });
out.nearTies = { n: clear.length, ...summary(clear).pick };
out.doubles = [['12', 1], ['1X', 2], ['X2', 0]].map(([name, miss]) => ({ name, stated: mean(test.map((r) => 1 - r.p[miss])), actual: mean(test.map((r) => (r.r === miss ? 0 : 1))) }));

out.sensitivity = [
  ['Countries on the 2 January card', test.filter((r) => cfg.CARD_DIVISIONS.includes(r.div))],
  ['Without 2019/20 and 2020/21 (empty stadiums)', test.filter((r) => r.season > 2020)],
  ...cfg.WIDER.map((range) => [`Top pick ${range[0] * 100}% to ${range[1] * 100}%`,
    base.filter((r) => seasons(cfg.TEST)(r) && within(pickProb(r), range))]),
  ['Every match', base.filter(seasons(cfg.TEST))],
].map(([name, rows]) => { const s = summary(rows); return { name, n: s.n, pick: s.pick, draw: s.draw }; });

const deal = { size: cfg.TICKET, atLeast: [8, 9, 10, 11, 12, 13], deals: 200, reps: 2000, seed: cfg.SEED };
out.tickets = { test: tickets(test, deal), allSeasons: tickets(even, deal) };

writeFileSync(join(here, 'results.json'), `${JSON.stringify(out, (k, v) => (typeof v === 'number' ? Number(v.toPrecision(6)) : v), 1)}\n`);

const pp = (x) => `${x >= 0 ? '+' : ''}${(100 * x).toFixed(2)}`;
const show = (label, s) => console.log(`${label.padEnd(46)} n=${String(s.n).padStart(6)}  ` +
  ['pick', 'draw'].map((k) => `${k} ${(100 * s[k].stated).toFixed(1)}% -> ${(100 * s[k].actual).toFixed(1)}% (miss ${pp(s[k].miss)}, ${pp(s[k].lo)} to ${pp(s[k].hi)})`).join('  '));
console.log(JSON.stringify(out.data));
console.log('\nSTATED -> ACTUAL, percentage points, 95% interval');
Object.entries(out.calibration).forEach(([k, s]) => show(k, s));
out.margin.forEach((m) => { show(`${m.method}, earlier odds`, m.testEarlier); show(`${m.method}, closing odds`, m.testClosing); });
Object.entries(out.perBookmaker).forEach(([k, s]) => show(k, s));
out.sensitivity.forEach((s) => show(s.name, s));
console.log('\nADJUSTMENTS, log-loss gain x1000 (positive is better)');
for (const a of out.adjustments) {
  const f = (w) => `${(1000 * w.mean).toFixed(3)} (${(1000 * w.lo).toFixed(3)} to ${(1000 * w.hi).toFixed(3)})`;
  console.log(`${a.name.padEnd(34)} training ${(1000 * a.trainGain).toFixed(3)}  test ${f(a.testEarlier)}  closing ${f(a.testClosing)}  picks changed ${a.picksChanged}`);
}
console.log(out.decision, out.closingVersusEarlier);
console.log('\nTICKETS');
for (const [k, t] of Object.entries(out.tickets)) {
  console.log(k, `${t.distinct} separate tickets over ${t.weeks} weeks`);
  t.atLeast.forEach((x) => console.log(`  ${x.correct}+  calculated ${(100 * x.calculated).toFixed(2)}%  actual ${(100 * x.actual).toFixed(2)}% (${(100 * x.lo).toFixed(2)} to ${(100 * x.hi).toFixed(2)})`));
}
