# Bank Reconciliation

**Status:** SHIPPED v1.283.0 (2026-12-31, 0dc643c6). Kept here, not in Completed, because the code points to this file.
**Version:** 6 (rows sorted out one at a time; version 5 made it one menu entry; version 4 added the two Ally accounts, version 3 the site's own menu)
**Drafted:** 2026-12-31
**Design:** `prototypes/bank-reconciliation/index.html` (made-up data; layout B, chosen by Patrick 2026-12-31)

## 1. What it is

Patrick, 2026-12-31: upload Ally bank statements, see bank and ledger side by side like a diff, find the
discrepancies, and look back at old statements. A new screen in the Money menu: **Bank reconciliation**, at
`/admin/finance/reconcile`.

It builds on Ledger Audit's Bank Match (`lib/bank-statement.ts`), which already pairs rows by exact amount and date,
finds batched deposits, and spots swapped digits. New here: Ally's format, saved statements, fixing a difference where
you see it, and a month you can finish.

### Two bank accounts, compared with the ledger's two together
Patrick, 2026-12-31: the troop has checking and savings at Ally and moves spare money into savings for the interest. The
ledger treats them as one pot of money. So:
- Each month takes one CSV per bank account. The two balances added together are compared with the ledger's checking
  and savings together.
- Every bank row says Checking or Savings.
- A move between the two is a pair of bank rows that cancel out. It needs no ledger entry and is never a discrepancy.
- Savings interest is real income, so it does need a ledger entry.
- A transfer to or from any other Ally account is not a move. It's troop money coming in or going out, and needs a ledger entry.
- The ledger's own `savings` account counts too (changed in v1.283.1: November's savings interest was entered there, and it was
  being reported as missing). Which of the two an entry is under doesn't matter.

### What Ally's file looks like (seen in real exports, 2026-12-31)
- Columns: Date, Time, Amount, Type, Description, with a space before most header names. Newest first. Amounts are signed.
- **No balance column, and nothing says which account it is.** The file name is generic, like "transactions (7).csv".
- Both halves of a move carry the same date and time to the second, with opposite amounts. All nine in the sample paired
  this way. The description names the other account's type and last four digits.
- Interest posts around the 10th, in both accounts. Venmo and PayPal arrive as many small deposits a day, some
  with equal amounts; card payouts arrive net of fees.
- Both accounts opened at zero on 2026-10-27, so the first upload can hold their whole history. Landmark had closed by then,
  so no month needs a third account.

### Changes to what exists

| Today | After |
|---|---|
| Money › Monthly reconciliation (type a balance in a dialog) | Replaced by this screen. The old links open it. |
| Ledger Audit › Bank Match (Landmark CSV, never saved) | Landmark is closed, so this is removed later in its own release. |
| Ledger Audit › Ledger Checks | Unchanged. |
| D-283 "bank data is never stored" | Superseded, both "never stored" and "reports only". "The bank is the truth" and "no plugs" stay. Needs a new decision entry. |

### Where it sits in the menu
The screen uses the existing rail and flyout (`rail.tsx`, `area-menu.ts`). No new navigation is built. In
`feature-registry.ts`:

| Money menu column | Change |
|---|---|
| Do | "Monthly reconciliation" goes. The whole job has one entry, under Screens; uploading is a button on that screen, not a menu item (Patrick, 2026-12-31). |
| Screens | **Bank reconciliation**, after Financial Ledger: "Match the bank to the ledger, month by month". It keeps the shipped key `money.reconcile`, so existing pins still work. Search aliases: "monthly reconciliation", "recon", "reconcile", "bank statement", "upload bank statement". |
| Reports | **Ledger Audit** stays; its description becomes "Ledger checks and the old Landmark bank match", so the two don't read as the same job. |

Money stays lit in the rail while the screen is open. Search, Everything A–Z and pins pick it up from the registry.
It needs `finance.manage`, like the rest of the Money menu. A `finance.view`-only person sees no Money menu today
and opens these screens by direct link; that gap already exists and isn't changed here.

## 2. Functional specification

### Who
- `finance.manage`: everything. `finance.view`: read only, no action buttons. Every server action checks this itself.
- Finance rights are never implied by full admin (existing rule).

### Months list (start screen)
- Newest first: month, status, bank balance, unexplained difference, View statement.
- A month skipped between two saved ones is listed as *No statement uploaded*.
- Status: *Savings file missing* (or checking), *N to sort out*, *Ready to finish*, *Reconciled*, *Changed since reconciled*, *Closed with a difference*.
- **Empty:** where to find the CSV in Ally, and Upload bank files.

### Upload
1. Drop or choose Ally's CSVs, checking and savings, together or one at a time. A file may cover several months.
2. **Check before saving,** per file: account, date range, new rows per month, rows skipped because they're already saved.
   - *Account:* worked out from moves the two files share, or from rows already saved, and then shown as plain text. Only if
     neither settles it does a picker appear, empty, and it must be chosen. The balance label, row counts and missing-file
     warning follow it. Two files can't be the same account.
   - *Runs through:* the file doesn't say when it was downloaded, and a quiet savings account may have no row for weeks. Defaults
     to today, changeable.
   Nothing is written before Save and compare.
3. Ask once per account for the balance Ally shows on that date, never prefilled. Every other month's balance is worked out
   from it. In each account, the previous ending balance plus this month's rows must equal this ending balance; the first
   file must start from zero or from a starting balance the treasurer enters. If not, the month names the account that may be
   missing rows and can't be marked reconciled.
4. **One file only:** it saves, and rows can be sorted out, but the month says which file is missing, shows no balance sum
   or difference, and can't be finished or closed. A row whose other account ending is known to be
   the missing account's waits, amber, for that file.
5. If the two files run through different days, the month is covered through the earlier one. Each balance is taken as of that
   day (its ending balance minus its later rows). Later rows are saved but don't count until the other file catches up.
- **Errors, in the dialog, saving nothing:** not an Ally CSV; unreadable date or amount (names the line); nothing new;
  over 2 MB; too few rows match the ledger (moves and interest left out of that count,
  and only checked when 10 or more other rows remain).
- New rows that fall in a reconciled month are refused by name: reopen that month first.
- Ally's export has no status column, so it can't mark a row as pending; every row in the file counts as posted. Rows for $0.00 are skipped.
- **Saving:** button reads "Saving…"; the whole file saves or none of it.

### One month
- **Balance sum, as of the month's last covered day:** ledger balance, plus or minus entries waiting for the bank, plus
  anything left over from earlier months, gives what the bank should have. Next to it, what the bank has (with the
  checking and savings balances under it), and the unexplained difference. Each open row's share is shown in the row list, not repeated here (Patrick, 2026-12-31).
- **Each month explains only itself.** The month's difference is the running difference at its end minus the running
  difference at the end of the month before. An old gap shows once, as "Left over from earlier months", linked to its
  month, and never stops a later month from finishing.
  Running difference on day T = bank + still to come from the old account − (ledger through T − waiting + early) − accepted
  remainder. Month = running difference at its end − running difference at the previous month's end, both worked out live.
  With no missing rows it equals open bank rows less open ledger entries, which the tests check against the formula.
  Waiting and early are worked out per match, so a batch that straddles a month end counts only its uncleared part.
- **Money from the old account:** the first deposits into Ally came from the troop's previous accounts, and the ledger rightly
  has no entry for them. **Mark as from the old account** (deposits only, with Undo) explains them against the ledger balance
  on the day before the first bank row, less any entry from before that day that was still on its way to the bank.
  - Until they have all arrived, the sum shows "Still to come from the old account", and the month can still be finished.
  - **That's all the money from the old account** (with Undo) ends it. A remainder then shows in that month as never arrived or
    extra, and can be accepted with a reason. It adds nothing to the ledger. This replaces a separate starting difference.
  - The second month can't be finished until the treasurer does this or says more is still coming.
  - Entries from before the first bank row are never rows to sort out. One can be marked as an uncashed check or a deposit
    still on its way. Card, Venmo and PayPal payouts match them without asking, because those can't be old-account money.
- **Dates that cross a month end:** an entry dated in this month whose bank row comes later counts as waiting. An entry
  dated next month whose bank row is already here counts as early. An entry later backdated into a finished month
  flags that month.
- **To sort out** (default) shows one open row at a time: the bank's side and the ledger's side, what's wrong, its share of the
  difference, and the ways to resolve it. Beside it, a list of every open row with its share, adding up to the month's
  unexplained amount; on a phone the list is left out and Previous and Next move between rows.
  - After a fix, the next open row appears and takes focus. When none are left and the difference is zero, it says every
    difference is explained. If it isn't zero (say, a wrong balance), it says how much is still unexplained and offers Show all rows.
  - Mark reconciled is a secondary button until nothing is left to sort out, so each state has one primary button.
  - A ledger entry changed after the month was reconciled is a row to sort out once the month is reopened.
  - Finished fixes are listed below under **Sorted out**, each with Undo,
    including Unmatch and "two different payments". Undo brings that row back as the current one.
- **All rows** shows the whole month side by side, bank on the left and ledger on the right.
  A reconciled month opens in this side-by-side view on its differences, with runs of matching rows folded. Unmatch is here.
- **Find a match** opens the side-by-side view for ticking, and Cancel or Match these returns to the row list.
  The To sort out / All rows switch is hidden meanwhile.

| Row | Shown as | Ways to resolve |
|---|---|---|
| Match, one to one or batched | `=`, folded | Unmatch |
| Move between checking and savings | `⇄`, both bank rows together, folded | Unmatch |
| Half of a move, other half also open | `+`, "It matches +$300.00 in Savings" | Match as a transfer |
| Half of a move, no other half | `+`, "The other half isn't in your savings rows" | Find a match; Add to ledger |
| Amounts differ | `≠`, differing digits marked | Change ledger to the bank's amount; These are two different payments |
| In the bank only | `+`, ledger side blank | Add to ledger; Find a match |
| In the ledger only | `−`, bank side blank | Wait for the bank; Void; Find a match |
| Waiting for the bank | `…`, amber | Undo. Carries into later months until the bank shows it |

- **Find a match:** tick rows on both sides; the bar shows both totals and the difference. Match these works only when
  the totals are equal, and otherwise says why. Bank rows that cancel out (a move between the accounts, or a
  bank's test deposits and their withdrawal) can also be matched, with no ledger entry.
- **Add to ledger:** date and amount are fixed to the bank's; kind is required; memo and bucket are editable.
- **Undo:** each fix has Undo on its row until the month is reconciled. Undoing an add voids the entry; undoing a void
  or an amount change restores the earlier value, unless the entry changed again meanwhile, which is refused.
  Unmatch and "two different payments" have Undo too, and the pair is remembered so it isn't matched again.
  Once either row of an undone pair gets another fix, that pair's Undo is gone, and the server refuses it too.
- **Protected entries:** an entry that belongs to an event payment, card payment, wreath order or sale, reimbursement or
  transfer can't be changed or voided here. The row reads "This entry belongs to wreath order W-1023. Change it there."
- **Moves between accounts** pair on their own when date, time and amount agree exactly and the accounts differ. Both halves post
  in the same second, so a move never spans two months.
- **Transfers in the ledger:** a ledger transfer between checking and savings cancels out, so it folds away as matched to
  nothing and is never matched to a bank row by itself.
- Every ledger number links to that entry in the Financial Ledger, for memo, kind and bucket edits.
- **Saving:** the pressed button reads "Saving…" and that row's buttons are off until it lands.
- **Save errors:** a red note on that row, "That didn't save. Try again."; nothing else changes. If someone else changed the month, it reloads and says so.

### Finishing, reopening, closing with a difference
- **Mark reconciled** stays enabled. With anything left it says "Can't finish yet: 3 rows to sort out, $27.00 unexplained"
  and moves to the first one.
- **Close with a difference** needs a written reason. It never adds a balancing entry: past plugs hid real errors (D-283).
- A finished month is read only except its note. **Reopen** asks first.
- If the files end before the month does, finishing asks the treasurer to confirm they cover the whole month.
- If a ledger entry in a finished month is later changed, voided or added, the month turns *Changed since reconciled*
  and shows the entry unfolded with the old value and one confirmed action: Change it back
  (amount), Restore entry (voided), or Void it (added later). It warns; it doesn't block the edit. Changing it back
  clears the flag without reopening anything.
- What flags a finished month: a matched entry changes or is voided, or an unexplained entry dated in it appears, changes
  or disappears. A waiting entry later matching a bank row, or being voided, doesn't.
- Months are finished in order: an earlier open month blocks finishing a later one. Months are reopened newest first;
  the message names the ones to reopen.

### Looking back
- **View statement** opens a pop-up with every bank row and running balance, switches between Checking and Savings, and steps to the month before or after.
- Ally's own PDF is left out of this version: it carries account details, isn't covered by the daily database backup, and
  isn't used for matching. It can be added later without changing anything here.

### Edit and delete
- **Edit:** each account's ending balance, and the note, from More actions.
- **Delete statement:** `finance.manage`, never while reconciled, newest month first. Removes its bank rows and
  matches. It never changes the ledger. The dialog says so.

### Phone
Bank above ledger in one card per pair. Every action works at 375 px.

### Shown only in this spec, not in the prototype
Saving, a failed save, a protected entry, the pending-row count, money from the old account, the account picker,
and files that run through different days.

## 3. Build plan

### Data (one additive migration)
- **Bank accounts** are a short list in code (`lib/bank-accounts.ts`): key, name, bank, the ledger account it feeds, and first
  and last month. Ally checking and Ally savings are compared with ledger checking and savings together. Account endings are never written in code; they're read from saved
  descriptions of paired moves. No screen to manage them: accounts change once in years.
- **`bank_months`, a new table** (tech-lead, 2026-12-31): month, covered-through date, reconciled at and by, closing reason, note, and at finish a
  snapshot: the difference, each match's entry amount, date, account and voided state, and the unexplained entries.
  `account_reconciliations` is not touched: its hand-typed rows stay as history, and code that reads it never sees a
  half-filled month. This also drops the second migration.
- The finance page's drift figure and Ledger Checks show the new screen's own unexplained figure once a bank month exists.
- `bank_month_balances`: one row per month and bank account, with starting balance, ending balance and covered-through date.
  A month is complete when every bank account active in it has a row. The month's totals add these up as of the common covered date.
- `bank_rows`: month, bank account, posted date and time, description, type, signed amount, balance if given, fingerprint. Unique
  on (bank account, fingerprint). The fingerprint is date, time, amount and description plus an
  occurrence number, so identical rows both survive.
- `bank_match_links`: which bank rows and ledger entries belong together, who matched them, and rejected pairs. A row or
  entry sits in at most one live match. A link is either bank to ledger, or a move: bank rows only, two accounts, adding to zero. Links also record the entry's amount, date and account at finish.
- `bank_waiting`: ledger entries marked as waiting for the bank.
- `audit_log` gains the area `finance` (its check lacks one today). Every fix writes old and new values there in the same
  transaction, and Undo reads them. No separate fixes table.
- RLS on, no policies, service role only; `<col>_from_1900` checks on every date column; `merge_people` updated for any
  new person column through `people_merge_followups`; `merge_people` itself is not re-issued (D-488).
- Import, each fix, finish, reopen and delete are one database function each, so nothing half-saves.

### Matching
- Runs on upload and after each fix, across every unmatched bank row and entry, not month by month. Entries marked as
  waiting ignore the 10-day limit. Matches made by hand and rejected pairs are kept; finished months are frozen.
- Moves between bank accounts pair first, before anything is compared with the ledger.
- A match ends if its entry is voided or the totals stop agreeing.
- Card payouts arrive net of fees. Today's batch finder only adds amounts of the same sign, so it is extended to include
  fee entries, limited to card payments.

### Code
1. **Engine:** Ally parser beside the Landmark one, both returning `ParsedStatement`; pure functions for month split,
   fingerprint, balances, row status and totals.
2. **Guards:** today `editTransactionGuard` lets wreath, card and transfer entries through and
   `voidTransactionAction` refuses nothing. The new functions refuse every linked type themselves. Whether to
   tighten the Financial Ledger's own Void as well is a separate change for Patrick to decide.
3. **Migration and database functions**, applied locally only. The daily 9:30 sync replaces local data with
   production's, and skips itself while a local migration is recorded but not yet released. So record it in
   `schema_migrations`, and keep test statements in fixtures, never only in the local database.
4. **Screens:** months list, upload, month view, statement pop-up, from the shared admin components. The diff pattern gets
   a styleguide specimen.
5. **Move over:** `feature-registry.ts` (the menu changes in section 1, with their tests), `finance-do.ts`, the old `?do=reconcile` link redirects, the dialog goes,
   changelog.

### Release order
1. Patrick's answers, including a real CSV.
2. Engine and tests, then the migration locally, then screens, all on a branch.
3. qa-lead, jenna against the approved design, and a code review.
4. With Patrick's yes: the additive migration to production, then the push. The old code keeps working in between,
   because nothing it uses changes.
5. Later, separately: remove Bank Match from Ledger Audit, and reword its menu description again.

### Tests
- Parser: header variants, no balance column, blank amount, quoted commas, wrong file, pending rows, same-day twins. The
  fixture is a real Ally export with names, amounts and account endings changed. The real files are never committed.
- Two accounts: the combined balance; a move pairs and changes nothing; two equal moves on one day; a transfer to an outside
  Ally account is not a move; one file missing; files running through different days, including a savings file with no rows for
  weeks; the account guess, and two files given the same account; a savings file that is mostly moves isn't refused; money from
  the old account arriving over two months.
- Engine: each row type, batches, a card payout net of fees, early and late matches across a month end, a starting
  difference carried over three months, a balance gap, a partial month, totals to the cent.
- Database: importing twice adds nothing; a failed import leaves nothing; one live match per row; a rejected pair stays
  apart; each protected link type refused; undo after someone else's edit refused; order of finish, reopen and delete;
  reopening keeps an older hand-typed row; a backdated entry flags its finished month; a waiting entry that clears or is voided doesn't; merging two people.
- Finance page and Ledger Checks stay quiet with one uncashed check.
- Rights: `finance.view` and signed-out callers refused by every write.
- Screen: each resolve and undo, blocked finish, empty, error and saving states, focus after every dialog, keyboard use,
  1280 and 375 px.

### Not included
Automatic bank connection, PDF statements, scout-account balances, auto-creating ledger entries.

## 4. Answered by Patrick, 2026-12-31
1. Ledger checking plus ledger savings is Ally checking plus Ally savings. Landmark closed several months ago.
2. Real exports from both accounts, described in section 1.

## 5. Reviews
- **tech-lead, version 6 (final plan, and the old-account rule for the first time):** go, with six changes: the old-account formula
  and how it ends, the formula as a tested rule, a new months table, what counts as changed after finishing, and the merge
  follow-up. All six are in this plan. It also suggested building in stages: engine, then upload and matching with no ledger
  writes, then a check against the real files, then fixes, then finishing. The branch follows that order.
- **jenna, version 6 (layout B):** approve with changes; four to fix before approval (a false "every difference is explained", two
  primary buttons at once, Undo missing from Sorted out, a switch that did nothing) and three smaller. All seven are in; she
  hasn't re-read them.
- **jenna, version 4 (two accounts):** approve with changes; three to fix before approval (false text on an unmatched
  transfer, lost focus in the upload dialog, two identical balance labels) and three smaller. All six are in.
- **tech-lead, version 4:** approve with changes; ten corrections. Seven are in as written. The two about moves crossing a month
  end fell away once the real files showed both halves post in the same second, and the Landmark one because it's closed.
- **jenna, version 3 (menu):** approve with changes; all four are in.
- **jenna, version 2:** approve with changes; two to fix before approval (a stale Undo, and restoring voided or added
  entries) plus smaller ones. All are now in. Neither reviewer has re-read these last edits.
- **tech-lead, version 2:** approve with changes; four corrections, all added above (formula, what flags a month, missing
  rows block finishing, the old uniqueness rule).
- **jenna, version 1:** approve with changes; recommends layout A. All six high findings and most medium ones are in version 2.
- **tech-lead, version 1:** approve with changes. All eleven required changes are in version 2. The first one, a starting
  difference that never goes away, is solved by month-by-month differences instead of a stored baseline.
