# Full PF2 stat-card audit

Run locally; no GitHub Actions, artwork, browser, or public API calls. The audit uses the server's existing SQL connection settings and read-only SELECT queries. It checks canonical PF2 monsters/NPCs, equipment, spells and feats, not custom/homebrew rows or Starfinder creatures. No database changes are made. Set SQL connection settings as you normally do for the server.

From the pf2-monster-search directory:

```powershell
node server/scripts/audit-statcard-catalog.mjs --fixtures
node server/scripts/audit-statcard-catalog.mjs
```

The full run enumerates the actual IDs, then fetches detail rows in bounded batches using the existing schema and joins. It renders both creature model paths, SVG cards for all four types, and HTML spell/feat cards. The report counts every enumerated record, render exceptions, missing model content, headers, damage dice lost in rendering, mismatched source dice/heightening/action/outcome candidates, and source gaps. Automated checks do not prove complete rules fidelity or visual layout. Source-derived heuristic findings are marked review, not asserted defects; e.g. alternate variants, malformed source, and optional reference material may legitimately differ.

Default report: `%TEMP%\pf2-statcard-catalog-audit.json` (fixture report has a distinct name). Use `--out path`, `--batch 200`, or `--type monster|item|spell|feat` for a targeted rerun. `--fixture-file path` accepts an array of typed records. Exit codes: 0 no flagged records, 1 rendering/coverage failure or incomplete run, 2 review findings only. A partial report is written on database/query failures; check complete and expected/checked counts, not merely exit status. Reports list IDs and issue details rather than dumping the whole database.

Run the normal local tests with `npm --prefix client run test:statcard` before and after fixes. The JSON report is intended to support focused follow-up fixtures and regression tests.
