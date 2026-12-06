# Merit badge award follow-ups

**Status:** QUEUED (Patrick, 2026-12-06: "I like 1", "I also like 2 and 3"), after the Suggestions-assignments work.
Builds on the Merit Badges Ready to Award audit (v1.278.0, 66860e96).

1. **Catch it at entry.** When Fast Entry saves the requirement that completes a badge (catalog tree met, no award),
   offer "This completes Climbing — record the badge too?" for each scout it completes. One click writes the award
   with the save's date and sign-off; dismissing leaves it for the audit.
2. **Fill in a whole badge at once.** On the audit, group findings by badge; a badge with 2+ scouts gets one
   date + sign-off + "Fill in all N" (each scout's row still deselectable).
3. **Admin Home count.** "N badges ready to record" on the admin Home page, linking to the audit section.

## Test Plan
- Fast Entry: saving the last leaf for a scout returns the completed badges; saving a non-final leaf returns none;
  a badge already awarded returns none.
- Bulk fill: writes one award per selected scout, skips ones already awarded, same server gate as single Fill In.
- Home count equals the audit's finding count.

## Implementation Steps
TBD
