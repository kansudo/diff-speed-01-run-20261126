# diff-speed-01-run-20261126

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/kansudo/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/kansudo/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0: a line diff of two texts that returns byte-identical patches. Every distinct line is hashed once to an integer id, so the Myers greedy search compares integers on Int32Array V-vectors instead of strings and heap objects; each distance's V-vector is kept as a snapshot, and the edit script is recovered by walking those snapshots back from the end with the reference's own tie-break (deletion wins ties, no move past either text's end, no edge-diagonal pruning). On the kit's practice set it matches the expected answers exactly on all 4 cases and runs in about 1.2 s for the set, against the house baseline at about 2.7 s.

## Run it

```sh
node main.ts
```

It reads `/input/cases.json` (or `$MAKEFUN_INPUT_DIR`) and writes `/output/answers.json` (or `$MAKEFUN_OUTPUT_DIR`), one answer per case, in order.
