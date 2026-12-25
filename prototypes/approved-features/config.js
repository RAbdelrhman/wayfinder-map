/*
  Design options for five approved features, for Ramon to pick from. Not tied to a map or an issue.
  Check with: node prototypes/approved-features/tools/check.mjs
*/

// src stays a literal so Wayfinder can read each option's page.
const PHONE = { width: 390, height: 844, boardWidth: 300 };
const WEB = { width: 1440, height: 900, boardWidth: 520 };

window.CANVAS = {
  title: 'Options for the five approved features',
  question: 'Which option should be built for each feature? One pick per page: A, B, C, D and E.',
  sampleState:
    'Map #217 “A Wayfinder mobile app”, with its real tickets and blockers. “Half finished” rewinds it to 16 of 27 done; “nothing to start” is the map as it stands today. Nothing is sent, recorded or posted.',

  base: {
    stylesheets: ['../../src/ui/styles.css'],
    bodyClass: 'viz-root',
    surfaces: { plane: 'var(--plane)', surface: 'var(--surface-1)', line: 'var(--hairline)', text: 'var(--text-primary)', muted: 'var(--text-muted)' },
  },

  pages: [
    {
      id: 'overview',
      title: 'Overview',
      question: 'My pick for each feature. Open a feature’s own page to compare it with the others.',
      sections: [
        {
          title: 'Phone',
          note: 'The recommended option of each. Every frame is clickable.',
          items: [
            { id: 'A', name: 'What’s next first → A1', src: 'variants/phone.html?o=A1&s=half', ...PHONE, note: 'Can start now, already moving, waiting, then Done folded at the bottom. Others: A2 keeps the steps, A3 shows one ticket.' },
            { id: 'B', name: 'One canvas review → B1', src: 'variants/phone.html?o=B1&s=idle', ...PHONE, note: 'A mic and a text field under the canvas. Say a note, check it, save it, then post all of them once. Others: B2 is one long talk, B3 is a list with a mic per option.' },
            { id: 'C', name: 'Better ticket text → C1', src: 'variants/phone.html?o=C1&s=text', ...PHONE, note: 'Tables scroll sideways with the first column held still; screenshots sit in the text and enlarge on tap. Others: C2 turns rows into cards, C3 shows previews.' },
          ],
        },
        {
          title: 'Web',
          items: [
            { id: 'D', name: 'Open where work is → D1', src: 'variants/web.html?o=D1&s=open', ...WEB, note: 'The map opens at 100% on the running and next tickets. Fit, beside the zoom, shows everything. Others: D2 zooms out to all work, D3 opens the whole map with a list on top.' },
            { id: 'E', name: 'Resume after limits → E1', src: 'variants/web.html?o=E1&s=waiting', ...WEB, note: 'A switch under Auto map, per map, off until you turn it on. Others: E2 asks when a limit hits, E3 is one setting for every map.' },
          ],
        },
        {
          title: 'About this board',
          items: [
            {
              id: 'review',
              kind: 'note',
              name: 'Design review',
              boardWidth: 380,
              text: 'Drawn from the app’s own stylesheet, map layout, menus and icons, and the phone app’s current screens, with real tickets from #217. Checked in Chrome: all six pages open in the sandboxed board in light and dark, and A1, B1, C1, D1 and E1 were viewed full size in both. Clicked through: talk, stop, fix, save, review and post in B1 and B3; the long talk in B2; typing instead; microphone refused; Fit and back; image enlarge and Escape. No page errors. No sideways overflow on 14 phone screens at 320 px wide.',
            },
            {
              id: 'build',
              kind: 'note',
              name: 'Know before building',
              boardWidth: 380,
              text: 'A: “already moving” comes from claims on GitHub, not from a live session. B: needs a speech package the phone app does not have yet, so a new build. A canvas without a ticket, like this board, has no Post button on the phone today; its notes can only be copied or shared. E: turning auto map on already starts what is next, so resuming can reuse that. The reset time comes from the provider as text and can be missing, so it must be turned into a real time.',
            },
            {
              id: 'unchecked',
              kind: 'note',
              name: 'Not checked',
              boardWidth: 380,
              text: 'A real phone, real speech recognition, the phone’s own keyboard and permission windows, touch, screen readers, and measured contrast.',
            },
          ],
        },
      ],
    },

    {
      id: 'next-first',
      title: 'A · What’s next first',
      question: 'When a map opens on the phone, how should it put the tickets you can start first?',
      sections: [
        {
          title: 'A1 · Now, then the rest (recommended)',
          items: [
            {
              id: 'A1', name: 'Half finished', src: 'variants/phone.html?o=A1&s=half', ...PHONE,
              note: {
                idea: 'The Path tab groups by what you can do: Can start now, Already moving, Waiting (soonest first), and Done folded into one row at the bottom.',
                pros: ['Everything you can start is on the first screen', 'Smallest change: the same tiles and rows, regrouped'],
                cons: ['Tradeoff: the numbered steps go; “Needs #230” on each waiting ticket carries the order'],
              },
            },
            { id: 'A1-stuck', name: 'Nothing to start', src: 'variants/phone.html?o=A1&s=stuck', ...PHONE, note: 'One card says nothing can start and what changes that. Claimed tickets come straight after.' },
            { id: 'A1-done', name: 'Done unfolded', src: 'variants/phone.html?o=A1&s=done', ...PHONE, note: 'Tap Done to open the finished tickets in place.' },
          ],
        },
        {
          title: 'A2 · The path starts at now',
          items: [
            {
              id: 'A2', name: 'Half finished', src: 'variants/phone.html?o=A2&s=half', ...PHONE,
              note: {
                idea: 'Keeps the path from top to bottom. Finished steps shrink to one row, “Now” is marked green, and later steps are counted from today.',
                pros: ['You still see the order of the whole map', 'Finished work stays where it happened'],
                cons: ['Tradeoff: the finished row and longer list push the last tickets off the first screen'],
              },
            },
            { id: 'A2-stuck', name: 'Nothing to start', src: 'variants/phone.html?o=A2&s=stuck', ...PHONE, note: 'The Now step holds only claimed tickets, with one line on what comes next.' },
            { id: 'A2-done', name: 'Finished unfolded', src: 'variants/phone.html?o=A2&s=done', ...PHONE, note: 'Opening it pushes Now down the page until you fold it again.' },
          ],
        },
        {
          title: 'A3 · One next ticket',
          items: [
            {
              id: 'A3', name: 'Half finished', src: 'variants/phone.html?o=A3&s=half', ...PHONE,
              note: {
                idea: 'One large card with the next ticket and an Open button. Everything else is a folded row with a count.',
                pros: ['No choosing: the app names one ticket', 'The whole map fits on one screen'],
                cons: ['Tradeoff: the other three you can start are hidden behind a tap'],
              },
            },
            { id: 'A3-stuck', name: 'Nothing to start', src: 'variants/phone.html?o=A3&s=stuck', ...PHONE, note: 'The large card gives way to the same “Nothing to start right now”.' },
          ],
        },
        {
          title: 'Today, for comparison',
          items: [{ id: 'A0', name: 'Today', src: 'variants/phone.html?o=A0&s=half', ...PHONE, note: 'Six finished tickets fill the first screen under “Can start now or already moving”. The ones you can start are far below.' }],
        },
      ],
    },

    {
      id: 'canvas-review',
      title: 'B · One canvas review',
      question: 'How should you leave notes by voice on a canvas, and post them together?',
      sections: [
        {
          title: 'B1 · Talk bar under the canvas (recommended)',
          note: 'Tap the mic in B1 to run it. The words come from a script; nothing is recorded.',
          items: [
            {
              id: 'B1', name: 'Ready', src: 'variants/phone.html?o=B1&s=idle', ...PHONE,
              note: {
                idea: 'A large mic and a text field stay under the canvas. Tap, say one note about what you are looking at, check the text, save. Review gathers notes from every option and page.',
                pros: ['You see the option while you talk about it', 'Works for a whole option or one element', 'Each note is checked while it is fresh'],
                cons: ['Tradeoff: one tap to stop and one to save for every note', 'The bar takes space from the canvas; previous, next and Full screen give way to the option buttons and ···'],
              },
            },
            { id: 'B1-listen', name: 'Listening', src: 'variants/phone.html?o=B1&s=listen', ...PHONE, note: 'Words appear as you say them; the lighter ones may still change. Stop goes to the text, never to GitHub.' },
            { id: 'B1-edit', name: 'Check the text', src: 'variants/phone.html?o=B1&s=edit', ...PHONE, note: 'Fix it by typing, or tap the mic to add more. Typing a note opens this same field, empty.' },
            { id: 'B1-element', name: 'Note on one element', src: 'variants/phone.html?o=B1&s=element', ...PHONE, note: 'Pick an element, then tap it on the canvas. The bar says what the note is on.' },
            { id: 'B1-silent', name: 'Nothing heard', src: 'variants/phone.html?o=B1&s=silent', ...PHONE, note: 'Says nothing was saved. Try again, or type.' },
            { id: 'B1-denied', name: 'Microphone off', src: 'variants/phone.html?o=B1&s=denied', ...PHONE, note: 'Typing becomes the main button, so the review never stops here.' },
            { id: 'B1-review', name: 'Review', src: 'variants/phone.html?o=B1&s=review', ...PHONE, note: 'Every note, grouped by option. Edit, delete, copy or share, then post them together.' },
          ],
        },
        {
          title: 'B2 · Talk through the canvas',
          items: [
            {
              id: 'B2', name: 'Ready', src: 'variants/phone.html?o=B2&s=idle', ...PHONE,
              note: {
                idea: 'One long recording. Talk and switch options as you go; each sentence lands on the option that was on screen. Then check everything on one page.',
                pros: ['Closest to thinking out loud', 'Fewest taps for a canvas with many options'],
                cons: ['Tradeoff: a sentence said just after switching can land on the wrong option, so you may have to move notes', 'Phones stop listening after a pause, so the app has to restart it', 'Notes on one element are not possible by voice'],
              },
            },
            { id: 'B2-listen', name: 'Listening on R1', src: 'variants/phone.html?o=B2&s=listen', ...PHONE, note: 'The line above the words says where the note goes.' },
            { id: 'B2-listen2', name: 'Switched to R2', src: 'variants/phone.html?o=B2&s=listen2', ...PHONE, note: 'Still listening. What you said on R1 is kept above.' },
            { id: 'B2-check', name: 'Check your notes', src: 'variants/phone.html?o=B2&s=check', ...PHONE, note: 'Edit in place, move a note to another option, or talk about one that was missed. Always shown before posting.' },
            { id: 'B2-silent', name: 'Nothing heard', src: 'variants/phone.html?o=B2&s=silent', ...PHONE, note: 'Same words as B1.' },
            { id: 'B2-denied', name: 'Microphone off', src: 'variants/phone.html?o=B2&s=denied', ...PHONE, note: 'Type notes opens the page with a note per option.' },
          ],
        },
        {
          title: 'B3 · Review list with a mic each',
          items: [
            {
              id: 'B3', name: 'Ready', src: 'variants/phone.html?o=B3&s=idle', ...PHONE,
              note: {
                idea: 'The canvas gets one Review button. It opens a list of every option with its picture, its notes and its own mic.',
                pros: ['You see which options still have no note', 'The canvas screen stays clean'],
                cons: ['Tradeoff: you talk about a small picture, not the option you were just using', 'No notes on one element'],
              },
            },
            { id: 'B3-listen', name: 'Listening', src: 'variants/phone.html?o=B3&s=listen', ...PHONE, note: 'A page of its own, with large words.' },
            { id: 'B3-edit', name: 'Check the text', src: 'variants/phone.html?o=B3&s=edit', ...PHONE, note: 'Same field and buttons as B1.' },
            { id: 'B3-silent', name: 'Nothing heard', src: 'variants/phone.html?o=B3&s=silent', ...PHONE, note: 'Try again, or type.' },
            { id: 'B3-denied', name: 'Microphone off', src: 'variants/phone.html?o=B3&s=denied', ...PHONE, note: 'Typing becomes the main button.' },
            { id: 'B3-review', name: 'Review filled in', src: 'variants/phone.html?o=B3&s=review', ...PHONE, note: 'The list is also the review. Tap a note to edit it.' },
          ],
        },
        {
          title: 'Shared by B1, B2 and B3',
          note: 'The first time you tap the mic, and the way out to GitHub.',
          items: [
            { id: 'BS-ask', name: 'First time', src: 'variants/phone.html?o=B1&s=ask', ...PHONE, note: 'Shown once, before the phone asks. Says plainly that Android may send speech to Google.' },
            { id: 'BS-permission', name: 'Phone’s permission', src: 'variants/phone.html?o=B1&s=os', ...PHONE, note: 'A stand-in for the phone’s own question; Wayfinder cannot change its look. iOS also asks about speech recognition.' },
            { id: 'BS-confirm', name: 'Confirm and post', src: 'variants/phone.html?o=B1&s=confirm', ...PHONE, note: 'The whole comment, in the form Wayfinder already posts. Only this button posts; there is no voice command for it.' },
            { id: 'BS-posted', name: 'Posted', src: 'variants/phone.html?o=B1&s=posted', ...PHONE, note: 'One comment on the ticket. If posting fails, the notes stay in Review.' },
          ],
        },
      ],
    },

    {
      id: 'ticket-text',
      title: 'C · Better ticket text',
      question: 'How should tables and screenshots read inside a ticket on the phone?',
      sections: [
        {
          title: 'C1 · In the text, full width (recommended)',
          items: [
            {
              id: 'C1', name: 'Tables', src: 'variants/phone.html?o=C1&s=text', ...PHONE,
              note: {
                idea: 'A wide table scrolls sideways inside its own frame while the first column stays put. Screenshots sit in the text at full width.',
                pros: ['Looks like the ticket on GitHub', 'You can still compare rows and columns', 'No extra screens for tables'],
                cons: ['Tradeoff: you see about three columns at a time and have to swipe for the rest'],
              },
            },
            { id: 'C1-slid', name: 'Table swiped', src: 'variants/phone.html?o=C1&s=slid', ...PHONE, note: 'The first column stays, so you know which row you are on. The faded edge means there is more.' },
            { id: 'C1-images', name: 'Screenshots', src: 'variants/phone.html?o=C1&s=images', ...PHONE, note: 'Cropped to a set height so a tall phone screenshot does not fill the ticket. Tap to see it all.' },
            { id: 'C1-fail', name: 'Image can’t load', src: 'variants/phone.html?o=C1&s=fail', ...PHONE, note: 'Keeps the caption, so you know what is missing.' },
          ],
        },
        {
          title: 'C2 · Rows as cards',
          items: [
            {
              id: 'C2', name: 'Tables', src: 'variants/phone.html?o=C2&s=text', ...PHONE,
              note: {
                idea: 'A wide table becomes one card per row, with column names beside the values. Two-column tables stay tables. Screenshots are small rows.',
                pros: ['No sideways scrolling', 'Every value is readable'],
                cons: ['Tradeoff: long, and hard to compare one column across rows', 'Screenshots are too small to read without a tap'],
              },
            },
            { id: 'C2-images', name: 'Screenshots', src: 'variants/phone.html?o=C2&s=images', ...PHONE, note: 'Small pictures with their captions.' },
            { id: 'C2-fail', name: 'Image can’t load', src: 'variants/phone.html?o=C2&s=fail', ...PHONE, note: 'The row stays, with Try again.' },
          ],
        },
        {
          title: 'C3 · Preview, then full screen',
          items: [
            {
              id: 'C3', name: 'Tables', src: 'variants/phone.html?o=C3&s=text', ...PHONE,
              note: {
                idea: 'A wide table shows its first rows and an Open table button. Screenshots sit two to a row.',
                pros: ['Long tickets stay short', 'The full-screen table has the most room'],
                cons: ['Tradeoff: reading a table always means leaving the text'],
              },
            },
            { id: 'C3-table', name: 'Table open', src: 'variants/phone.html?o=C3&s=table', ...PHONE, note: 'Scrolls both ways with the first column held still.' },
            { id: 'C3-fail', name: 'Image can’t load', src: 'variants/phone.html?o=C3&s=fail', ...PHONE, note: 'Same message in half the width.' },
          ],
        },
        {
          title: 'Shared by C1, C2 and C3',
          items: [
            { id: 'CS-open', name: 'Image enlarged', src: 'variants/phone.html?o=C1&s=open', ...PHONE, note: 'Tap any screenshot. The whole picture, on black in both themes.' },
            { id: 'CS-zoom', name: 'Zoomed in', src: 'variants/phone.html?o=C1&s=zoom', ...PHONE, note: 'Pinch or double tap on the phone. Here, click the picture.' },
          ],
        },
        {
          title: 'Today, for comparison',
          items: [{ id: 'C0', name: 'Today', src: 'variants/phone.html?o=C0&s=text', ...PHONE, note: 'Tables show as raw text with bars; screenshots are only links.' }],
        },
      ],
    },

    {
      id: 'open-on-work',
      title: 'D · Open where work is',
      question: 'Where should a map open on the web, and how does Fit work?',
      sections: [
        {
          title: 'D1 · Open on the work, at 100% (recommended)',
          items: [
            {
              id: 'D1', name: 'Opens', src: 'variants/web.html?o=D1&s=open', ...WEB,
              note: {
                idea: 'Opens at 100% on the largest group of running and next tickets that fits on screen. A small button points to any others. Fit sits after the zoom.',
                pros: ['Cards are readable at once', 'One new button', 'Clicking 100% brings you back to the work'],
                cons: ['Tradeoff: when work is spread out, some of it starts off screen, behind “2 more next”'],
              },
            },
            { id: 'D1-fit', name: 'Fit pressed', src: 'variants/web.html?o=D1&s=fit', ...WEB, note: 'The whole map. Press Fit again to go back to the work.' },
          ],
        },
        {
          title: 'D2 · Zoom to all the work',
          items: [
            {
              id: 'D2', name: 'Opens', src: 'variants/web.html?o=D2&s=open', ...WEB,
              note: {
                idea: 'Zooms out just enough to show every running and next ticket. A Work / Fit switch beside the zoom moves between the two views.',
                pros: ['Nothing you can start is off screen', 'Both views are always one click away'],
                cons: ['Tradeoff: the text size changes per map; this one opens at 63%, which is small'],
              },
            },
            { id: 'D2-fit', name: 'Fit pressed', src: 'variants/web.html?o=D2&s=fit', ...WEB, note: 'The switch shows which view you are in.' },
          ],
        },
        {
          title: 'D3 · Whole map, with a list of work',
          items: [
            {
              id: 'D3', name: 'Opens', src: 'variants/web.html?o=D3&s=open', ...WEB,
              note: {
                idea: 'Opens already fitted, with finished tickets faded. A Now strip lists running and next tickets; click one to go to it.',
                pros: ['You see the whole map and the work together', 'Titles are readable in the strip at any zoom'],
                cons: ['Tradeoff: cards on a big map are too small to read, and the strip covers the top of it'],
              },
            },
            { id: 'D3-jump', name: 'Clicked #235', src: 'variants/web.html?o=D3&s=jump', ...WEB, note: 'Goes to the ticket at 100%. Fit returns to the whole map.' },
          ],
        },
        {
          title: 'Today, for comparison',
          items: [{ id: 'D0', name: 'Today', src: 'variants/web.html?o=D0&s=open', ...WEB, note: 'Opens at the top left, on finished tickets.' }],
        },
      ],
    },

    {
      id: 'resume-after-limits',
      title: 'E · Resume after limits',
      question: 'Where do you turn this on, and how does a waiting map look?',
      sections: [
        {
          title: 'E1 · A switch under Auto map (recommended)',
          items: [
            {
              id: 'E1', name: 'Turn it on', src: 'variants/web.html?o=E1&s=on', ...WEB,
              note: {
                idea: 'Resume after limits sits under Auto map in the map menu, off until you turn it on. While it waits, the map name, the queue button and the tickets all say when it starts again.',
                pros: ['Lives with the thing it changes', 'You choose per map', 'Uses the marks and panel you already have'],
                cons: ['Tradeoff: you set it on every map, before a limit happens'],
              },
            },
            { id: 'E1-setup', name: 'First-time dialog', src: 'variants/web.html?o=E1&s=setup', ...WEB, note: 'The same switch, off, when you first turn on Auto map.' },
            { id: 'E1-wait', name: 'Waiting', src: 'variants/web.html?o=E1&s=waiting', ...WEB, note: 'Resume now and Turn off auto map are both there.' },
            { id: 'E1-unknown', name: 'Reset time unknown', src: 'variants/web.html?o=E1&s=unknown', ...WEB, note: 'Checks every 30 minutes and shows the next check. The 30 minutes is my proposal.' },
            { id: 'E1-resumed', name: 'Resumed', src: 'variants/web.html?o=E1&s=resumed', ...WEB, note: 'A message says so, and the queue carries on with the tickets that went back to next.' },
          ],
        },
        {
          title: 'E2 · Ask when it happens',
          items: [
            {
              id: 'E2', name: 'A limit hits', src: 'variants/web.html?o=E2&s=on', ...WEB,
              note: {
                idea: 'Auto map still turns off at a limit, as today. The panel then offers Resume at 4:00 PM, with a box to always do this.',
                pros: ['Nothing to set up first', 'You decide knowing the reset time'],
                cons: ['Tradeoff: if you are away when the limit hits, nothing resumes the first time'],
              },
            },
            { id: 'E2-wait', name: 'Waiting', src: 'variants/web.html?o=E2&s=waiting', ...WEB, note: 'After you click Resume at 4:00 PM.' },
            { id: 'E2-unknown', name: 'Reset time unknown', src: 'variants/web.html?o=E2&s=unknown', ...WEB, note: 'You choose when it tries again.' },
            { id: 'E2-resumed', name: 'Resumed', src: 'variants/web.html?o=E2&s=resumed', ...WEB, note: 'Same as E1.' },
          ],
        },
        {
          title: 'E3 · One setting for every map',
          items: [
            {
              id: 'E3', name: 'Turn it on', src: 'variants/web.html?o=E3&s=on', ...WEB,
              note: {
                idea: 'One switch in Settings, under Tasks & models. A waiting map shows a bar across the page with the time left.',
                pros: ['Set once', 'The bar is hard to miss'],
                cons: ['Tradeoff: no choice per map, and every auto map can start again at the same moment', 'The bar takes a row from the map while it waits'],
              },
            },
            { id: 'E3-wait', name: 'Waiting', src: 'variants/web.html?o=E3&s=waiting', ...WEB, note: 'The bar has the reason, the time and both buttons.' },
            { id: 'E3-unknown', name: 'Reset time unknown', src: 'variants/web.html?o=E3&s=unknown', ...WEB, note: 'Checks every 30 minutes, like E1.' },
            { id: 'E3-resumed', name: 'Resumed', src: 'variants/web.html?o=E3&s=resumed', ...WEB, note: 'The bar turns green until you dismiss it.' },
          ],
        },
      ],
    },
  ],
};
