// Select element picks the exact part clicked. Should there be a way to step out to its container and back?
const FRAME = { width: 1280, height: 800, boardWidth: 520 };
const TRY = 'The picker shown is a mock inside the page, so try it in Present view with Wayfinder’s own Select element tool off.';

window.CANVAS = {
  title: 'Select element: stepping to the parent',
  ticket: 391,
  question:
    'Select element now picks the exact part clicked (a title, an icon, a paragraph). Should there be a way to step out to the row, card or list around it, and back in, and which one?',
  sampleState:
    'One sample prototype for all three options: a Sessions screen with a labelled list of tappable rows (title and subtitle), a card with a heading and paragraph, buttons with an icon and text, and a delete dialog over a dimmed backdrop (Sample: Dialog open in the top strip, or click Delete session… with the tool off). Only the stepping behaviour differs.',
  sections: [
    {
      title: 'Options',
      note: 'Each frame is a working mock of the viewer’s canvas area with Select element on. Hover, press keys, click to save, and edit the note. The board shows each option’s first look; it changes as soon as you hover.',
      items: [
        {
          id: 'A',
          name: 'Keyboard stepping',
          src: 'variants/picker.html?o=A',
          ...FRAME,
          note: {
            idea: `While hovering with Select element on, Up arrow widens the outline to the next container (title, then row, list, card, screen) and Down arrow narrows it back toward the part under the pointer. A wrapper with the same box as the part inside it is skipped, so every press visibly changes the outline. Click or Enter saves what is outlined. The widened outline holds while the pointer stays inside it. Tab reaches each part and container too, and the arrows step from there. The only visible change from today is the hint line, which names the keys. ${TRY}`,
            pros: [
              'Small: two keys and a hint, no new control on screen',
              'Follows the browser DevTools convention for walking up and down the element tree',
              'Any later visible control (such as B’s path) can sit on top of it',
            ],
            cons: [
              'Keyboard only',
              'Undiscoverable without the hint line',
              'Does nothing for touch',
              'Cannot fix a selection after it is saved: delete the mark and pick again',
            ],
          },
        },
        {
          id: 'B',
          name: 'Clickable path plus keys',
          src: 'variants/picker.html?o=B',
          ...FRAME,
          note: {
            idea: `Everything in A, plus a clickable path in the note popover after saving, for example Sessions › Session history › list › row › title. The saved step is highlighted. Pointing at or focusing a step previews its outline on the canvas; clicking it retargets the saved mark to that ancestor, or back down to the part first clicked. The note and the mark number stay. The board shows a mark already saved on a row, so the path is there to try at once. ${TRY}`,
            pros: [
              'The most discoverable: the containers are named in front of you after every pick',
              'Can fix a saved selection without deleting and re-picking',
            ],
            cons: [
              'The largest change: keys, hint, and a path',
              'Adds a control to the note popover',
            ],
          },
        },
        {
          id: 'C',
          name: 'No step control (baseline)',
          src: 'variants/picker.html?o=C',
          ...FRAME,
          note: {
            idea: `Exact part only, as decided. Hovering outlines the deepest element under the pointer and a click saves it. To get a container you aim for its padding: the space beside a row’s title, between list rows, or around a card’s text. The hint line is today’s. Tab still reaches containers, as the real viewer’s targets do. ${TRY}`,
            pros: [
              'The smallest: nothing to build beyond the exact-part pick',
              'Nothing to learn',
            ],
            cons: [
              'A row versus its text stays a one-shot guess: a wrong pick means deleting the mark and trying again',
            ],
          },
        },
        {
          id: 'review',
          kind: 'note',
          name: 'Design review',
          boardWidth: 380,
          text: [
            'Sources inspected: src/ui/canvasFeedback.ts (tools, hint text, marks, popover, Escape), src/canvasBridge.ts (describe, hit test, Tab targets), src/canvasNotes.ts (mark titles), src/ui/canvasViewer.ts (viewer bar), src/ui/icons.ts, and the .vw-* and .cf-* rules and theme tokens in src/ui/styles.css, which the page links directly. Earlier picker: #210 r6-viewer.',
            'Themes and states checked in installed Chrome at 1280 × 800 (Playwright, channel chrome): light and dark, board and Present view, direct page. Hover on title, subtitle, icon, paragraph and row padding; Up through title, row, list, card, screen and Down back; outline holding through a small pointer move; save by click and Enter; note typing; Done; Delete; Escape closing popover and tool; E toggling the tool; dialog open (heading, dialog, backdrop); B retarget by click and by keyboard, with preview outline on pointing and focus. Narrow direct page at 760 × 640 dark: single column, wrapped hint, no horizontal overflow.',
            'Accessibility checks: keyboard only in all three (Tab to targets, Up/Down in A and B, Enter saves, focus moves to the note, Done returns focus to the mark, Escape returns focus to the tool); visible focus rings on tools, targets, path steps and popover buttons; live region announces steps, saves and retargets; path steps carry aria-current and full names. In Present view the frame takes focus when the pointer enters, so the arrow keys reach it.',
            'Findings: the hint pill and name label stay #1b1b1a in dark, as in the product, so they separate weakly from the dark plane. Sticky widening resets when the pointer leaves the widened box. The sample’s own buttons stay in the Tab order before the targets, as an iframe’s would.',
            'Not checked: inside Wayfinder’s own canvas viewer (sandboxed iframe plus bridge), screen readers, touch devices, contrast measured with a tool, and Windows high contrast.',
          ].join(' '),
        },
      ],
    },
  ],
};
