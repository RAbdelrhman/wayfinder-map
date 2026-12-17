const SB = 'variants/sidebar.html';
const FB = 'variants/feedback.html';
const DESK = { width: 1280, height: 800, boardWidth: 560 };
const SMALL = { width: 1280, height: 800, boardWidth: 380 };

window.CANVAS = {
  title: 'Sidebar Prototypes section',
  question: 'How should a top-level Prototypes section next to Repositories show prototype canvases that belong to no map?',
  sampleState: 'Six standalone prototypes in three repositories: three with a connected GitHub issue (#418, #405, #27), three without. In-memory fixtures; GitHub and T3 Code are never called. Each page has a dashed prototype strip: switch Loaded, Empty, Loading and Failed, and the sidebar Open or Folded.',
  ticket: 392,
  pages: [{
    id: 'sidebar-section',
    title: 'Sidebar section',
    question: 'Which shape should the Prototypes section take in the sidebar?',
    sections: [{
      title: 'Three directions',
      note: 'Decided and shown as given: the section lists standalone prototypes only (map prototypes stay on each map); notes post to the connected issue, or to the T3 Code thread only when there is none. Outlined ◉ #N means a connected issue; dashed ⚡ T3 only means none.',
      items: [
        { id: 'A', name: 'Tree under Repositories', src: `${SB}?o=A`, ...DESK,
          note: {
            idea: 'A second "Prototypes" tree sits under Repositories, built like it: one disclosure per repository, one row per canvas with a beaker icon and a destination tag. Clicking a row opens the canvas. Folded, a beaker button at the foot of the rail opens a flyout with the same grouping.',
            pros: ['Every standalone prototype is one click away, with no extra page to build.', 'Reuses the tree, disclosure and flyout patterns people already know from Repositories.', 'Where a prototype lives (its repository) is always visible.'],
            cons: ['The sidebar grows with every prototype; ten or more push Repositories and the tree into a long scroll.', 'Titles truncate hard beside the tag at 256px (“Onboarding chec…”).', 'Two trees with the same repository names can be confused at a glance.'],
          } },
        { id: 'B', name: 'One row, gallery page', src: `${SB}?o=B`, ...DESK,
          note: {
            idea: 'A single "Prototypes" row under Home, with a count, opens a full page of poster tiles grouped by repository, filterable by repository. Each tile shows the board, its repository, options count, destination tag and last update. Folded, it is one rail button under Home.',
            pros: ['The sidebar stays exactly as short as today plus one row, however many prototypes there are.', 'Posters make canvases recognisable by sight, like the Prototypes view on a map.', 'Room on the page for loading, empty and failure explanations.'],
            cons: ['Every prototype is two clicks away (row, then tile).', 'Nothing in the sidebar tells you which prototype is new until you open the page.', 'Real tiles render live iframes; a page of them costs more to load than a list.'],
          } },
        { id: 'C', name: 'Recent list and an All page', src: `${SB}?o=C`, ...DESK,
          note: {
            idea: 'A "Prototypes" section under Repositories shows the four most recently updated canvases across repositories, each with its repository mark and destination tag, then an "All prototypes" row. That opens a dense table, newest first, filterable by where notes go. Folded, a beaker button opens a flyout with the same recent list.',
            pros: ['What you are working on now is one click away; the section never grows past five rows.', 'The table scans quickly with many prototypes and shows repository, destination and age side by side.', 'Filtering by "GitHub issue" or "T3 Code only" makes the feedback destination explicit.'],
            cons: ['Older prototypes are only reachable through the All page.', 'Recent rows mix repositories, so the small repository mark is the only cue to where each lives.', 'Two places list the same prototypes, which is more to build and keep consistent.'],
          } },
      ],
    }, {
      title: 'Folded rail',
      note: 'The same three directions with the sidebar folded. A and C open their flyout; B is a single rail button.',
      items: [
        { id: 'A-rail', name: 'A · folded, flyout open', src: `${SB}?o=A&side=folded&fly=1`, ...SMALL,
          note: { idea: 'A folded: the beaker button under the repository marks opens a flyout grouped by repository.', pros: ['Every prototype stays reachable without opening the sidebar.'], cons: ['The flyout gets long with many prototypes.'] } },
        { id: 'B-rail', name: 'B · folded', src: `${SB}?o=B&side=folded`, ...SMALL,
          note: { idea: 'B folded: one beaker button under Home goes straight to the gallery; it is marked current there.', pros: ['Smallest change to the rail.'], cons: ['No preview of what is inside until the page opens.'] } },
        { id: 'C-rail', name: 'C · folded, flyout open', src: `${SB}?o=C&side=folded&fly=1`, ...SMALL,
          note: { idea: 'C folded: the beaker button opens the four recent prototypes and an All prototypes link.', pros: ['Short, fixed-length flyout.'], cons: ['Older prototypes need the All page.'] } },
      ],
    }, {
      title: 'States at a glance',
      note: 'One state per direction here; every direction has all four in its prototype strip.',
      items: [
        { id: 'A-loading', name: 'A · loading', src: `${SB}?o=A&state=loading`, ...SMALL,
          note: { idea: 'A while prototype branches load: "Loading prototypes…" and placeholder rows in the tree, like Loading maps.', pros: ['Matches the Repositories tree’s loading rows.'], cons: ['The opened page has nothing to show until the list arrives.'] } },
        { id: 'B-empty', name: 'B · empty', src: `${SB}?o=B&state=empty`, ...SMALL,
          note: { idea: 'B with no standalone prototypes: the row shows 0 and the page explains where they come from.', pros: ['The empty page teaches the skill-made canvas flow.'], cons: ['A row that leads to an empty page until the first canvas exists.'] } },
        { id: 'C-error', name: 'C · failed', src: `${SB}?o=C&state=error`, ...SMALL,
          note: { idea: 'C when listing branches fails: the section says so with Retry; the All page says map prototypes are unaffected and offers Try again.', pros: ['Failure is contained to this section.'], cons: ['Two Retry controls (sidebar and page) for the same request.'] } },
      ],
    }, {
      title: 'Review',
      items: [{
        id: 'review', kind: 'note', name: 'Design review',
        text: 'Sources inspected: src/ui/navigation.ts (renderSidebar, mapListMarkup, loadingMapRows, compact rail, flyouts, nav footer); src/ui/styles.css (light/dark tokens, app shell, navigation, tree, kids, row, twist, mini rail, rail-btn, nav-popover, menu-item, nav-tree-count/tag, topbar, scope, sheet, wf-head, proto-tile, proto-thumb, empty, segmented, vw-*, cf-*); src/ui/chrome.ts (repoIconHtml, miniRing); src/ui/icons.ts; src/ui/prototypeTile.ts; src/ui/canvasFeedback.ts (toolbarParts, barHtml, panelHtml, post flow); prototypes/288 round 2 and prototypes/314 for how earlier canvases mock the shell and viewer. Every page loads the real styles.css; sidebar.css and feedback.css add only p392-* pieces and shell glue. New marks: an outlined ring “◉ #N” for a connected issue and a dashed, filled “⚡ T3 only” for none, so the two differ by icon, word and border, not hue. Browser checks, installed Chrome through playwright-core against tools/serve.mjs (sandbox CSP), 1280×800, 104 scripted assertions passing with no page errors: A, B and C in light and dark through Loaded, Empty, Loading and Failed with no horizontal overflow; Retry/Try again goes to Loading, then Loaded; Folded shows the rail; a sidebar row (A, C) or gallery tile title (B) opens the prototype page with the T3 only tag in the top bar. Keyboard with real key presses: Tab from the strip reaches every sidebar row, disclosure and section row with a computed 2px solid ring; A disclosure toggles with Enter and Space, keeps focus and hides its rows; A and C rail flyouts open with Enter, move focus to the first item, close with Escape and return focus to the rail button, and Enter on an item opens it. F1 and F2, issue and no issue, light and dark: Post/Send shows the busy state, lands on the after state with focus on its heading and a receipt chip; the no-issue case never shows “Posted to GitHub”; Start new feedback returns to the notes list. Present view of all 17 items captured at 1280×800; the board and nine of them (A, B, C, C-rail, B-empty, C-error, F1-gh-after, F2-gh-before, F2-t3-after) inspected by eye. Text contrast computed against composited backgrounds: lowest 4.92:1 light (empty-state text, “Notes go to” label), 6.04:1 dark; T3 only tag 6.96:1 light, 8.26:1 dark; receipt chip 5.11:1 light, 7.64:1 dark. Findings: the shipped sidebar has no focus-visible style of its own for .row, .twist or .rail-btn, so this canvas adds one and implementation needs it too; A truncates long titles beside the tag; Fixed in this pass: F2 receipt buttons squeezed the text, moved under it. Not checked: screen reader output, Tab order inside the main pages of every state, non-text contrast of borders and the dashed tag outline, reduced-motion rendering beyond the CSS rule, narrow and phone widths (desktop task), Wayfinder’s own canvas viewer, the installed desktop app, real GitHub branch listing, and how Wayfinder finds the T3 Code thread for a prototype with no issue. No option is picked.',
      }],
    }],
  }, {
    id: 'feedback-destination',
    title: 'Feedback destination',
    question: 'How should the canvas viewer say where notes go for a standalone prototype?',
    sections: [{
      title: 'F1 · The words follow the destination',
      note: 'Today’s viewer, unchanged in layout. With an issue it reads exactly as shipped; without one, every label says T3 Code, and the confirmation bar says nothing went to GitHub.',
      items: [
        { id: 'F1-gh-before', name: 'F1 · issue #418, before posting', src: `${FB}?d=F1&dest=gh`, ...DESK,
          note: {
            idea: 'Keep the shipped viewer. A prototype with an issue behaves exactly as today: Review before posting, Post to GitHub · #418, then the green bar over the canvas. A prototype without one swaps the words: Review before sending, Send to T3 Code, Sent to T3 Code · not on GitHub.',
            pros: ['No new UI: the change is copy, so it is cheap and consistent with map prototypes.', 'The destination is named on the button you press and on the bar you see after.', 'The issue case stays pixel-identical to what people already use.'],
            cons: ['Before Review, nothing on screen says where notes will go; you learn it at the last step.', 'The two cases look the same until you read the labels.'],
          } },
        { id: 'F1-gh-after', name: 'F1 · issue #418, after posting', src: `${FB}?d=F1&dest=gh&step=after`, ...DESK,
          note: { idea: 'As shipped: the Posted to GitHub · #418 chip, the bar over the canvas with View comment and Send to T3 Code, and the posted comment in the panel.', pros: ['Unchanged for issue-backed prototypes.'], cons: ['Two steps to reach the agent (post, then send).'] } },
        { id: 'F1-t3-before', name: 'F1 · no issue, before sending', src: `${FB}?d=F1&dest=t3`, ...DESK,
          note: { idea: 'No issue: Review before sending, a lead that says nothing is posted to GitHub, a Message to the T3 Code thread card, and Send to T3 Code.', pros: ['The button names the only destination.'], cons: ['The explanation is a muted paragraph that is easy to skip.'] } },
        { id: 'F1-t3-after', name: 'F1 · no issue, after sending', src: `${FB}?d=F1&dest=t3&step=after`, ...DESK,
          note: { idea: 'No issue, sent: a Sent to T3 Code chip, a bar saying the thread has the notes and nothing was posted to GitHub, and Open T3 Code thread.', pros: ['One step: sending is the whole job.'], cons: ['The same green bar as GitHub; only its words differ.'] } },
      ],
    }, {
      title: 'F2 · Destination always on show',
      note: 'A destination chip in the toolbar from the moment the viewer opens, and a “Notes go to” block at the top of the panel that becomes the receipt after posting. No bar over the canvas.',
      items: [
        { id: 'F2-gh-before', name: 'F2 · issue #418, before posting', src: `${FB}?d=F2&dest=gh`, ...DESK,
          note: {
            idea: 'Say where notes go before any are written: a neutral chip in the toolbar (outlined ◉ "Notes go to GitHub · #418", or dashed ⚡ "Notes go to T3 Code only") and a "Notes go to" block at the top of the feedback panel. After posting, the chip turns into the green receipt and the block says Posted or Sent, with View or Open T3 Code thread.',
            pros: ['You know the destination while annotating, not only when you post.', 'The two cases look different at a glance (outlined vs dashed, ring vs bolt), not just in words.', 'The canvas stays uncovered after posting; the receipt lives in the panel.'],
            cons: ['Adds a chip to an already busy toolbar and a block to the panel.', 'Changes the shipped issue flow too (the #314 bar over the canvas goes away), so it is a bigger change.', 'With the panel closed, the only receipt is the small chip.'],
          } },
        { id: 'F2-gh-after', name: 'F2 · issue #418, after posting', src: `${FB}?d=F2&dest=gh&step=after`, ...DESK,
          note: { idea: 'Posted: the chip reads Posted to GitHub · #418; the block becomes the receipt with View, then a Next: tell the agent box with Send to T3 Code.', pros: ['Receipt and next step together in the panel.'], cons: ['The panel is longer than today’s.'] } },
        { id: 'F2-t3-before', name: 'F2 · no issue, before sending', src: `${FB}?d=F2&dest=t3`, ...DESK,
          note: { idea: 'No issue: the dashed chip "Notes go to T3 Code only" and a dashed block naming the thread and saying nothing is posted to GitHub.', pros: ['Hard to miss before writing a single note.'], cons: ['Says “only” on every visit, even when you know.'] } },
        { id: 'F2-t3-after', name: 'F2 · no issue, after sending', src: `${FB}?d=F2&dest=t3&step=after`, ...DESK,
          note: { idea: 'Sent: the chip reads Sent to T3 Code · not on GitHub; the block says Sent with Open T3 Code thread.', pros: ['States the negative (not on GitHub) in the chip itself.'], cons: ['A long chip label in the toolbar.'] } },
      ],
    }],
  }],
};
