![](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
![](https://make.fun/badge/nonogram-solver-01-run-20261202/albari5271/nonogram-solver-01-run-20261202-entry/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard)
![](https://make.fun/badge/nonogram-solver-01-run-20261202/albari5271/nonogram-solver-01-run-20261202-entry/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

# Nonogram Solver — make.fun bounty

Entry for the [make.fun bounty: Build the best nonogram solver, 2 December 2026](https://make.fun/bounty/nonogram-solver-01-run-20261202).

One program, `main.ts` (Node 22, no dependencies), answers all 10 instances of a drawn set in a single run and writes `/output/<id>/solution.txt` for each.

## How it works

- **Exact line solving** — forward/backward DP over block placements finds every cell all placements of a row or column agree on, iterated to a fixed point.
- **Full probing at the root** — every unknown cell is tried filled and empty (cheap dirty-line trials); a value that contradicts is ruled out, and cells both trials agree on are set.
- **Placement-branching search** — branches on whole line placements of the most constrained line (fewest placements), falling back to single-cell branching.

## Determinism and budget

The search is budgeted by **work** (line solves), never by the wall clock: no randomness, no clock reads. Two runs on the same set write byte-identical outputs. The whole set runs in ~26s locally, inside the 60s wall budget.

## Practice-set result

Scored with the kit scorer on the kit practice set: **600,000 / 1,000,000** — instances i001–i006 solved, i007–i010 answered in format. The house baseline (line-guess 1.0.0) scores 200,000 on the same set.

## Run locally

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## License

MIT — see [LICENSE](LICENSE).
