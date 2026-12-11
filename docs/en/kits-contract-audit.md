# Module system contract audit — English summary

> The Chinese page is authoritative and holds the full 36-row table: [kits-contract-audit.md](../zh/kits-contract-audit.md).

## Method

Every promise in `docs/zh/kits-spec-v2.md` and `docs/zh/kits-reconciler-v2.md` was matched
against the implementation. Each row states the promise, where it is implemented, and one of
three states: conforming / non-conforming / not implemented. Rows without a state were not
allowed.

## Result (2026-12-10)

| state | count |
|---|---|
| conforming | 31 |
| non-conforming | 0 |
| partially conforming | 1 (#18: init has no aggregate check of the six ready criteria — since implemented as `kits core-ready`) |
| not implemented (marked in spec) | 0 |

The 2026-12-10 pass fixed 15 rows by aligning the documents with the implementation and
marked the three design promises (requires, container conflict check, hostPath tracing) as
implemented with failing samples. The Chinese page keeps the full history, including which
rows were "document aligned" rather than "implementation changed".

## How to re-run

1. Read both spec documents section by section.
2. For each promise, locate the implementation (`g41.sh`, `develop/reconcile.mjs`, `kits/types.json`).
3. Record the state in the table; do not leave a blank.
4. `node develop/check-types.mjs` and `./g41.sh kits validate` must stay at 0.
