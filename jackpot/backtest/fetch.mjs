// Download season files from football-data.co.uk for private use. Usage: node jackpot/backtest/fetch.mjs
// One request at a time with a pause. Finished seasons already on disk are not downloaded again.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { DIVISIONS, TEST, TRAIN } from './config.mjs';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'data');
mkdirSync(dir, { recursive: true });
const two = (y) => String(y % 100).padStart(2, '0');
let failed = 0;
for (let year = TRAIN[0]; year <= TEST[1]; year++) {
  for (const div of Object.keys(DIVISIONS)) {
    const file = join(dir, `${year}-${div}.csv`);
    if (existsSync(file) && year < TEST[1]) continue;
    const url = `https://www.football-data.co.uk/mmz4281/${two(year)}${two(year + 1)}/${div}.csv`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = Buffer.from(await res.arrayBuffer());
      if (!body.subarray(0, 200).toString('latin1').includes('Div')) throw new Error('not a season file');
      writeFileSync(file, body);
    } catch (e) {
      failed++;
      console.error(`${url}: ${e.message}${e.cause ? ` (${e.cause.message})` : ''}`);
      if (failed >= 5) { console.error('Stopping after 5 failures.'); process.exit(1); }
    }
    await pause(500);
  }
  console.log(`${year}/${two(year + 1)} done`);
}
process.exitCode = failed ? 1 : 0;
