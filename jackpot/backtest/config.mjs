// Every choice that could bias the backtest, fixed and committed before any results were downloaded.

// The 2 January 2027 card had top picks of 36% to 42%, published as whole percentages.
// A match is "evenly matched" if its likeliest result, from pre-match odds only, falls in this range.
export const EVEN = [0.355, 0.425];
export const WIDER = [[0.33, 0.40], [0.33, 0.45], [0.33, 0.50]]; // sensitivity checks

// Adjustments are fitted on the earlier seasons and judged on the later ones.
export const TRAIN = [2005, 2018]; // seasons starting in these years, inclusive
export const TEST = [2019, 2026];

export const DIVISIONS = {
  E0: 'England 1', E1: 'England 2', E2: 'England 3', E3: 'England 4', EC: 'England 5',
  SC0: 'Scotland 1', SC1: 'Scotland 2', SC2: 'Scotland 3', SC3: 'Scotland 4',
  D1: 'Germany 1', D2: 'Germany 2', I1: 'Italy 1', I2: 'Italy 2', SP1: 'Spain 1', SP2: 'Spain 2',
  F1: 'France 1', F2: 'France 2', N1: 'Netherlands 1', B1: 'Belgium 1', P1: 'Portugal 1', T1: 'Turkey 1', G1: 'Greece 1',
};
// Countries on the 2 January card.
export const CARD_DIVISIONS = ['E0', 'E1', 'E2', 'E3', 'EC', 'SC0', 'SC1', 'SC2', 'SC3', 'SP1', 'SP2', 'F1', 'F2', 'P1'];

export const TICKET = 17;
export const BONUS = 12;
export const SHRINK = 2000; // a group's fitted shift is multiplied by n / (n + SHRINK)
export const REPS = 10000;
export const SEED = 20270102;

// Decision rule: recommend an adjustment only if the one that scores best in cross-validation on the training
// seasons also lowers log loss on the test seasons, with a 95% interval clear of zero, on earlier AND closing odds.
