# mbIdFromReqCode splits Archery and Rifle Shooting codes wrongly

**Status:** PARKED (found 2026-12-06 while building the Merit Badges Ready to Award audit)

## Problem
`mbIdFromReqCode` in `next-app/src/lib/scout-detail.ts` splits on the LAST dash, assuming requirement
codes never hold a dash. Archery (5a-a … 5a-f, 6 codes) and Rifle Shooting (4 codes) do, so
`archery-5a-a` resolves to the badge id `archery-5a`, which doesn't exist. Those requirement rows drop
out of whatever reads them through this helper.

Users: `scout-detail.ts` and `(public)/scouts/[id]/page.tsx` (the scout page's merit badge progress).

## Fix
Do what the `mb_progress` view and `audits/checks/mb-ready-to-award.ts` (`catalogMbId`) do: take the
longest catalog badge id that is a dash-prefix of the code. The helper needs the catalog ids passed in.

## Test Plan
- Scout page: a scout with `archery-5a-a` shows it under Archery.
- Unit: `archery-5a-a` → archery, `first-aid-1b` → first-aid, `small-boat-sailing-2` → small-boat-sailing.

## Implementation Steps
TBD
