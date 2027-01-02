# Bank reconciliation: change a match

**Status:** SHIPPED v1.285.0 (2027-01-01, d6faf36b). Design version 7 approved by Patrick 2027-01-01. Adds to `../Bank-Reconciliation.md` (version 6, shipped).
**Design:** `prototypes/bank-reconciliation/change-match.html`
**Asked for (Patrick, 2026-12-31 and 2027-01-01):** match bank entries to ledger entries that are already taken, and fix a
wrong match by undoing it and reassigning the rows.

## Why it's needed

Find a match lists only rows with no match. When the automatic matcher gives an entry to the wrong bank row, the entry
vanishes from the list. Today's way round is All rows, find the other bank row, Unmatch, then start again.

## Functional specification

- **Change match** replaces Unmatch on every matched row of an open month in All rows, including ones matched by hand or by
  another fix (those keep their Undo beside it). It opens Find a match with that match on top, its rows ticked.
- **Find a match** lists, in order: the match being changed (if any), rows not matched yet, rows from other months, then
  **Already matched**. Each matched block keeps its two sides together, so it says what an entry is taken by.
- **Search** narrows the list by anything shown or in Details: person, event, memo, amount, date. It stays in view on a
  computer. Ticked rows always stay listed.
- **Ticking a taken row** marks its block "This match will end". The bar names every row that loses its match and says it
  goes back to be sorted out (past three rows, the entries are counted instead). Screen readers hear the same sentence, and
  each taken checkbox says what it's matched to. Nothing changes until Match these.
- **Match these** still needs both sides to agree. It ends the old matches and makes the new one in one step; if any part
  fails, nothing changes.
- **Unmatch** is in the bar in place of Match these while the ticks are exactly one existing match.
- **The ended pairs are remembered** (as Unmatch does today), so the matcher doesn't put them back.
- **Undo** under Sorted out removes the new match and restores the old ones. If one of those rows has been sorted out since,
  it refuses and says so.
- **Moves between checking and savings**, and bank rows that cancel out, work the same way.
- **Left out:** matches that touch a reconciled month aren't listed (reopen the month first), nor are deposits marked as from
  the old account (Undo that first).
- **Rights:** finance.manage only, checked on the server. View-only people see neither control.
- **States:** saving turns every button off and says Saving…; an error shows in the bar and keeps the ticks; a search with
  nothing new says "No other rows match that search. Reconciled months aren't listed." After saving, the new match has focus
  (in To sort out, the next row does).
- **Edit and delete:** Change match is the edit, Unmatch the delete; both have Undo.

## Build plan (with tech-lead's required changes)

1. **Migration** (functions only, based on `20270127100000`; no table change): `bank_recon_apply` op `link` takes
   `replace: [link ids]`, the matches the screen showed as ending. Under the existing advisory lock it finds every link touching
   the chosen rows; if they aren't exactly those ids, it refuses ("Reload the page"), so a stale page can't end a match nobody
   saw. It refuses if any has a bank row in a reconciled month. Then it deletes them, records their pairs as rejects except any
   pair in the new match, calls `_bank_link`, and runs `_bank_rewait` on entries left over. Without `replace`, a taken row is
   refused as today.
   - The audit row keeps each replaced link whole (`id, is_move, how, bank, ledger`) and only the rejects actually inserted.
   - It is logged under the earliest month among the new and replaced bank rows, with every touched month listed. Undo shows in
     each of them.
2. **Undo** of such a link, in order, in one transaction: check every touched month is open; end the new link, and any
   automatic link on rows being restored; take back its rejects; restore each old link with its own id, so Undo of earlier fixes
   still works; `_bank_rewait` every freed entry. It refuses only if a row has since been matched by hand or its month reconciled.
   `unlink` and its Undo keep id and `how` the same way.
3. **`bank-recon-month.ts`:** `elsewhere` gains `matched`: links whose bank rows or entries fall within the same 62 days, left out
   only when a bank row is in a reconciled month (an old check from a reconciled month matched in an open one is listed).
   `canUndo` mirrors the server.
4. **`actions.ts`:** validate `replace` and pass it on in `payload()`, which rebuilds the fields.
5. **Screen:** `month-screen.tsx` (sections, search, ended matches, bar), `rows.tsx` (Change match, ended tone). Search uses the
   shared `SearchField`. The Details button stays on every ledger entry. Styleguide specimen and changelog in the same commit.
6. **Tests first:** replace ends and re-makes; nothing changes on failure; reconciled month refused; stale ids refused; two equal
   crossed payments swapped, auto-matched, then undone; three changes in a row undone in reverse; a replaced `add_entry` and
   `use_bank_amount`, both undone; older rejects survive; Undo across months, and after one is reconciled; waiting entries go back
   to waiting; `payload()`; month logic; screen.
7. **Release:** migration first (the old app never sends `replace`), then the push. Each needs Patrick's yes.

## Reviews

- jenna (design version 7): approve with changes, all made in the design or written above.
- tech-lead (plan): approve with changes, all written above.
