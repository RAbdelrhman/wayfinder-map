const SB = 'variants/sidebar.html';
const FB = 'variants/feedback.html';
const DESK = { width: 1280, height: 800, boardWidth: 560 };
const SMALL = { width: 1280, height: 800, boardWidth: 380 };
const R2 = 'variants/round2.html';
const R3 = 'variants/round3.html';

window.CANVAS = {
  title: 'Sidebar Prototypes section',
  question: 'How should a top-level Prototypes section next to Repositories show prototype canvases that belong to no map?',
  sampleState: 'The examples use sample data. The outer Wayfinder feedback panel posts real notes to #392.',
  ticket: 392,
  pages: [{
    id: 'feedback-comparison',
    title: 'Where notes go',
    round: 4,
    question: 'When should you see where your notes will go?',
    sections: [{
      title: 'One note, two ways to show its destination',
      note: 'Open Compare. Try Review on either side to move both panels together.',
      items: [{
        id: 'Compare', name: 'F1 and F2 side by side', src: 'variants/compare.html', width: 940, height: 660, boardWidth: 830,
        note: {
          idea: 'Compare the same note with and without a linked issue. Changing the example keeps your text and place.',
          pros: ['F1 keeps the toolbar clear until you review the note.', 'F2 shows where the note goes while you write, even if you close the panel.'],
          cons: ['F1 waits until Review to explain who gets the note.', 'F2 takes more space in the toolbar and feedback panel.'],
          basedOn: ['F1-t3-before', 'F1-gh-before', 'F2-t3-before', 'F2-gh-before'],
        },
      }],
    }, {
      title: 'Design review',
      items: [{
        id: 'review-feedback-comparison', kind: 'note', name: 'Design review',
        text: 'This close-up uses the Wayfinder feedback panel, toolbar and confirmation styles. Only the example switch and synchronized editing are specific to the comparison. In Chrome, 112 checks covered both themes at eight widths from 320 to 1440 pixels, including keyboard activation, focus return, empty notes, editing, review, both destinations and simulated delivery. The controls stack on narrow screens. F1 and F2 label contrast reached 6.43 to 1 in light mode and 6.21 to 1 in dark mode. Not checked on a native device or with a screen reader. The samples never send notes.',
      }],
    }],
  }, {
    id: 'sidebar-section',
    title: 'Sidebar section',
    round: 1,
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
            disposition: 'combine',
            feedback: 'Whole option: “I like the tree on the side bar.”',
          } },
        { id: 'B', name: 'One row, gallery page', src: `${SB}?o=B`, ...DESK,
          note: {
            idea: 'A single "Prototypes" row under Home, with a count, opens a full page of poster tiles grouped by repository, filterable by repository. Each tile shows the board, its repository, options count, destination tag and last update. Folded, it is one rail button under Home.',
            pros: ['The sidebar stays exactly as short as today plus one row, however many prototypes there are.', 'Posters make canvases recognisable by sight, like the Prototypes view on a map.', 'Room on the page for loading, empty and failure explanations.'],
            cons: ['Every prototype is two clicks away (row, then tile).', 'Nothing in the sidebar tells you which prototype is new until you open the page.', 'Real tiles render live iframes; a page of them costs more to load than a list.'],
            disposition: 'combine',
            feedback: 'Whole option: “I want to be able to open up a gallery like this when I click on the prototypes on the sidebar.”',
          } },
        { id: 'C', name: 'Recent list and an All page', src: `${SB}?o=C`, ...DESK,
          note: {
            idea: 'A "Prototypes" section under Repositories shows the four most recently updated canvases across repositories, each with its repository mark and destination tag, then an "All prototypes" row. That opens a dense table, newest first, filterable by where notes go. Folded, a beaker button opens a flyout with the same recent list.',
            pros: ['What you are working on now is one click away; the section never grows past five rows.', 'The table scans quickly with many prototypes and shows repository, destination and age side by side.', 'Filtering by "GitHub issue" or "T3 Code only" makes the feedback destination explicit.'],
            cons: ['Older prototypes are only reachable through the All page.', 'Recent rows mix repositories, so the small repository mark is the only cue to where each lives.', 'Two places list the same prototypes, which is more to build and keep consistent.'],
            disposition: 'combine',
            feedback: 'Element “Where notes go” (the filter): “I like this type of filter I would have like a search option.” Element “table in All prototypes card”: “I don\'t mid a table but each card should be bigger to better visualize each canvas.”',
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
    id: 'sidebar-section-round-2',
    title: 'Sidebar section · tree and gallery',
    round: 2,
    question: 'The tree stays in the sidebar and opens a searchable gallery: which gallery layout and control placement?',
    sections: [{
      title: 'Three remixes of A, B and C',
      note: 'Common to all three, from the round 1 notes: A’s Prototypes tree in the sidebar, grouped by repository. Clicking the “Prototypes” heading opens B’s gallery with everything; clicking a repository under it opens the gallery filtered to that repository (the arrow beside it still folds its rows); a prototype row opens that prototype. The gallery keeps C’s “Where notes go” filter and adds a search box that filters by title, repository and issue number as you type (press / to jump to it, Escape clears it). Cards are bigger than round 1’s tiles and table rows. Each frame has a dashed strip to switch Loaded, Empty, Loading and Failed, and the sidebar Open or Folded. Not picked: these differ in card size and density and in where search and the filter sit.',
      items: [
        { id: 'R2-1', name: 'Large posters, two across, one toolbar', src: `${R2}?o=1`, ...DESK,
          note: {
            idea: 'Two big poster tiles per row (about 460px wide), grouped by repository like B. One toolbar above them: search box, C’s segmented “Where notes go” filter, and, when you came from a repository in the sidebar, a removable chip naming it; the result count sits at the right.',
            pros: ['The biggest look at each canvas in the gallery: a poster is about 290px tall, half again round 1’s tile.', 'Search, filter and scope read as one line, so the cards start high on the page.', 'Keeps B’s grouping, so where a prototype lives is still visible.'],
            cons: ['Only two cards are fully visible at 1280×800; many prototypes mean more scrolling.', 'The toolbar wraps onto two lines in a narrow window.', 'Repository is chosen only from the sidebar or cleared with the chip; there is no repository picker on the page.'],
            basedOn: ['A', 'B', 'C'],
          } },
        { id: 'R2-2', name: 'Three-across poster cards, chips under search', src: `${R2}?o=2`, ...DESK,
          note: {
            idea: 'Three cards per row where the poster fills the whole card and the title, destination tag, repository and age sit on a band over its foot. A full-width search field leads; under it two rows of chips: “Where notes go” (All, GitHub issue, T3 Code only) and Repository (All plus one chip per repository, with counts). The sidebar repository link and the chip choose the same filter.',
            pros: ['Three cards are fully visible at 1280×800, against two for option 1, and each poster is still taller than round 1’s tiles (a taller card with no text block under the picture).', 'Search is the most prominent control, and every filter is visible and one click to change, including repository.', 'Chips name what is applied, so a filtered view is easy to read and undo.'],
            cons: ['At this window width each card is only slightly wider than round 1’s tile; the gain is height, not width.', 'The text band covers the bottom of the poster.', 'Two rows of controls push the cards down further than option 1’s toolbar.'],
            basedOn: ['A', 'B', 'C'],
            disposition: 'combine',
            feedback: 'Element “search field”: “i like this large search bar.” Element “chip rows”: “This could get messy quickly if there are a lot of different repos so remove the repo filter. Also the t3 only or github seems unessacry to filter by tracking is fine though.”',
          } },
        { id: 'R2-3', name: 'Big rows, newest first, one toolbar', src: `${R2}?o=3`, ...DESK,
          note: {
            idea: 'C’s All prototypes table grown into one large row per prototype, newest first and not grouped: a 340px poster on the left, then the title, repository and labelled facts (Notes go to, Board, Updated). The same one-line toolbar as option 1.',
            pros: ['Keeps the table’s order and side-by-side facts the owner did not mind, with a poster seven times as wide as round 1’s 48px table thumbnail.', 'Newest first answers “what was I working on” without scanning groups.', 'The labelled “Notes go to” fact makes the destination the clearest of the three.'],
            cons: ['Only two rows are fully visible at 1280×800.', 'Repository is a line of text per row rather than a group heading, so same-repository prototypes are not together.', 'Much of each row is white space when the facts are short.'],
            basedOn: ['A', 'B', 'C'],
            disposition: 'combine',
            feedback: 'Whole option: “I like the big rows however I still would like the option to group by repo, or by latest.”',
          } },
      ],
    }, {
      title: 'Searching, filtering and scoping',
      note: 'The same fixtures with search or a filter applied, so the three layouts can be compared at the same moment. Every frame is live: type in the search box or change the filter.',
      items: [
        { id: 'R2-1-search', name: '1 · searching “418”', src: `${R2}?o=1&q=418`, ...SMALL,
          note: { idea: 'Option 1 after typing 418: the issue-backed onboarding prototype only, count “1 of 6 prototypes”.', pros: ['An issue number finds its prototype directly.'], cons: ['The group heading stays for a single card.'], basedOn: ['B', 'C'] } },
        { id: 'R2-2-repo', name: '2 · field-notes from the sidebar, T3 Code only', src: `${R2}?o=2&repo=RAbdelrhman%2Ffield-notes&dest=t3`, ...SMALL,
          note: { idea: 'Option 2 after clicking field-notes in the sidebar tree and choosing T3 Code only: the repository chip and the T3 Code only chip are both on, and one prototype is left.', pros: ['Both filters are visible as chips.'], cons: ['The sidebar row and the chip are two ways to the same filter.'], basedOn: ['A', 'C'] } },
        { id: 'R2-3-gh', name: '3 · GitHub issue only', src: `${R2}?o=3&dest=gh`, ...SMALL,
          note: { idea: 'Option 3 filtered to prototypes whose notes post to a GitHub issue: three rows, newest first.', pros: ['C’s filter works as before, on bigger rows.'], cons: ['No grouping to show which repository has the most.'], basedOn: ['C'] } },
        { id: 'R2-1-none', name: '1 · no search results', src: `${R2}?o=1&q=zzz`, ...SMALL,
          note: { idea: 'No prototype matches: the message names the search, says what search looks at, and offers Clear search and Show all prototypes.', pros: ['Recovery is one click and says what was searched.'], cons: ['Two buttons when only search is applied.'], basedOn: ['B', 'C'] } },
      ],
    }, {
      title: 'States and the folded rail',
      note: 'One state per option here; every option has Empty, Loading, Failed and Folded in its strip.',
      items: [
        { id: 'R2-2-loading', name: '2 · loading', src: `${R2}?o=2&state=loading`, ...SMALL,
          note: { idea: 'Option 2 while prototype branches load: the tree says Loading prototypes…, the search field and chips are shown but disabled, and placeholder cards hold the grid.', pros: ['No jump when the cards arrive.'], cons: ['Controls that cannot be used yet.'], basedOn: ['A', 'B'] } },
        { id: 'R2-3-empty', name: '3 · no prototypes yet', src: `${R2}?o=3&state=empty`, ...SMALL,
          note: { idea: 'Option 3 with no standalone prototypes: the tree says how they appear and the gallery explains it, with no search or filter.', pros: ['Nothing to search is not offered.'], cons: ['The heading still opens an empty page.'], basedOn: ['A', 'B'] } },
        { id: 'R2-1-error', name: '1 · failed', src: `${R2}?o=1&state=error`, ...SMALL,
          note: { idea: 'Option 1 when listing branches fails: Retry in the tree, Try again on the page; map prototypes are unaffected.', pros: ['Failure stays in this section.'], cons: ['Two Retry controls for one request.'], basedOn: ['A', 'B'] } },
        { id: 'R2-folded', name: 'All · folded, flyout open', src: `${R2}?o=1&side=folded&fly=1`, ...SMALL,
          note: { idea: 'Folded, the beaker button opens A’s flyout with an All prototypes link to the gallery, then per repository a link to its filtered gallery followed by its prototypes. Same in all three options.', pros: ['Gallery and every prototype stay reachable folded.'], cons: ['The flyout is long with many prototypes; it scrolls.'], basedOn: ['A', 'B'] } },
      ],
    }, {
      title: 'Review',
      items: [{
        id: 'review-r2', kind: 'note', name: 'Design review',
        text: 'Round 2. Sources: round 1 of this canvas (sidebar.js, sidebar.css, data.js), whose shell copies src/ui/navigation.ts; src/ui/styles.css (segmented, seg, badge, input, proto-tile, proto-thumb, proto-open, tree-label, nav-tree-count, sheet, wf-head, empty); the owner’s notes on #392. round2.html loads the real styles.css and round 1’s sidebar.css; round2.css adds only p392r-* pieces. Browser checks, installed Chrome through playwright-core against tools/serve.mjs (sandbox CSP), 1280×800, all three options in light and dark, 314 scripted assertions passing with no page errors: 6 cards with three ◉ #N and three ⚡ T3 only tags; no horizontal overflow loaded, empty, loading, failed or folded; / focuses search with a computed 2px solid ring; typing with real key presses filters as you type and keeps focus (418, #405 → 1; field → 2; wayfinder → 3; “kestrel api” → 1; “t3 code” → 3), the count reads “3 of 6 prototypes”; zzz shows the no-results message; Escape clears the search; the Where notes go filter works with Enter and Space, keeps focus with a visible ring, and combines with search; a card title link shows a focus ring; the Prototypes heading (click and Enter) opens every prototype; a repository link in the tree opens the gallery filtered to it and is marked current; option 2’s repository chips and options 1 and 3’s scope chip change or clear that filter; the arrow beside a repository still folds its rows by keyboard and keeps focus; prototype pages for issue #418 and for a no-issue prototype show the right tag and Notes go to text; breadcrumbs return to the repository and full gallery; Empty hides search, Loading disables search, filters and chips and shows placeholders, Failed shows an alert, Try again goes Loading then Loaded; Folded shows the rail, the beaker opens the flyout with focus on All prototypes, Escape closes it and returns focus, and its repository link opens the filtered gallery. Present view of R2-1, R2-2 and R2-3 captured at 1280×800 and inspected by eye, with the board, option 1 no results, option 2 loading and dark, option 3 dark filtered, and the folded flyout. Text contrast computed against composited backgrounds: lowest 4.92:1 light (result count, chip group labels), 6.04:1 dark. Findings: the shipped .seg label (text-muted on wash) measures 4.43:1 in light; fixed in this canvas by giving the Where notes go labels text-secondary, and implementation needs the same; Fixed in this pass: option 2’s chips stayed clickable while loading, now disabled; the folded flyout repeated each repository name, now one link per repository. Option 2’s text band covers the foot of each poster. Not checked: screen reader output and the timing of the debounced result announcements, placeholder text contrast, non-text contrast of chip and tag borders, reduced-motion beyond the CSS rule, narrow and phone widths (the CSS has breakpoints but they were not exercised), Wayfinder’s own canvas viewer, the installed desktop app, real GitHub branch listing, how many prototypes a real account has, and search performance with real data. No option is picked.',
      }],
    }],
  }, {
    id: 'sidebar-section-round-3',
    title: 'Sidebar section · search and group by',
    round: 3,
    question: 'Big rows under a large search field, grouped by Repository or Latest: where should the Group by control sit?',
    sections: [{
      title: 'Two placements of Group by',
      note: 'Ramon chose R3-2. The Group by menu sits beside search. Search accepts titles, repositories and issue numbers. The sidebar tree scopes the gallery to one repository. Each large row keeps its issue number or T3 only tag.',
      items: [
        { id: 'R3-1', name: 'Group by beside the count (segmented)', src: `${R3}?o=1&group=repo`, ...DESK,
          note: {
            idea: 'A segmented “Group by: Repository | Latest” control at the right of the line under the search field, opposite the result count. Both choices are always visible; one click or Enter/Space switches. Shown grouped by repository.',
            pros: ['Both groupings are on screen, so the current one and the alternative are clear without opening anything.', 'One click to switch, and the same segmented control the app already uses (Where notes go in round 2, the map views).', 'The search field keeps the full width the owner liked.'],
            cons: ['The grouping buttons share a separate line with the result count.', 'A third grouping later (by issue, by age band) makes the control wider; past three it should become a menu.', 'The count and the control share a line that wraps in a narrow window.'],
            basedOn: ['R2-2', 'R2-3'],
          } },
        { id: 'R3-2', name: 'Group by menu beside search (compact)', src: `${R3}?o=2&group=latest`, ...DESK,
          note: {
            idea: 'A compact “Group by: Latest ▾” button at the right end of the search row opens a two-item menu (Repository, Latest, the current one checked). Under the field only the count and the order (“newest first”) are shown. Shown grouped by latest.',
            disposition: 'keep',
            feedback: 'Chosen in T3 Code on 2026-12-17. Put the Group by menu beside search.',
            pros: ['The search field and grouping sit together.', 'Room for more groupings later without changing the layout.', 'The button always names the current grouping.'],
            cons: ['The other choice is hidden until the menu opens; switching takes two clicks (or Enter, arrow, Enter).', 'The search field gives up about 190px of width to the button.', 'A menu is more to build and test than a segmented control (arrow keys, Escape, focus return, closing on Tab).'],
            basedOn: ['R2-2', 'R2-3'],
          } },
      ],
    }, {
      title: 'The other grouping, searching and scoping',
      note: 'The same fixtures at the same moments in both options. Every frame is live: type in the search field or change Group by.',
      items: [
        { id: 'R3-1-latest', name: '1 · grouped by latest', src: `${R3}?o=1&group=latest`, ...SMALL,
          note: { idea: 'Option 1 with Latest on: one list of six rows, newest first, with each row’s repository on its second line.', pros: ['Answers “what was I working on” at a glance.'], cons: ['Same-repository prototypes are apart.'], basedOn: ['R2-3'] } },
        { id: 'R3-2-repo', name: '2 · grouped by repository, menu open', src: `${R3}?o=2&group=repo&menu=1`, ...SMALL,
          note: { idea: 'Option 2 with its menu open and Repository checked: rows under wayfinder-map, field-notes and kestrel-api headings.', pros: ['The menu shows both choices and which is on.'], cons: ['The open menu covers the top of the first group.'], basedOn: ['R2-2', 'R2-3'] } },
        { id: 'R3-1-search', name: '1 · searching “field”, by repository', src: `${R3}?o=1&group=repo&q=field`, ...SMALL,
          note: { idea: 'Option 1 after typing field: only the field-notes group is left, with its two rows; the count reads “2 of 6 prototypes”.', pros: ['Groups with no match disappear, so the result stays compact.'], cons: ['A single group heading over two rows.'], basedOn: ['R2-2'] } },
        { id: 'R3-2-scope', name: '2 · wayfinder-map from the sidebar', src: `${R3}?o=2&group=latest&repo=RAbdelrhman%2Fwayfinder-map`, ...SMALL,
          note: { idea: 'Option 2 after clicking wayfinder-map in the sidebar tree: the heading and breadcrumb name the repository, the tree row is marked current, and “Show every repository” goes back. No chip.', pros: ['Repository narrowing lives only in the tree, as asked.'], cons: ['Nothing next to the search field says the gallery is narrowed; the heading and breadcrumb carry it.'], basedOn: ['R2-2', 'R2-3'] } },
        { id: 'R3-2-none', name: '2 · no search results', src: `${R3}?o=2&q=zzz`, ...SMALL,
          note: { idea: 'No prototype matches: the message names the search and offers Clear search (and Search every repository when narrowed).', pros: ['One-click recovery.'], cons: ['Group by stays on screen with nothing to group.'], basedOn: ['R2-2'] } },
      ],
    }, {
      title: 'States and the folded rail',
      note: 'One state per option here; both options have Empty, Loading, Failed and Folded in their strip.',
      items: [
        { id: 'R3-1-loading', name: '1 · loading', src: `${R3}?o=1&state=loading`, ...SMALL,
          note: { idea: 'Option 1 while prototype branches load: search and Group by shown but disabled, placeholder rows hold the list.', pros: ['No jump when the rows arrive.'], cons: ['Controls that cannot be used yet.'], basedOn: ['R2-2', 'R2-3'] } },
        { id: 'R3-2-empty', name: '2 · no prototypes yet', src: `${R3}?o=2&state=empty`, ...SMALL,
          note: { idea: 'Option 2 with no standalone prototypes: no search or Group by; the tree and the page say how prototypes appear.', pros: ['Nothing to search is not offered.'], cons: ['The heading still opens an empty page.'], basedOn: ['R2-3'] } },
        { id: 'R3-2-error', name: '2 · failed', src: `${R3}?o=2&state=error`, ...SMALL,
          note: { idea: 'Option 2 when listing branches fails: Retry in the tree, Try again on the page; map prototypes are unaffected.', pros: ['Failure stays in this section.'], cons: ['Two Retry controls for one request.'], basedOn: ['R2-2', 'R2-3'] } },
        { id: 'R3-1-folded', name: '1 · folded, flyout open', src: `${R3}?o=1&group=repo&side=folded&fly=1`, ...SMALL,
          note: { idea: 'Folded, as in round 2: the beaker button opens a flyout with All prototypes, then per repository a link to its gallery and its prototypes. Same in both options.', pros: ['Gallery and every prototype stay reachable folded.'], cons: ['The flyout scrolls with many prototypes.'], basedOn: ['R2-2', 'R2-3'] } },
      ],
    }, {
      title: 'Review',
      items: [{
        id: 'review-r3', kind: 'note', name: 'Design review',
        text: 'Round 3. Sources: rounds 1 and 2 of this canvas (sidebar.js, sidebar.css, round2.js, round2.css, data.js), whose shell copies src/ui/navigation.ts; src/ui/styles.css (segmented, seg, menu, menu-item, nav-popover, sheet, wf-head, proto-thumb, empty); the owner’s round 2 notes on #392. round3.html loads the real styles.css, sidebar.css and round2.css; round3.css adds only p392r3-* pieces, and round3.js reuses round 2’s sidebar and shell code unchanged. Browser checks, installed Chrome through playwright-core against tools/serve.mjs (sandbox CSP), 1280×800, both options in light and dark, 226 scripted assertions passing with no page errors: 6 rows newest first with three ◉ #N and three ⚡ T3 only tags; no filter chips, Where notes go control or repository chips on the page; no horizontal overflow loaded, grouped, empty, loading, failed or folded. Group by: option 1’s segmented control switches with Enter and Space, keeps focus with a computed 2px solid ring and sets aria-pressed; option 2’s menu opens with Enter (focus on the checked item) or ArrowDown, arrows move between items, Escape closes without changing the grouping and returns focus to the button, Enter selects, closes and returns focus, and an outside click or Tab closes it. Repository shows three groups with counts, newest first inside each. Search with real key presses: / focuses it, typing keeps focus and filters (field → 2 rows in one group, “2 of 6 prototypes”; 418, #405 → 1; wayfinder → 3; “kestrel api” → 1; “t3 code” → 3), zzz shows the no-results message and Clear search returns focus to the field, Escape clears. The grouping stays after searching, opening a prototype and returning by the breadcrumb, and through Loading, Empty, Failed and Try again. Sidebar: a repository in the tree opens its gallery, marked current, with “Show every repository” back; the Prototypes heading (Enter) opens everything; a no-issue and an issue (#418) prototype page show the right tag. Loading disables search and Group by and shows placeholder rows; Empty hides them; Failed shows an alert and Try again goes Loading then Loaded. Folded: the beaker opens the flyout with focus on All prototypes and Escape returns focus. Present view of R3-1 (grouped by repository) and R3-2 (latest) captured at 1280×800 and inspected by eye in light, with option 1 grouped and option 2’s open menu in dark, loading, folded and the board. Text contrast computed against composited backgrounds: lowest 4.92:1 light (result count, order text), 6.04:1 dark; Group by labels 6.50:1 light, 9.59:1 dark. Findings: option 2’s open menu covers the top of the first row; the scope from the sidebar is shown by the heading and breadcrumb only, not beside the search. Not checked: screen reader output (menu and radio announcements, debounced result count), placeholder text contrast, non-text contrast of borders, reduced motion, narrow and phone widths (breakpoints exist but were not exercised), Wayfinder’s own canvas viewer, the installed desktop app, real GitHub branch listing, and search or grouping with many repositories or real data. Ramon later chose R3-2.',
      }],
    }],
  }, {
    id: 'feedback-destination',
    title: 'Feedback destination · earlier examples',
    round: 1,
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
