# Wayfinder map

## Map boundaries

- Each ticket belongs to one map. Dependencies must stay within that map.
- Never reuse another map's ticket as a blocker or import it into this map's graph, counts, search, or ticket panel.
- Cross-map links are invalid data to repair, not a navigation feature to design around.

## Ready-message destinations

- When map work is ready or needs Ramon, include its exact Wayfinder destination and the current T3 thread reference supplied by T3. Never invent object, thread or environment IDs.
- Resolve an issue's GitHub `node_id` with `gh api repos/OWNER/REPO/issues/NUMBER --jq .node_id`. Share `https://wayfinder-links-pearl.vercel.app/open/map/ID` for maps and `/open/ticket/ID` on that same host for tickets; URL-encode opaque IDs. Stock T3 accepts these HTTPS links.
- Only advertise ticket/prototype destinations after confirming their native parent map. Standalone and body-only tickets keep their GitHub fallback; a body list alone does not establish native ownership.
- For a ready canvas, include `https://wayfinder-links-pearl.vercel.app/open/prototype/TICKET_NODE_ID?canvas=ENCODED_BOARD_PATH`. Omit `rev` to open newest. Add `rev=FULL_COMMIT_SHA` when linking the exact version reviewed; optional `page` and `item` address authored canvas IDs.
- Include the GitHub issue URL as a fallback. HTTPS destinations use verified mobile app associations or the desktop browser's Open in Wayfinder page. Native `wayfinder://` destinations remain supported, but do not use them as the primary link in stock T3. State whether proof came from browser or native device; a destination link is not proof the installed app supports it.
- When the Wayfinder canvas MCP server is configured, discover and use its `open_canvas` tool for an interactive canvas inside the conversation with saved feedback. Keep the exact HTTPS destination and GitHub fallback alongside it. Do not substitute an individual screen, a floating browser, or an `html_render` copy when persisted Wayfinder feedback is required. If the integration is unavailable, state that limitation rather than advertising a disconnected embed as the complete viewer.

## Tickets created outside a hand-off

- After creating a GitHub issue for this repo from a T3 Code thread, link it to that thread with T3's issue-link tool (`link_issue`). Wayfinder finds the thread for canvas notes through that link: "Send to T3 Code" appears only for a ticket Wayfinder handed off or one linked to exactly one thread.
- Link each issue from one thread, the one that should receive its notes. A delegated child leaves the link to its parent.
- Read a prototype ticket's comments (`gh api repos/OWNER/REPO/issues/N/comments`) before answering about its canvas. Notes posted from the viewer land there even when nothing reaches the thread.

## Subagent effort

- Start `gpt-6.3-astra` subagents and delegated tasks at `low` effort; default other delegated models to `medium`. Never use effort above `medium` without asking Ramon and receiving explicit approval for that task. Set the effort explicitly in the tool options; do not inherit a higher effort.

Tool output truncates at about 42 KB, and `src/ui/app.ts`, `src/server.ts`, `src/handOffTracking.ts` and `src/github.ts` exceed it: find symbols with `rg -n`, then read line ranges.

## Where each concern lives

- **Hand-offs** (ticket to T3 Code thread): `src/t3.ts` starts one down the thread, app, clipboard rungs; `src/t3Api.ts` talks to the T3 server; `src/handOffTracking.ts` stores and polls status (`HandOffStore`, `HandOffTracker`); `src/prompt.ts` builds the prompt and branch names; UI in `src/ui/handOffs.ts`.
- **Inbox and notifications**: `src/notificationTypes.ts` holds kinds and settings; `src/ui/notifications.ts` keeps the localStorage inbox behind `withInboxLock`; `src/ui/unifiedInbox.ts` merges alerts with watcher events; `src/ui/mapEventInbox.ts` keeps per-map event cursors; native toasts and the badge live in `src/desktop/main.ts` and `src/desktop/notificationBadge.ts`.
- **Map watcher**: `src/mapWatcher.ts` polls each open map (ETag, backoff); `src/mapWatch.ts` diffs tickets into `MapEvent`s and reads PR and check state; `src/mapWatchStore.ts` persists it. Design: `docs/design/map-watching.md`.
- **Auto map and Start next**: `src/startNext.ts` plans against the hand-off cap; `src/criticalFirst.ts` orders tickets by the work waiting on them; `src/startNextRunner.ts` runs batches and stops on usage limits; `src/autoMapService.ts` starts tickets as they become next; `src/autoPick.ts` and `src/autoCalibration.ts` choose tier and model; `src/autoMapStore.ts` persists. UI in `src/ui/startNext.ts`, `src/ui/autoMap.ts`. Design: `docs/design/parallel-hand-offs.md`, `docs/design/auto-tier-and-provider-usage.md`.
- **GitHub client**: `src/github.ts` wraps `gh` calls, rate-limit messages, and map, ticket and prototype fetches; `src/repositoryStore.ts` caches a repository's maps; `src/authFlow.ts` runs `gh auth` login and account switching.
- **Server routes**: `src/server.ts`, one `if` block per route: global routes match `path === '/api/…'`, per-repository routes match `scoped?.action` (`rg -n "path === '/api|scoped\?\.action" src/server.ts`); `startServer` wires the subsystems; `src/runtime.ts` boots the server and T3.
- **Desktop and updater**: `src/desktop/main.ts` (Electron window, tray, folder picker); `src/desktop/updater.ts` and `src/desktop/updaterPolicy.ts`. Releases: `docs/release-windows.md`.
- **Canvas prototypes**: `src/prototypes.ts` owns branch, route and variant rules; `src/server.ts` serves `/proto/` files via `parsePrototypeFilePath`; `src/canvasBridge.ts` runs inside the sandboxed frame; `src/ui/canvasViewer.ts` is the in-app viewer; `src/ui/prototypeBoard.ts` draws the board. Authoring a canvas: `prototypes/AGENTS.md`.
- **Pages**: map page `src/ui/app.ts`, Home `src/ui/home.ts`, Settings `src/ui/settingsPage.ts`. Phone app: `mobile/AGENTS.md`.

## Canvas authoring

For prototype flow comparisons, follow `prototypes/AGENTS.md` and the
`prototypes/canvas/README.md` section "Comparing flow options": an overview,
a named page per option, and individual screens/states on that page. Keep the
phone-shaped Present view where relevant; non-flow canvases stay flexible.

## Grilling tickets

For every Wayfinder grilling ticket, use T3 Code's structured question cards.
Discover the question skill/tool exposed in the current thread and read its
instructions. T3 supports Claude's `AskUserQuestion` and Codex's
`request_user_input`; use an exposed equivalent only when its instructions and
current mode permit it. With `request_user_input_async`, submit the card and
yield until the user's response arrives. Do not invent a skill/tool or use
`t3_pending_request_respond` to answer for the user. If no permitted card
mechanism is available, report the limitation and leave the decision and ticket open.

Ask exactly one question per card, with concrete options, a clearly marked
recommendation, and its tradeoff. Wait for an actual user response before the
next question, recording a decision, answering or closing the ticket, or
implementing the decision. Defaults, preselected options, silence, timeouts,
cancellations, empty results, and unsubmitted forms are not agreement.
The user owns every product decision. Grilling decides behavior; any new or
changed UI needs a prototype ticket and a prototype the user picks before implementation.

## Pull requests

- Check the diff against `CODING_STANDARDS.md`; `.github/workflows/claude-review.yml` applies it on every push once the `CLAUDE_CODE_OAUTH_TOKEN` secret is set.
- Sourcery reviews when a PR opens; CodeRabbit reviews only on request while the repo has under 10 stars. Request each re-review once, after your last push. Reply once per flagged line, even when a scanner flags it under two rules. Post any `/gemini` command from PowerShell: Git Bash rewrites a leading `/` into a Windows path.
