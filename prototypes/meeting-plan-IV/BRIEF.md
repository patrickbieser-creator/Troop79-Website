# Meeting Plan IV: one requirement at a time

Patrick's statement of the need, 2026-12-06, verbatim. This is the source of truth for the
prototypes in this folder. Where a prototype and this note disagree, the note wins.

---

Claude Code recently completed some revisions to the meeting planning function, but we are still missing some core misunderstandings of what we are trying to achieve. This is an attempt to better articulate the need.

The current suggestion function works very well. It finds scouts by groups that need to work on requirements. What does not work well is placing these scouts into chunks groups inside of a meeting plan.

I think it might be being constrained by attempting to formally group the scouts by rank groups and then be constrained by time.

The structure that the suggestion screen offers for group of scout -- often overlapping -- that are identified as needing a requirement is a useful construct. Those groups could be placed onto a meeting plan unrestrained by time, effort, or teachers. Then I would manually look at those requirements and scouts, and tag grouping that seem plausible.

Parents and scouts would see the requirements that a scout could work on at the meeting and at the meeting we would get through as many of these as we can based on whatever teachers are available.

I think the current challenge is occurring because the variations of the meeting planning system doesn't allow for a fast and flexibility rearranging scouts into different groups.

We need to be able to put together a plan that is a best guess, rough draft, and then let the chips fall where they may on the execution at the meeting. Scouts will get as many things done as they can and what they can't get done just bumps to next week.

I think the construct that is becoming more obvious to me is that this is one requirement at a time sort of planning. We identify in the suggestions a single requirement and who needs it. However, the plan stage that comes next doesn't allow for the ready rearranging of individual requirements, or adequate alerts when a scout is put into a requirement they already have (even though that should be allowed with a warning. Sometime they need to take it again at a leader's discretion.

Ideally, once the suggestions land into a plan, I would be able to quickly rearrange scouts, I wouldn't worry about the sequencing of what goes first, second, etc. I would let the leaders and the scouts figure that out.

I need a tool that allows me to take all of the suggestions that are currently being generated for a meeting based on scouts and place them into a meeting plan that I can then manipulate quickly. This is a one requirement at a time approach to meeting planning.

For most of the requirements in Scout Tenderfoot, second class, and first class, we have included a time estimate of what it typically takes to teach. These are guidelines, they're not hard and fast rules, but it would be useful to have some sort of tip-off when a Scout is dragged into more than one class or sequence. There's a lot of finesse. If I can find a group of Scouts that all kind of need the same two or three things, I would dynamically assign a teacher to work with them. Alternatively, they would rotate between different teachers in a meeting as time allowed. I don't know exactly how to put this together, but I can tell you that is the chaotic nature of a typical meeting. Here's the basic premise: Scouts arrive, everyone needs something different. I'm never sure which teachers are going to be there. Some commit ahead of time, some don't. Very few Scouts commit ahead of time to what they're going to work on. So my job is to say, here are the X things that you need. Here are the teachers that are available. Let's start dynamically sequencing them. The more I can plan this ahead of time, the easier my job is at the meeting. I need help sorting through this without building a highly constrained system like we seem to have now where changing and flexibility is not working adequately.

One suggestion might be to put this into a prototype phase and have Brad and Jenna draw up some prototypes I can experiment with and get feedback on.

---

## Decisions, 2026-12-08 (Patrick, answering the index page's questions)

- **Cluster** = a tag over whole requirement cards (as built). Everyone on those cards is in it.
- **Plain drag moves** a scout between cards; Ctrl-drag / "Also add" keeps them on both (as built).
- **Splitting one requirement into two cards** (two batches, two teachers): later, not v1.
- **Tonight page: deferred entirely.** Not built for production now (also settles "teacher starts a whole cluster").
- **Minutes tip-off: keep but quieter** — the number in the right column only, no dot on every chip.
- **+ Requirement arrives pre-filled** with the scouts at that rank who need it (as built).
- **"Not this week": drop it.** Remove is enough; Suggestions offers it again next week.
- **Family view as built:** requirement, rank, teacher only once confirmed; no minutes, no order.
- **Board card order: a toggle** between book order (default, cards stay put) and grouped by cluster.
- **Board rail: scouts first, clusters underneath.**
- **Merit badges: top-level requirement numbers only** (no 3a/3b columns).
- **By scout page: drop it.** v1 = Board + Grid + Family.
