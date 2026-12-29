# Jackpot method backtest

Tests the method used on the cards (bookmaker odds, margin removed, pick the likeliest result) on past games as evenly matched as a jackpot's. It is separate from the live card log. Needs Node.js 22.21 or later and nothing else.

```powershell
node jackpot/backtest/fetch.mjs      # download season files, about 10 minutes the first time
node jackpot/backtest/run.mjs        # print the results and rewrite results.json, about a minute
node --test jackpot/backtest/backtest.test.mjs
```

Behind a proxy, set `$env:NODE_USE_ENV_PROXY = "1"` first.

## Result, December 2026

No adjustment to the picks is justified. Over 17,128 games from July 2019 to December 2026, picks given 39.2% landed 39.3%. Draws landed about 1 point more often than the odds said, which is too little to make a draw the best pick but does make 12 doubles about 1 point weaker than calculated. Of the 17-match tickets, 0.82% had 12 or more correct against 0.87% calculated.

## Rules fixed before seeing any data

`config.mjs` was committed before the download. It holds the "evenly matched" range (likeliest result from 35.5% to 42.5%, taken from the 2 January 2027 card), the split between seasons used for fitting (2005/06 to 2018/19) and judging (2019/20 on), and the decision rule. `lib.mjs` lists all ten adjustments tried. The comparison of closing with earlier odds was added after the first run, so treat it as exploratory.

## Data

Season files come from [football-data.co.uk](https://www.football-data.co.uk/data.php), whose terms limit them to private individuals and rule out commercial or data-training products. They are downloaded to `data/`, which git ignores. Don't commit them or reuse them in a commercial product.

Its earlier odds are collected on Friday afternoons for weekend games and Tuesday afternoons for midweek games. Average closing odds exist from 2019/20.
