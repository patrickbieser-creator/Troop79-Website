# Posts Admin UX — prototype sources

Plan: `../Posts-Admin-UX.md`. Live canvas (interactive, open this to review):
https://claude.ai/artifact/JJPMrVtN6Bjb2HDbBgdDA1

| File | Artboard |
|---|---|
| `Main.dc.html` | Post editor with the growth strip. The yellow bar switches the post's stage; tabs, "+ Add a date", Move up/down in Placement and "Write the recap…" all work. |
| `Posts.dc.html` | Posts list with feature pills (All tab, Include meetings) and the two-list Front page order: drag, arrows, ×, + Add, Save order, Back to date order. |
| `canvas.json` | The canvas layout, for re-importing. |

These are Design-canvas component files (`<x-dc>` markup plus a `DCLogic` class). They need the canvas runtime
(`support.js`), so they don't open as plain HTML from disk. Styling follows the workspace look of
`prototypes/posts/posts.css` and the Troop 79 design system. Data is illustrative, taken from the
`prototypes/posts/` fixtures.
