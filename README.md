# diff-speed

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/vanoder/diff-speed/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/vanoder/diff-speed/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

Entry for make.fun's **diff-speed** contest ([make.fun](https://make.fun/bounty/diff-speed-01-run-20261126)): re-implement makefun-diff 1.0.0's exact line-diff rule (byte-for-byte identical output) but compute it much faster.

## Run

```
node main.ts
```

Reads `/input/cases.json` (or `MAKEFUN_INPUT_DIR`), writes `/output/answers.json` (or `MAKEFUN_OUTPUT_DIR`).

## How

- Lines interned to integers once per case → every equality test in the Myers search is `===` on small ints instead of a long string scan.
- jsdiff's per-step `{oldPos, lastComponent}` object allocation replaced with flat `Int32Array` rows: two-row frontier plus a growable node chain read back as the same component list the objects would have formed.
- Patch assembly (context 3, hunk merge ≤6 kept lines, deletions before insertions, `%` for a missing final newline) mirrors the house rule directly.

All 400 randomized fuzz cases match the house baseline byte for byte; the practice set (4 cases, ~4M lines total) runs in ~1.4 s.

## License

MIT. The house reference (vendor/, in the kit) remains make.fun's own, MIT-licensed, derived from jsdiff (BSD-3-Clause).
