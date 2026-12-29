import test from 'node:test';
import assert from 'node:assert/strict';
import { ADJUSTMENTS, MARGIN, countDistribution, crossValidate, fit, parseCsv, parseDate, rng, tickets, weekly } from './lib.mjs';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} is not close to ${b}`);
const total = (xs) => xs.reduce((a, b) => a + b, 0);

/** Games whose results really follow `truth(p)`, while the odds say p. */
function fake(n, truth, seed = 1) {
  const random = rng(seed);
  return Array.from({ length: n }, (_, i) => {
    const h = 0.33 + 0.08 * random();
    const x = 0.26 + 0.04 * random();
    const p = [h, x, 1 - h - x];
    const t = truth(p);
    const u = random();
    return { p, r: u < t[0] ? 0 : u < t[0] + t[1] ? 1 : 2, season: 2005 + (i % 10), week: Math.floor(i / 60), div: 'E0', month: 1 + (i % 12) };
  });
}

test('every margin method sums to 1 and leaves a fair book alone', () => {
  for (const [name, f] of Object.entries(MARGIN)) {
    const p = f([2.5, 3.3, 2.9]);
    near(total(p), 1);
    assert.ok(p[0] > p[2] && p[2] > p[1], name);
    f([2.5, 4, 1 / (1 - 0.4 - 0.25)]).forEach((x, i) => near(x, [0.4, 0.25, 0.35][i], 1e-4));
  }
});

test('season files: both odds formats, both date styles, bad rows skipped', () => {
  near(parseDate('02/01/27'), Date.UTC(2027, 0, 2));
  near(parseDate('02/01/2027'), Date.UTC(2027, 0, 2));
  const old = parseCsv('Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,FTR,BbAvH,BbAvD,BbAvA\r\nE0,13/08/05,A,B,1,1,D,2.5,3.2,2.8\r\n,,,,,,,,,\r\n', 'E0', 2005);
  assert.equal(old.rows.length, 1);
  assert.deepEqual(old.rows[0].early, [2.5, 3.2, 2.8]);
  assert.equal(old.rows[0].closing, null);
  const now = parseCsv('\uFEFFDate,HomeTeam,AwayTeam,FTR,AvgH,AvgD,AvgA,AvgCH,AvgCD,AvgCA\n17/08/2024,A,B,H,2.5,3.2,2.8,2.4,3.2,2.9\n17/08/2024,C,D,,2.5,3.2,2.8,,,\n17/08/2024,E,F,A,2.5,,2.8,,,\n', 'E0', 2024);
  assert.equal(now.rows.length, 1);
  assert.deepEqual(now.rows[0].closing, [2.4, 3.2, 2.9]);
  assert.deepEqual(now.skipped, { noResult: 1, noOdds: 1 });
  const sat = parseCsv('Date,HomeTeam,AwayTeam,FTR,AvgH,AvgD,AvgA\n16/08/2024,A,B,H,2.5,3.2,2.8\n19/08/2024,C,D,H,2.5,3.2,2.8\n20/08/2024,E,F,H,2.5,3.2,2.8\n', 'E0', 2024).rows;
  assert.ok(sat[0].week === sat[1].week && sat[1].week !== sat[2].week, 'Friday to Monday share a week, Tuesday starts the next');
});

test('a planted draw bias is found, and true odds are left nearly alone', () => {
  const biased = fit(ADJUSTMENTS[0], fake(40000, (p) => [p[0] - 0.02, p[1] + 0.04, p[2] - 0.02]));
  near(biased.fitted.all[1], 0.04, 0.01);
  const p = biased({ p: [0.4, 0.27, 0.33] });
  near(total(p), 1);
  near(p[1], 0.31, 0.01);
  const honest = fake(40000, (q) => q, 2);
  assert.ok(Math.abs(fit(ADJUSTMENTS[0], honest).fitted.all[1]) < 0.01);
  for (const a of ADJUSTMENTS) assert.ok(crossValidate(a, honest) < 0.0003, a.name);
  assert.ok(crossValidate(ADJUSTMENTS[0], fake(40000, (q) => [q[0] - 0.02, q[1] + 0.04, q[2] - 0.02])) > 0.002);
});

test('interval covers the true value', () => {
  const w = weekly(fake(20000, (p) => p, 3), (r) => (r.r === 1 ? 1 : 0) - r.p[1], { reps: 1000, seed: 1 });
  assert.ok(w.lo < 0.005 && w.hi > -0.005 && w.lo < w.mean && w.mean < w.hi);
});

test('ticket odds agree with a simulation of independent games', () => {
  near(total(countDistribution([0.4, 0.5, 0.3])), 1);
  near(countDistribution([0.4, 0.5])[2], 0.2);
  const t = tickets(fake(60000, (p) => p, 4), { size: 17, atLeast: [8, 12], deals: 5, reps: 200, seed: 1 });
  near(t.atLeast[0].actual, t.atLeast[0].calculated, 0.02);
  near(t.atLeast[1].actual, t.atLeast[1].calculated, 0.004);
});
