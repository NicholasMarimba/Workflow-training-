import test from 'node:test';
import assert from 'node:assert/strict';
import { brier, fairProbs, favouriteHit, loadCards, logLoss, report, resultIndex, settledRows, validateCard } from './log.mjs';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} is not close to ${b}`);
const card = () => ({
  id: 'test', firstKickoff: '2027-01-02T18:00:00+03:00',
  matches: [
    { n: 1, home: 'A', away: 'B', closing: [2, 3.6, 4], score: '2-1' },
    { n: 2, home: 'C', away: 'D', closing: null, score: '0-0' },
    { n: 3, home: 'E', away: 'F', closing: null, score: 'void' },
    { n: 4, home: 'G', away: 'H', closing: null, score: null },
  ],
  forecasts: [
    { madeAt: '2027-01-01T10:00:00+03:00', rows: [1, 2, 3, 4].map((n) => ({ n, probs: [50, 25, 25], pick: '1' })) },
    { madeAt: '2027-01-02T10:00:00+03:00', rows: [1, 2, 3, 4].map((n) => ({ n, probs: [30, 40, 30], pick: 'X' })) },
  ],
});

test('saved cards are valid', () => assert.ok(loadCards().length > 0));

test('scoring maths', () => {
  near(brier([1 / 3, 1 / 3, 1 / 3], 0), 2 / 3);
  near(brier([0.5, 0.25, 0.25], 0), 0.375);
  near(logLoss([0.5, 0.25, 0.25], 0), Math.log(2));
  near(fairProbs([2.7, 2.7, 2.7])[1], 1 / 3);
  const p = fairProbs([1.5, 4.2, 7]);
  near(p[0] + p[1] + p[2], 1);
  assert.ok(p[0] > (1 / 1.5) / (1 / 1.5 + 1 / 4.2 + 1 / 7), 'power method moves weight to the favourite');
  assert.equal(favouriteHit([0.4, 0.2, 0.4], 2), 0.5);
  assert.deepEqual(['2-1', '10-10', '0-3', 'void', null].map(resultIndex), [0, 1, 2, null, null]);
});

test('unplayed and void matches are not scored', () => {
  const c = card();
  assert.deepEqual(validateCard(c), []);
  assert.deepEqual(settledRows(c, c.forecasts[0]).map((x) => x.hit), [1, 0]);
});

test('a refreshed forecast is scored beside the original', () => {
  const last = report([card()]);
  assert.match(last, /test +1 +3\/4 +2 +1 +1\.0/);
  assert.match(last, /test +2\* +3\/4 +2 +1 +0\.8/);
  assert.match(last, /picks 0 correct, closing favourite 1 correct/);
  assert.match(report([card()], 'first'), /picks 1 correct, closing favourite 1 correct/);
});

test('report works before any score is entered', () => {
  const c = card();
  c.matches.forEach((m) => { m.score = null; });
  assert.match(report([c]), /nothing to score/);
});

test('bad entries are rejected', () => {
  const broken = (change) => { const c = card(); change(c); return validateCard(c).join('\n'); };
  assert.match(broken((c) => { c.matches[0].score = '2:1'; }), /score must be/);
  assert.match(broken((c) => { c.matches[0].closing = [2, 3.4, 40]; }), /closing must be/);
  assert.match(broken((c) => { c.matches[0].scroe = '1-0'; }), /unknown field/);
  assert.match(broken((c) => { c.forecasts[0].rows[0].probs = [50, 50, 50]; }), /adding to about 100/);
  assert.match(broken((c) => { c.forecasts[1].madeAt = '2027-01-03T10:00:00+03:00'; }), /after the first kick-off/);
  assert.match(broken((c) => { c.forecasts[0].rows.pop(); }), /3 rows for 4 matches/);
  assert.match(broken((c) => { c.forecasts[0].rows[0].adj = [2, -1, -1]; }), /adjReason/);
});
