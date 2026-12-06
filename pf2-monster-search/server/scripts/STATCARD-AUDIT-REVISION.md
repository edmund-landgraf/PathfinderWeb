# Catalog audit revision (December 2026)

Baseline: 29,646 canonical records, 14 hard failures and 111 review records. This revision captures 124 of the 125 reported identities as fixtures through the connected catalog. Monster 8989 was reported locally as Shivver but the connected catalog returns Yig's Faithful; that record is not treated as fixed. Bone Ship 4703 and Naval Crew 4710 were retrieved but the originally flagged dice were absent from the connected source. Recheck these three against the local database.

13 formerly empty records have missing source combat mechanics; do not invent them. Preserve source descriptions and show a notice, retaining a review finding. The unknown-level Giant Spider retains existing stats and an explicit unknown-level header. The two originally empty text records and Crimson Queen Sniper also remain review findings. Referenced NPC/weak/elite statistics require verified identity and base records; automatic inheritance is not implemented in this revision.

Creature peer sections containing mechanics now appear after the base block under explicit supplemental headings. They are not merged into base combat statistics. Equipment uses full RawHtml/RawText when RawMD is absent and retains flattened family headings, source attribution, activation names and rules. When source action glyphs or individual tier levels are absent, do not synthesize them. Counter Performance and Unblinking Flame Emblem retain their actual action costs.

Run from pf2-monster-search:
    npm --prefix client run test:statcard
    node server/scripts/audit-statcard-catalog.mjs --capture-flagged "$env:TEMP\pf2-statcard-flagged-sources.json" --capture-ids "monster:4703,monster:4710,monster:8989"
    npm --prefix client run build

The optional source capture contains catalog source rows, not artwork or SQL credentials. It includes explicitly selected IDs even if the audit does not flag them; upload this file and the standard audit report for the next pass. Do not commit generated reports. A completed audit with source-gap reviews may exit 2; actual renderer or coverage failures exit 1. No SQL mutations or GitHub Actions.
