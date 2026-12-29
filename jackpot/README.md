# Jackpot results log

Records each jackpot card's probabilities, picks, closing odds and scores, then checks whether the probabilities hold up. Needs Node.js 20 or later and nothing else.

```powershell
node jackpot/log.mjs check                      # validate every card
node jackpot/log.mjs report                     # score the latest forecast for each card
node jackpot/log.mjs report --forecast first    # score the original forecasts instead
node --test jackpot/log.test.mjs
```

## Add a card

Copy the newest file in `cards/`, name it `YYYY-MM-DD-<jackpot>.json`, and replace the contents before the first kick-off. Set every `closing` and `score` to `null`. `probs` are percentages in 1, X, 2 order. If a match has no estimate, set both `probs` and `pick` to `null`.

If you change a probability from what the odds imply, record it in that row as `"adj": [2, -1, -1], "adjReason": "..."`, in percentage points. `probs` holds the figures after the change.

## Refresh a forecast

Add another entry to the end of `forecasts` with its own `madeAt`. Leave the earlier one alone. The report scores both, and forecasts dated after the first kick-off are rejected.

## Enter results

For each match, set `closing` to the last `[1, X, 2]` decimal odds before that match kicks off, all from one bookmaker, and name the source in `closingSource`. Set `score` to the 90-minute score, such as `"2-1"`, or `"void"` if it was not played. Leave anything you don't know as `null`.

## Read the report

- **Calibration** is the main test: picks given about 40% should land about 40% of the time.
- **Brier and log loss** score the full 1/X/2 forecast, and lower is better. Always saying one third each gives 0.667 and 1.099.
- **Against the favourite** compares the picks with the closing favourite. Forecasts taken straight from bookmaker odds nearly always pick the favourite, so this says little until cards include adjustments.
- One card of 17 matches proves nothing. A 5-point error in the picks takes about 370 matches, or 22 cards, to stand out from luck.

## Backtest

[`backtest/`](backtest/README.md) checks the method on past seasons. Its data and results are separate from the card log.
