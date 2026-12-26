<p align="center"><img src="assets/wayfinder-icon.svg" alt="Wayfinder logo" width="96" height="96" /></p>

# wayfinder-map

An interactive map of a repo's wayfinder maps, served on localhost. Click a ticket
and T3 Code starts a thread on it, in its own worktree, already working.

Prototypes open inside Wayfinder too, in the desktop app and on localhost: compare
design options, open one full size, and pin notes that go to the prototype ticket,
without leaving for a browser. See [The in-app canvas](#the-in-app-canvas).

Works against any repo that keeps its wayfinder maps in GitHub Issues. Nothing about
it is specific to one project.

## What a wayfinder map is

A **map** is a GitHub issue labelled `wayfinder:map`. It holds the destination, the
notes, the decisions so far, and the fog. Its **tickets** are sub-issues, each
labelled `wayfinder:research`, `wayfinder:prototype`, `wayfinder:grilling` or
`wayfinder:task`. Tickets wait on each other through GitHub's native issue
dependencies.

This tool reads that structure and draws it. Nothing has to come from Wayfinder or a
particular skill: create the issues by hand, with `gh`, or with any agent, and they show
up. [docs/map-format.md](docs/map-format.md) lists everything Wayfinder reads, with a
copy-paste map body and the `gh` commands.

## Run it

Wayfinder has two entry points over the same local server: the desktop app, which
is how most people should launch it, and the `wayfinder-map` command for terminal
use and automation. Both need [`gh`](https://cli.github.com) on your PATH and logged
in. That is the only credential involved: no token to paste, no GitHub App, no config.

Home shows the active `gh` account and discovers repositories that contain maps.
You can always enter `owner/name` when discovery misses one. Repository and map
pages have bookmarkable URLs, and snapshots are isolated per repository in memory.

### Desktop app

Install Wayfinder from the Windows installer on the
[releases page](https://github.com/RAbdelrhman/wayfinder-map/releases) and open it
from the Start menu or the desktop shortcut. No terminal needed: it opens on Home.

Closing its window keeps Wayfinder in the system tray. The tray can reopen the
current page, go Home, start a new map, or quit. Quit stops the loopback server
and revokes the in-memory T3 Code session.

The first public release targets Windows 10 and Windows 11 on x64 and ARM64. Installers
are not code-signed, so Windows SmartScreen may warn on first install: choose **More info**
then **Run anyway**. Stable releases then update themselves in the background. `gh` remains an explicit prerequisite; if it
is missing or signed out, Home stays available and shows the diagnostic with a link
to install or sign in to GitHub CLI. Architecture-specific installed-flow gates are documented in
[`docs/release-windows.md`](docs/release-windows.md).

### Terminal

The command needs Node 22 or newer. Each release attaches it as an npm package,
`wayfinder-map-<version>.tgz`; install that straight from the release (it is not on
the npm registry, so `npx wayfinder-map` does not work):

```bash
npm install --global https://github.com/RAbdelrhman/wayfinder-map/releases/download/v0.1.0/wayfinder-map-0.1.0.tgz
```

Swap in the version you want. The command reports the same version as the desktop
app it was released with.

```bash
wayfinder-map                        # opens Home; inside a checkout, opens that repository
wayfinder-map --repo owner/name      # opens that repository's map list
wayfinder-map --no-open --port 0     # serves on a free port without opening a browser
wayfinder-map --version
```

It prints the address it serves on and runs until Ctrl+C. It never loads the desktop
shell.

### From a clone

```bash
bun install
bun run build
node dist/cli.js --repo owner/name   # the terminal command
bun run desktop                      # the desktop shell
```

Owner-test installers can be built for Windows x64 or ARM64. They are named
`Test-Setup.exe` and are not public stable releases:

```powershell
bun run package:win -- x64
bun run package:win -- arm64
```

On Windows, the packaged smoke gate installs and launches the artifact, verifies Home,
and confirms that quitting leaves no loopback server behind:

```powershell
bun run smoke:win -- x64
```

## What you see

Tickets are laid out left to right by dependency depth, so a ticket sits one column
right of whatever blocks it. Arrows are blocker edges: an amber arrow is still
holding the ticket up, a gray one is satisfied.

Ticket state is the only thing carrying color, and it always comes with an icon and
a word:

| State | Means |
|---|---|
| next | Open, unblocked, nobody assigned. Pick this up. |
| claimed | Open and unblocked, someone is on it. |
| blocked | Open, waiting on a ticket that is still open. |
| done | The issue is closed. |

Ticket type rides a monogram (R, P, G, T) rather than a fifth color, because four
categorical hues cannot clear the colorblind separation floor on a scatter of nodes.

The left panel carries the map's own prose: destination, fog, notes, decisions,
out of scope. A table view sits behind the Map/Table toggle for anyone who would
rather read rows than a graph, and for screen readers.

## Whose maps you see

A repository's map list shows the maps you opened, as the signed-in GitHub user, plus
the public maps you follow. Maps by anyone else stay out of the list. Being assigned to
a map or one of its tickets doesn't make it yours. A followed public map shows whatever
the author's role in the repository, so an outside contributor's map works too.
Following is per map and per login, stored in `~/.wayfinder-map/follows.json`. When
maps are left out, the page says how many, for example "12 maps from other people are
hidden."

Maps are **private** by default, and that includes every map made before this rule.
To make a map public, add this line on its own to the map issue's body on GitHub:

```
Visibility: public
```

Remove the line to make the map private again. Wayfinder never edits the issue for you.

Other people's public maps appear under **Public maps** at the bottom of the repository
page, each with its author and how many of its sub-issues are done. Choose **Follow** to
add a map to your list, and **Unfollow** to take it off. The choice is saved per login in
`~/.wayfinder-map/follows.json`, so it survives a restart. Private maps never appear in
this list. If the author of a map you follow makes it private again, it leaves your list;
if they make it public again, it comes back.

Private only hides a map inside Wayfinder. It is not access control. Every private map
carries the note "Private in Wayfinder only. If the repository is public, this issue
can still be read on GitHub." GitHub still decides who can read the issue.

## The in-app canvas

A prototype's design canvas opens inside Wayfinder. Click a tile and the canvas opens
from it, in the desktop app and on the localhost page alike. Opening a canvas never
sends you to the system browser.

![The viewer showing a design canvas with two Settings page options side by side, and the Feedback panel on the right](docs/images/in-app-canvas-board.png)

- **Compare.** The toolbar's option strip switches between the board and each option.
  Switching does not reload the canvas.
- **Open one full size.** An option fills the viewer, live and clickable. The viewer
  opens full window by default. The toolbar switches it to a side pane beside the live
  map, or a floating window you move and resize from any corner. **Settings › Appearance
  › Open canvases** sets which one a canvas opens in.
- **Pin notes.** Pin (P), Select element (E), Color picker (C) and Note (N) mark a
  spot, an element or a colour on the option you have open. Each mark carries your
  note, and the Feedback panel (F) lists them. Change the keys in **Settings › Keyboard
  shortcuts**.
- **Review and post.** Review shows the comment before it is sent. Post puts all the
  notes on the prototype's ticket as one comment, with each pin's option and location
  written out, so the agent that built the canvas can read it.
- **Go back.** Close or the browser's Back returns to the exact spot you were on in the
  map. Esc steps back the same way: it clears an open tool, returns from an option to
  the board, then closes the canvas.

![Option A open full size, with pin 1 on the Tasks and models section and its note in the Feedback panel](docs/images/in-app-canvas-pin.png)

You view and annotate in Wayfinder; you do not build or edit a canvas there, and the
viewer has no pick. The pick stays in the T3 Code thread, where you decide with the
agent. A canvas runs sandboxed, so its scripts cannot reach Wayfinder's API.

## Prototypes

Prototype tickets keep their prototype on a throwaway branch named
`prototype/<ticket>-<slug>`, e.g. `prototype/8-what-does-the-home-page-look-like`.
The hand-off prompt tells the agent to push there. If you work a prototype ticket by
hand, use the same name, because the name is the only way the tool finds it.

A prototype that asks a visual or UX question is built as a **design canvas**: a board
that lays the options out side by side (full pages, style directions, component sheets,
palettes, type, layered moodboards), each with a note giving its pros and cons. It can
have several pages, and any option opens full size. Each unrelated design task lives
in its own `prototypes/<task-id>/` directory. Ticket tasks use `<ticket>-<title-slug>`;
non-ticket tasks use a descriptive ID such as `onboarding-flow`. Existing boards,
including the legacy `prototypes/canvas/`, retain their content and URLs.
The options are described in `config.js`, and its `README.md` is the full reference.

For multi-screen flow comparisons, start with an Overview comparing the options,
then a separate named page per option containing its individual screens and
states. Keep phone-shaped Present views where relevant. Single-screen studies,
component sheets, palettes, and other non-flow canvases can keep a simpler
layout. See [Comparing flow options](prototypes/canvas/README.md#comparing-flow-options).

To add one, use the `design-canvas` skill:

```sh
bun run canvas:create onboarding-flow                 # fresh board; refuses an existing directory
bun run canvas:create 8-home-page --ticket 8           # keeps the ticket association
node prototypes/onboarding-flow/tools/check.mjs       # validates config and sandbox rules
node prototypes/onboarding-flow/tools/serve.mjs 4395   # use an unused preview port
```

The creation command copies the engine, never another task's config, variants, or
assets. Author the options in the new directory and follow its README. With the
external skill, always pass the explicit directory to `scaffold.mjs`. Continue an
existing board only for iterations of the same task, preserving previous rounds.
Inspect and share the exact canvas URL and visible preview before asking for a
choice. A preview server serves the checkout, so each board has a distinct URL
on the same port. Separate worktrees need separate servers and unused ports.
These local canvases need no issues, maps, T3 jobs, or pushes. The hosted gallery
still discovers ticket-associated `prototype/` branches. When a branch has several
canvases, all discovered boards have links, and the ticket's own directory takes
priority for its preview and variants.

Any other prototype carries `prototype-snapshot.html` at its branch root: the prototype
as one HTML file with its styles and script inlined, no paths starting with `/`, and no
calls to a server. The hand-off prompt asks for one or the other. Either is what lets
you open a prototype months later, after the app it was built in has moved on.

**Prototypes** is a gallery. Each tile shows the prototype running, scaled down, with
its ticket and the one-line decision it led to underneath. Click a tile and the
prototype opens in the [in-app canvas viewer](#the-in-app-canvas), live and clickable.
It lives in two places:
the beaker in a map's left rail shows that map's prototypes, and the repository page
links to every prototype across its maps. A prototype ticket's panel shows its tile
too.

The server reads the prototype off the branch through `gh` and serves it sandboxed, so
a prototype's scripts cannot reach the tool's API. A tile opens the design canvas when
the branch has one (an `index.html` with its `config.js` beside it), then the snapshot,
then any other standalone HTML page. With none of these, the tile says there is no preview.

## Starting a thread

Click a ticket, then **Open in T3 Code**. T3 Code gets a new thread on its own
worktree and branch (`wayfinder/<n>-<title>`, under `~/.t3/worktrees`), and the agent
is already reading the ticket. Done and blocked tickets have the button disabled,
with the reason.

A thread needs a checkout of the repo on disk, which Wayfinder finds rather than
assumes: the clone the CLI was launched in, then the clone you last picked for this
repository, then T3 Code's own projects. A candidate only counts once its remotes
resolve to the repository you are looking at. If none does, the ticket offers
**Choose local clone** (a folder picker, desktop app only) and the choice is
remembered in `~/.wayfinder-map/clones.json`, re-checked before every hand-off.

Under the hood it talks to the T3 Code server on this machine the way T3 Code's own
composer does. It gets a session token from T3 Code's own CLI
(`t3 auth session issue`), keeps it in memory, and revokes it when the tool exits.
Nothing leaves the machine.

When that is not possible it steps down one rung at a time, and the page says why
in one line:

1. **Running thread.** Needs T3 Code running and a verified clone of the repo.
2. **New empty thread, prompt on the clipboard.** Uses the desktop app's control
   socket, the same one `t3 app <path>` uses. Paste and hit enter.
3. **Prompt on the clipboard.** Works with no T3 Code at all.

**Copy prompt** always just copies. On Linux the clipboard goes through `wl-copy`,
`xclip` or `xsel`, whichever is installed.

### Picking the model

**Models** (the sliders icon in the left rail) sets a default model and reasoning level for three task
tiers: Simple, Mid and Hard. The list is whatever T3 Code can run right now, across
every provider you have enabled (Codex, Claude, Grok, OpenCode, Antigravity, …),
read live from T3 Code.

In the ticket panel, **Run as** switches the ticket between tiers, and the model
and reasoning below it can be changed for that one hand-off. Each ticket remembers
its tier; new tickets start on Mid. A tier with no default, or a model T3 Code no
longer offers, falls back to T3 Code's own default. The defaults live in the
browser's local storage.

### Start next

Open the map-name menu (the map's name in the breadcrumb) and choose **Start next · N ready** to hand
off every ticket that is next at once. A confirm list groups them as Ready, Needs you and Skipped:

- Each group lists the ticket holding up the most unfinished work first (then the longest chain, then the
  lowest number), and hand-offs start in that order. Auto map uses it too.
- Task, research and untyped tickets are ticked. Grilling and prototype tickets wait for you in the
  thread, so they start unticked as "Needs you" (tick one to include it).
- A ticket that already has a live hand-off (or is queued in a running batch) is skipped, and the row
  says why.
- Each row has one choice, **Auto** (the default), Simple, Mid or Hard. Under Auto the row shows the
  tier, the model and a one-line reason ("Hard → gpt-5.6-sol: touches 6 files") and who rated it;
  picking a tier yourself shows "your pick". A tier resolves to its model from **Models**.
- Auto rates each ticket from its type, the files and modules it names, risk words and blockers, and
  starts at Mid when the ticket says little. Under **Settings → Auto rates tickets** you can have a
  Codex or Claude model rate instead; if it can't, the rules do and the row says so. Auto skips a
  provider that T3 Code reports as not ready, or that hit a usage limit in the last 30 minutes, by
  using a harder tier's model from another provider. It never moves a ticket to an easier tier.
- At most 4 hand-offs run at once on this machine (change it under **Settings → Hand-offs at once**).
  The rest queue and start as slots free. Each ticket gets its own thread and worktree.

While a batch runs, a topbar control shows "N running · M queued" and a per-ticket list, with
**Stop the queue**. Cards show Starting or a dashed Queued chip. On the first usage-limit error the
batch stops, queued tickets go back to next, and the control turns red with when the limit resets.
Queued tickets start only while Wayfinder is open.

### Auto map

The same menu has an **Auto map** switch, off by default and set per map. While it is on, every ticket
the watcher reports as newly next is handed off with no click, through the same batch as Start next:
the per-machine cap applies and the rest queue. The map name shows a blue **auto** mark and next cards
read "auto map will start this".

- The first time you turn it on, a setup dialog explains this and has one **Tier** choice (Auto by
  default, where Auto rates each ticket and picks its tier and model, as in Start next). **Auto map settings…** reopens it.
- Grilling and prototype tickets start too, then stop at the first question or design choice and wait
  for you ("needs you").
- The first usage-limit error stops the batch, notifies you, and turns the auto map off until you turn
  it back on. With **Resume after limits** on (under Auto map in the same menu, off by default, set per
  map) it waits instead and starts again when the limit resets. The map name, the topbar control and the
  next cards say when. If the limit doesn't say when it resets, it checks every 30 minutes. One ticket goes
  first, and the rest follow once it has worked for two minutes or claimed its ticket. Tickets the limit cut
  off continue in the T3 Code threads they had, before anything new. The topbar
  control has **Resume now** and **Turn off auto map**. A batch you started yourself never resumes. The notice lands in the inbox and, in the desktop app, as an OS notification.
- The server runs it, so it keeps starting tickets with no page open, for example with the desktop app
  hidden in the tray, and for every map that has it on. The setting, the cap, the tier-to-model
  mapping and how Auto rates live in `~/.wayfinder-map/auto-maps.json`. It needs Wayfinder running:
  after a quit, the catch-up pass reports what became next but starts nothing.

## Prompt template

The default prompt names the repo, the map, the ticket, the map's destination and
the ticket body. It directs the agent into a ticket-specific git worktree before
claiming the ticket, then asks the agent to close it the way the wayfinder flow
does. Replace it with your own:

```bash
wayfinder-map --prompt ./my-prompt.txt
```

Placeholders: `{{repo}}`, `{{mapNumber}}`, `{{mapTitle}}`, `{{mapUrl}}`,
`{{destination}}`, `{{notes}}`, `{{decisions}}`, `{{fog}}`, `{{ticketNumber}}`,
`{{ticketTitle}}`, `{{ticketType}}`, `{{ticketState}}`, `{{ticketUrl}}`,
`{{ticketBody}}`, `{{ticketSlug}}`, `{{worktreeName}}`, `{{branchName}}`, `{{prototypeBranch}}`, `{{canvasDirectory}}`,
`{{baseBranch}}`, `{{worktreeSteps}}`, `{{typeSteps}}`, `{{blockedLine}}`.
`{{worktreeSteps}}` asks the agent to make its worktree, or tells it that T3 Code
already did. `{{typeSteps}}` tells the agent that grilling and prototype tickets are
human-in-the-loop: grill the user one question at a time and decide nothing without
them, and tells prototype agents which branch to push to and to build a design canvas (or a snapshot). It is empty for other types. An unknown one is left in the text rather than silently blanked,
so a typo is visible.

Grilling and prototype instructions are retained when a custom template omits
`{{typeSteps}}`. Blank templates for those ticket types use the complete default
prompt, including ticket and worktree context.

## Terminal options

```
--repo <owner/name>   Repository to open. Uses the one in --cwd, or Home when none.
--cwd <path>          Directory used to resolve the repo. Defaults to the shell's.
--port <number>       Port to serve on. Default 4478; 0 picks a free one.
--map-label <label>   Label that marks a map issue. Default wayfinder:map.
--type-prefix <text>  Prefix on a ticket's type label. Default wayfinder:.
--prompt <file>       Prompt template.
--no-open             Do not open a browser on start.
-v, --version         Print the version.
-h, --help            This text.
```

A `wayfinder-map.config.json` in the working directory sets the same keys. Flags win
over it.

### Different labels

Nothing assumes the word "wayfinder". Point it at whatever your repo uses:

```bash
wayfinder-map --map-label epic --type-prefix 'kind/'
```

Types still have to be one of research, prototype, grilling or task to get a
monogram. Anything else shows as untyped and still works.

## Falling back

Repos without sub-issues or issue dependencies still render. The tool reads children
from a task list or issue links in the map body, and blockers from a
`Blocked by: #4, #7` line, then says in the header bar that it did so.

## Phone app

The native Expo app lives in `mobile/`. Android personal build 1.1.0 includes
GitHub sign-in, live map browsing with a repository filter, Path / Tickets / Brief,
and ticket Overview / Links / Activity. Canvas viewing, live T3 sessions and push
notifications have separate implementation tickets.

See [mobile builds and installation](docs/mobile-builds.md) for the installed-build
history, exact APK/source/checksum records, verification, and the Android build
script. That record distinguishes the native app from the approved HTML prototypes.

## How it is put together

The CLI package has zero runtime dependencies. A Node HTTP server reads GitHub through `gh`, and the
page is plain TypeScript bundled by esbuild.

The server binds to loopback only and refuses any request carrying a foreign
`Origin`, because it shells out to `gh`, writes your clipboard and starts T3 Code
threads.

```
src/github.ts    gh calls to maps, tickets, blockers
src/mapBody.ts   the map body's sections, and the fallback parsers
src/layout.ts    dependency depth to x/y
src/prompt.ts    ticket to prompt
src/prototypes.ts prototype branch names and file URLs
src/t3.ts        the hand-off ladder
src/t3Api.ts     T3 Code server: session token, snapshot, thread commands, RPC
src/models.ts    T3 Code models to the picker catalog
src/ui/models.ts the model picker and tier defaults
src/t3App.ts     the desktop app's control socket
src/clipboard.ts clipboard per platform
src/server.ts    routes
src/home.ts      gh account state and scoped repository discovery
src/ui/          Home, repository list and map pages
```

```bash
bun run test        # vitest, including a smoke test of the packed and installed CLI
bun run typecheck   # tsc --noEmit
```

## License

MIT.
