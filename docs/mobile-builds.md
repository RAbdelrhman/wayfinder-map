# Mobile builds and phone installation

Read this file before telling Ramon that a mobile build does not exist. Design
prototypes, native implementation, and an APK installed on a phone are separate
deliverables. A closed prototype ticket does not mean its native screens shipped.

## Build history

| Version | Source | Installed proof | Included behavior |
| --- | --- | --- | --- |
| 1.0.0 / 1 | PR #351, source `30ad162`, merged as `63a598a` | Samsung SM-S936U, 2026-10-27. APK installation succeeded; compass launcher icon and GitHub sign-in as RAbdelrhman verified. | Sign-in and account settings. Maps was a placeholder. |
| 1.1.0 / 2 | `fb3be672cce1d2acbbedfcaf6dacd5b9727ac082`, #229 implementation | Samsung SM-S936U, 2026-10-27 15:56 UTC. Install succeeded, existing sign-in retained; repository filtering, map tabs, ticket tabs and issue-link navigation exercised. | Approved #223 R-C2, M-C, and T-C with live GitHub data. |
| 1.1.1 / 3 | `2455d99bc1034d14e8b24dd6d5116664e06687b3`, PR #352 review fixes | Samsung SM-S936U, 2026-10-27 16:30 UTC. Wireless `adb install -r` succeeded after USB disconnected; dumpsys confirms 1.1.1 / 3. Existing sign-in, live Maps, and #217 Path with 21 tickets verified. | Access-failure cache eviction, missing-link recovery, fresh environment bundling, unique APK archives and installation manifests. |
| 1.2.0 / 4 | Working tree based on `ebda6a1`, #229 public-follow work in progress | Samsung SM-S936U, 2026-10-27. USB upgrade succeeded and dumpsys confirms 1.2.0 / 4. GitHub initially returned 401 for the retained token. After Ramon signed back in, a refreshed Maps list, #217 Path and #218 Overview loaded from GitHub. Other-author following is not yet verified. | Work in progress for the selected #353 public-map discovery, account-local follows, and share entry. |
| 1.2.1 / 5 | Clean source `f9818d40c831a83e877ac404c8ef6c109c9f0ddf`, combined public follows and app links | Samsung SM-S936U, 2026-10-29 20:09 EDT. Native build and upgrade succeeded; dumpsys confirms 1.2.1 / 5. Sign-in as RAbdelrhman retained, live Maps loaded, and `wayfinder://map?repo=RAbdelrhman%2Fwayfinder-map&number=217` opened #217 Path with 25 tickets. | #353 public discovery/follows/share entry, #359 selected unreadable-follow states, strict map links with sign-in destination retention, and outbound native T3 thread links. |
| 1.2.3 / 7 | Clean source `371809c8b50d2d0a061e2232d93e304fc00dac22` | Samsung SM-S936U, USB upgrade succeeded, sign-in retained; repository filter, #217 Path, #229 Overview/Links/Activity, followed public map and persistent Unfollow verified. | Completed #229 phone acceptance, plus app links. |
| 1.3.0 / 8 | Clean source `2e4348a4649d3a3c798011035d9908cfcabee4c6` | Samsung SM-S936U, USB upgrade succeeded on 2026-10-29. Android confirms 1.3.0 / 8. Opened #366's actual canvas, switched R1/R2 and pages, used More → Notes and zoom/fit, and retained typed prototype text through entering/exiting full screen. | Approved #226 R2A native canvas viewer, per-account immutable GitHub packages, embedded sandbox resources. Typed replies shown inside #366 remain a prototype; real T3 sending is not included. |
| 1.3.1 / 9 | Clean source `76e8e6cb88ca7c42fe7bb88814b08a82b85fc271` | Android build passed in 9m 34s on 2026-10-30. Not installed; superseded by 1.3.2 below. | Initial RepoID, MapID, TicketID and PrototypeID destinations with sign-in retention. |
| 1.3.2 / 10 | Clean source `48b382aa4bad093d68cc235e557ba3ee1fe8f985` | Samsung SM-S936U, USB upgrade succeeded on 2026-10-30; Android confirms 1.3.2/code 10. Sign-in retained. RepoID filtering, MapID #217, TicketID #366, pinned and newest PrototypeID links, page/item selection and a Wayfinder Activity link into this exact T3 thread passed on the phone. | Object-ID destinations and review fixes. Fixed canvas revisions work without a current branch; explicit boards prove ticket identity from pinned config; offline fallback cannot substitute another revision or board. Includes the 1.3.0 canvas viewer. T3 chat still requires the companion T3 client update. |
| 1.3.3 / 11 | Clean source `34d5530c06f7d0bd28ea6f9772d19bd73d7de1d1` | Native build passed in 11m 59s. Samsung USB upgrade succeeded at 2026-10-30 06:29 UTC; Android confirms 1.3.3/code 11. Existing session retained; pinned R1 canvas and page/item, live #366 Activity and its link into the exact T3 conversation passed. | Retains a manifest beside each revision's files, reads pinned manifests from their revision, and changes the newest pointer only for newest opens. Two regression cases prove saved A survives newest B and an unsaved pin never substitutes B. Physical offline recovery is Not Verified. |
| 1.4.0 / 12 | Clean source `8eef6caa8aaced2cc077597e8d431b0f6240ba34` | Native build passed in 9m 27s. Samsung USB upgrade succeeded on 2026-10-30; Android confirms 1.4.0/code 12 and GitHub sign-in is retained. Domain ownership is verified by Android, but its user preference lists this host as disabled. USB then disconnected; enabling that preference and stock-T3 click acceptance remain pending. | Exact-origin HTTPS destinations, Android verified App Link intent filters, iOS associated-domain configuration and stock-T3-compatible ready prompts. Public Android association file is live and matches the signing certificate. |
| 1.5.0 / 13 | Local source `430c7497` | Local archive only. No confirmed installation or publication. | Intermediate pairing and starts build. |
| 1.6.0 / 14 | Clean source `b1359d6f6ac90898f1c5ea225c5f97be8fdeb792` | ARM64 assembly and signature verification passed. No physical phone installation recorded. | GitHub session recovery, Maps and Prototypes, touch feedback, paired starts and read-only sessions, Android updates. |
| 1.6.2 / 16 | Clean source `c69abf7f32161cd1676d807de58dbf4483ac928f`, PR #413 | ARM64 release build passed in 15m 10s; signer matches 1.6.1. The fix was exercised on an Android 15 emulator through a debug harness of the same canvas code. No physical phone installation recorded. | Canvas frames over the 2 MiB WebView URL limit, runtime-built photo paths, and visible missing-file notices. |
| 1.6.3 / 17 | Clean source `cc8dbb0939a5622fb15a2650ccacb2ed8eb41dc3`, PR #414 | ARM64 release build passed in 19m 56s; signer matches 1.6.2. Taps and picking were checked in desktop Chrome against the same canvas host. No physical phone installation recorded. | Fixes 1.6.2's invisible failure layer that blocked every tap and scroll on canvas options, and clears that notice when a slow option finishes. |
| 1.6.4 / 18 | Clean source `3bf476e7981c0bb09fccfa1d3b4b0559174a0ac9`, PR #415 | ARM64 release build passed over several resumed Gradle runs on an overloaded PC; signer matches 1.6.3. CI started this source on an iOS simulator. No physical phone installation recorded. | Renews the GitHub sign-in instead of signing out after 8 hours. |
| 1.7.0 / 19 | Clean source `89cb4ccf3e41363ed7ad8c62b04bfa195a1d71b0`, PR #427 | ARM64 release build passed in 42m 14s; signer matches 1.6.4. CI started this source on an iOS simulator. No physical phone installation recorded. | Whole-canvas review with voice notes (#422), what's next first and richer ticket text (#425), faster maps that refresh on return (#420), phone bug fixes (#418). |

### Android 1.7.0

The latest [1.7.0 APK](https://github.com/RAbdelrhman/wayfinder-map/releases/download/mobile-v1.7.0-89cb4cc/Wayfinder-1.7.0-89cb4ccf-86812fee242e49e5a30e0feda37b51e7-arm64.apk)
is version code 19 from clean source `89cb4ccf3e41363ed7ad8c62b04bfa195a1d71b0`.
Its SHA-256 is `84d8e15e86571cd607a1c51276ddb232d86943553b6441d5d515b936e35e5725`.
It keeps the 1.6.4 package and signing certificate. The app's own update check,
run against the live release, offers it to 1.6.3 and 1.6.4.

It is the first build with a speech package and Android's `RECORD_AUDIO`
permission. Real speech recognition, the first words of a voice note, pinch and
scroll on ticket images, and a physical phone installation are Not Verified.

### Android 1.6.4

The [1.6.4 APK](https://github.com/RAbdelrhman/wayfinder-map/releases/download/mobile-v1.6.4-3bf476e/Wayfinder-1.6.4-3bf476e7-2d882209546c447f848398774d44401f-arm64.apk)
is version code 18 from clean source `3bf476e7981c0bb09fccfa1d3b4b0559174a0ac9`.
Its SHA-256 is `1c844be90ff0d76d87ceecdb4f33cc20852d8e604336aaac85fb4f5ccba1e893`.
It keeps the 1.6.3 package and signing certificate.

It saves GitHub's refresh token and renews the 8-hour access token itself. Anyone
upgrading signs in once more, because older versions never saved that token. See
[mobile-sign-in.md](mobile-sign-in.md). A real renewal against GitHub and a
physical phone installation are Not Verified. It does not include #418 or #420,
which merged after this source.

### Android 1.6.3

The [1.6.3 APK](https://github.com/RAbdelrhman/wayfinder-map/releases/download/mobile-v1.6.3-cc8dbb0/Wayfinder-1.6.3-cc8dbb09-4b4f956840934d23a016390abb142cdf-arm64.apk)
is version code 17 from clean source `cc8dbb0939a5622fb15a2650ccacb2ed8eb41dc3`.
Its SHA-256 is `7b2df2d6382453129a2d36366fecfd08f3dcfd057e348fddd4a58c6901328a96`.
It keeps the 1.6.2 package and signing certificate.

In 1.6.2 the hidden "didn't load" notice still had a `display` rule, so it
covered every canvas option and swallowed taps and scrolls. 1.6.3 shows it only
when it is not hidden, and hides it when a slow option reports ready.
`npm run test:mobile-canvas-frames` now taps the option in desktop Chrome, and
`mobile/src/canvas/host.test.ts` rejects a `display` rule on hidden elements.
Touch and scrolling on a physical phone are Not Verified.

### Android 1.6.2

The [1.6.2 APK](https://github.com/RAbdelrhman/wayfinder-map/releases/download/mobile-v1.6.2-c69abf7/Wayfinder-1.6.2-c69abf7f-5e1683edf72f457e8b094f21382b19ff-arm64.apk)
is version code 16 from clean source `c69abf7f32161cd1676d807de58dbf4483ac928f`.
Its SHA-256 is `a1e205947575fe1a376bdee398182112e36ad2d7d14023658413dc7bc6d113e2`.
It keeps the 1.6.1 package and signing certificate.

It renders canvas frames whose photos used to exceed Android WebView's 2 MiB
URL limit. A debug harness ran the real `CanvasStage` WebView on an Android 15
emulator. It rendered the akhlas-kago#3 Round 2 frames from `626fea4` (5.35 MB
each) with their photos. Physical phone installation is Not Verified.
`npm run test:mobile-canvas-frames` repeats the check in desktop Chrome.

### Android 1.6.1

The [1.6.1 APK](https://github.com/RAbdelrhman/wayfinder-map/releases/download/mobile-v1.6.1-86a504f/Wayfinder-1.6.1-86a504fc-5de4380479784188bb4c23d1ca02fa45-arm64.apk)
is version code 15 from clean source `86a504fc875e633ccf4d0b4644ffcec0ccb1771c`.
Its SHA-256 is `cdd82233a719fbd6813d440db5f2403e770ef18401f7c48c64ed4c3549de3d29`.
It retains the previous Android package and signer. Build and signature checks
passed. Physical phone installation remains unverified.

Use this version for paired starts. It prevents overlapping writes from
recovering a failed enqueue, preserves confirmed starts on storage failure
and retries missing session history. It also prioritizes newer links during
reconnection and handles nested preview URLs and canvas download budgets.

### Android 1.6.0

The personal [1.6.0 APK](https://github.com/RAbdelrhman/wayfinder-map/releases/download/mobile-v1.6.0-b1359d6/Wayfinder-1.6.0-b1359d6f-e2e4e175ef6f4bb09e3814f6064d4fad-arm64.apk)
uses the same signing certificate and package as 1.4.0. Its SHA-256 is
`a5e9b58440ae8793fdcbc9f6c3a73e7c418d01c3f074f2ae879e8dc2cf4b198d`.
Install it over the existing app to keep local data. A session that GitHub
has rejected needs a new device approval. See [sign-in recovery](mobile-sign-in.md).

For subsequent builds, open **Settings > App updates > Check for updates**.
The same check is on the sign-in screen. Choose **Update** and confirm the
Android installer. If Android requests permission, allow Wayfinder to install
updates, return to the app and choose **Update** again.

The updater reads public GitHub releases, including mobile prereleases. Publish
the clean archive as generated with tag `mobile-vX.Y.Z-<commit>` using at least
seven commit characters matching the archive. Increase both version and
versionCode. Keep the package, signing certificate and ARM64 architecture.
The app checks the GitHub asset digest and Android package before opening the
installer. It never sends the GitHub sign-in to the download service.

The mobile viewer rendered 58 options across five pages of a live GitHub
board in Chrome. An Android x86 emulator harness rendered the first option,
selected an element and retained a note across a force-stop. The regular x86
build installed over that harness recognized a rejected test sign-in after
an offline restart and completed a public update check. These checks used a
test identity. Standalone boards without a GitHub issue support copy
and share. Posting feedback to GitHub requires an issue and confirmation.
Desktop session history is read-only. Auto map and Start next remain on desktop.

### Earlier physical device checks

The packaged 1.4.0 APK is
`C:/Users/supie/Downloads/Wayfinder-Mobile/Wayfinder-1.4.0-8eef6caa-77e4a48d73434ffdb0a3b4cd75831251-arm64.apk`,
SHA-256 `cc90e06d32ac0d1f1c362d680c15146a5ca7e00260b79015d1097001ae8aefa8`.
Its adjacent manifest records clean source and successful installation after the
initial failed USB attempt.
All 1,961 root tests, 172 mobile tests, typecheck, lint, root build and both mobile
exports pass. Installed version, retained sign-in and OS domain ownership are
verified; this is not yet stock-T3 click acceptance.

The HTTPS host is `https://wayfinder-links-pearl.vercel.app`. Its public
`/.well-known/assetlinks.json` returns HTTP 200 without a redirect and matches the
actual APK certificate fingerprint. The association-only production deployment
is `dpl_3U1KjDWzjxXQmJxMNS4WAkG3FveV`. Ramon picked #373's A centered card at
`11074255b6549d3dbfac72ef0084783c78c3936b`; its production implementation passes
48 built-artifact Chrome checks across two themes and four viewports. Apple Team ID is not configured, so the AASA file intentionally
has no app identities. Verified iOS Universal Links are not claimed.

Latest installed APK:
`C:/Users/supie/Downloads/Wayfinder-Mobile/Wayfinder-1.4.0-8eef6caa-77e4a48d73434ffdb0a3b4cd75831251-arm64.apk`.
Source and SHA-256 are recorded above. Its exact source remains unchanged by the
separate browser landing-page implementation.

Previous installed canvas-cache APK:
`C:/Users/supie/Downloads/Wayfinder-Mobile/Wayfinder-1.3.3-34d5530c-5568ff8ca24f4d11be7505ae97f76bf9-arm64.apk`.
Its adjacent manifest records clean source, version 1.3.3/code 11 and successful
installation. SHA-256:
`4db2fd9fe035af771279b92e6d033fc2412689079f80fc88b76d5a339dd365a0`.
All 1,944 root tests, 171 mobile tests, root/mobile typecheck, lint and both mobile
exports pass. The first root run overlapped Android compilation and hit unrelated
wall-clock timeouts; it was stopped and the full suite reran successfully after
compilation, with existing timeouts unchanged. The installed APK, safe manifest
and checksum are retained at prerelease `mobile-v1.3.3-34d5530`.

Previous installed links APK:
`C:/Users/supie/Downloads/Wayfinder-Mobile/Wayfinder-1.3.2-48b382aa-53770880ce1f442580b3efb64d7c8d32-arm64.apk`.
Its adjacent manifest records clean source, version 1.3.2/code 10 and installation
status `succeeded`, installed at 2026-10-30 05:49 UTC. SHA-256:
`4616c6e7133d9e7be1e1a9dd11e0e051f2368bbcae15b9158e9b223ef10ee990`.
The review-fix verification passed typecheck/lint, 1,944 root tests across 143
files, 169 mobile tests across 19 files and both mobile exports. The browser
regression opened a pinned board absent from latest, reloaded it and closed back
to its owning ticket without any latest tile or page error. These checks do not
replace physical app-switching proof. On the installed build, tapping the real
delivery-thread link in #366 Activity switched from Wayfinder to T3. T3 initially
reconnected and showed its thread list; a second tap after connection opened the
exact delivery conversation with its current messages. A newest-canvas link in
that same comment opened page `r1`, item `R1-compose` inside Wayfinder. Switching
to `R1-confirm` also worked. This prototype does not send real T3 replies.

The APK, public-safe manifest and checksum are retained at prerelease
`mobile-v1.3.2-48b382a`. Local native evidence is under
`D:/wf-destinations/.audit/372-phone-acceptance.md` and
`372-phone-t3-thread.png`. Opening Wayfinder links from installed T3 chat remains
Not Verified until companion PR `pingdotgg/t3code#27385` ships. Its upstream
checks now pass; maintainer merge and a client release remain pending. Physical iOS and cold T3 reconnection that
retains a pending destination are not claimed by this acceptance.

The 1.3.0 native build passed in 12m 4s and its adjacent manifest records the
successful USB installation. The native device proof and screenshot are retained
locally under `D:/wf-links/.audit/235-device-flow.log`, `235-phone-observations.md`
and `235-native-r1.png`. All 24 #366 options on three pages passed the separate
browser check without page errors, with storage and parent-document isolation.
Final source typecheck/lint, 1,933 root tests across 142 files, 162 mobile tests
across 17 files and both platform exports passed. Physical iOS, offline recovery
and the pinch gesture are not verified; zoom buttons and the real OS keyboard
were exercised. Runtime object-ID destinations and actual typed T3 replies remain
separate work. The verified artifact is retained at prerelease
`mobile-v1.3.0-2e4348a`; `mobile-v1.3.0` is the earlier superseded verification build.

The 1.2.3/code 7 APK was built from clean `371809c8b50d2d0a061e2232d93e304fc00dac22`
and installed over USB on the Samsung on 2026-10-29. Gradle passed in 9m 57s,
installation returned Success, and Android package metadata confirmed 1.2.3/7.
Sign-in was retained. On that exact build, repository filtering showed the nine
Wayfinder maps; #217 Path showed 15 Done, 2 Claimed, 1 Next up and 7 Blocked;
#229 Overview, Links and Activity matched live GitHub. A real other-author public
map appeared, Unfollow changed to Follow, and cold restart retained its removal.
The temporary fixture #357 was then closed and its map label removed.
Root typecheck/lint and 1,909 tests across 140 files passed. Mobile typecheck,
155 tests across 14 files, and Android/iOS exports passed. A fresh independent
Sol verifier graded all three #229 Done-when items Pass and all scope answers No.
The intervening 1.2.2/code 6 build is retained at the `mobile-v1.2.2` prerelease.
Neither of those earlier builds contains a native canvas viewer. The installed
1.3.0/code 8 build above adds it.

The 1.2.1 native ARM64 release build and release lint passed in 14m 51s. Root
typecheck, lint, build and 1,895 tests across 140 files passed. Mobile typecheck,
146 tests across 13 files, and Android/iOS exports passed. Public follow/unfollow,
share-sheet entry, revoked access, cold-start links and outbound T3 opening on the
physical phone remain Not Verified. The phone returned to its always-on display
after the signed-in Maps and map-link checks. No canvas viewer, pairing, session
watching, replies, pushes or new object-ID routes are claimed in this APK.

GitHub retains the earlier 1.1.1 APK, `SHA256SUMS.txt`, and a public-safe build
manifest in the published prerelease `mobile-v1.1.1`. Find it with
`gh release view mobile-v1.1.1 --repo RAbdelrhman/wayfinder-map`.
The preceding `mobile-v1.1.0` draft retains the earlier installed APK.
The 1.2.0 working build has not been published. Mobile tags use `mobile-v*` so they do not trigger the desktop `v*`
release workflow. Preserve the exact APK source SHA even after a squash merge.

Physical-phone checks used RAbdelrhman: 13 live maps across three repositories,
including map #217 with 21 tickets. Repository filtering and Path / Tickets /
Brief work, including state filtering and the complete Destination text. Ticket
#230's Overview / Links / Activity show its live blocker, dependencies/dependents
and GitHub comment; a comment's #335 reference opens the linked issue. Settings
and back navigation work. Sign-in and cached data persisted through the APK
upgrade. Local screenshots are in `C:/wf229/.audit/phone/`, including
`maps.png`, `map-path.png`, `map-tickets-blocked.png`, `ticket-overview.png`,
`ticket-links.png`, `ticket-activity.png`, and `map-brief-final.png`.

Source gates: root typecheck, lint, 1,818 tests across 135 files, and build passed;
mobile typecheck, 82 tests across six files, and Android/iOS exports passed. The
Android ARM64 native release build and release lint passed. Public-follow
inclusion, private-map exclusion, pagination, fallback links/blockers, unknown
blockers, API failures, corrupt cache handling, account separation and serialized
cache writes have automated coverage.

The 1.1.1 review pass passed root typecheck/lint/build and 1,819 tests across 136
files; mobile typecheck, 98 tests across seven files and Android/iOS exports
passed. Native ARM64 release build/lint passed in 6m 35s. An immediate unchanged
`createBundleReleaseJsAndAssets` rerun bundled again, confirming stale Gradle
outputs cannot bypass environment rebundling. Windows regression coverage
exercises duplicate source/version archives and a failed mock installation.
Mobile regressions cover 401/404 eviction and queued writes, transient recovery,
missing body links in both loaders, and the positive child-count guard.

After the 1.1.1 Maps/Path checks, wireless debugging timed out and the adb server
became unresponsive. Repeating the remaining ticket/tab navigation on this patch
build is Not Verified; the fuller navigation evidence above is from 1.1.0. The
new denial/missing-link error cases have automated proof, not a simulated access
revocation on Ramon's account. Do not revoke his OAuth access merely to test them.

Not verified on the physical phone: airplane-mode recovery, a followed map from
another author, screen-reader speech, light theme and iOS. There is no claim of
automatic desktop follow synchronization, canvas viewing, pairing, session
watching or pushes in this APK.

The previous 1.0.0 APK is at
`C:/wf-phone/artifacts/Wayfinder-Mobile-1.0.0-30ad162-arm64.apk`.
Its launcher evidence is `C:/wf-phone/artifacts/phone-wayfinder-icon.png`.

## Rebuild and retain an Android APK

Use the repository's locked Bun dependencies. Install the Android SDK, build
tools, NDK and JDK required by Expo SDK 57, and configure `ANDROID_HOME` and
`JAVA_HOME`. Keep this checkout's path short on Windows, for example `C:/wf229`,
because generated C++ object paths can exceed Windows' filename limit. The build
script rejects Windows checkout paths longer than 40 characters and junctions
before invoking the native tools. Use a real short worktree; CMake resolves a
junction back to its long source path.

Set `EXPO_PUBLIC_GITHUB_CLIENT_ID` in `mobile/.env.local` using the existing
GitHub OAuth app with Device Flow enabled. See [mobile-sign-in.md](mobile-sign-in.md).
The client ID is public. Never put an OAuth token or client secret in a build,
manifest, command-line argument, or this document.

From PowerShell at the repository root:

```powershell
./scripts/build-mobile-android.ps1
# Build, retain the APK and manifest, then update a connected phone without clearing its sign-in:
./scripts/build-mobile-android.ps1 -DeviceSerial '<adb serial>'
```

The default archive is `%USERPROFILE%/Downloads/Wayfinder-Mobile/`. Each APK has a
JSON manifest with the version, source SHA, working-tree changes, checksum and
installation timestamp. A unique build ID in both filenames prevents repeated
builds from overwriting previous APKs. The manifest is saved before installation
and records a failed installation without claiming the phone was updated.
`-SkipBuild` packages an already-completed local build;
use it only immediately after building the same source. If a build is
interrupted, do not rerun the whole script to continue: it regenerates the
Android project, which compiles the native code again. In `mobile/android`, set
`CI=1` and `NODE_ENV=production`, run the script's `gradlew.bat` line, then run
the script with `-SkipBuild`. A `-working` filename
means there were source changes beyond the recorded commit. Preserve that
qualification when reporting provenance.

These are personal ARM64 standalone release-mode builds using Expo's generated
debug signing key. They contain the JS bundle and need neither Metro nor a
connected PC to run. They are not Play Store builds. Preserve signing credentials
for upgrades; do not uninstall the phone app to bypass a signature mismatch,
because uninstalling discards its secure sign-in and local cache.

The `withSharedSources` Expo config plugin registers repository `src/` as an
Android JS-bundle task input. Metro's watch folder alone is insufficient for
incremental release builds; without this Gradle can reuse a stale embedded bundle
after shared map logic changes. Keep this plugin when regenerating native code.
It also forces each release build to rebundle so changes to Expo's public
environment values and `.env` files cannot reuse an old sign-in configuration.

## Data and implementation boundaries

The phone reads GitHub directly using its own SecureStore sign-in. The approved
Maps screen opens on all of the account's maps, latest first, with a repository
filter. Map detail has Path / Tickets / Brief. Ticket detail has Overview /
Links / Activity. Native sub-issues, body-linked tickets, dependency state,
outside dependency links and comments come from GitHub; these are not prototype
fixtures. The last successful account-scoped data is retained on the phone.
Confirmed access failures, HTTP 401 or 404, clear the affected resource's saved
content. Offline, server and rate-limit failures retain it for recovery. Missing
body-linked issues are omitted with a warning rather than preventing the whole
map from loading.

Desktop follows are currently a local file, not a GitHub subscription or a cloud
service. An optional `EXPO_PUBLIC_FOLLOWED_MAPS` value can seed public references
using the desktop `follows.json` structure, for example
`{"your-login":{"owner/public-repo":[123]}}`. The native adapter checks the live
map author and public visibility before including any followed map. Local mobile
follows use the same format in AsyncStorage key `wayfinder.follows.v1`. Automatic
desktop-to-phone follow synchronization has not been implemented; do not claim it.

Pairing and ticket starts require a compatible, reachable Wayfinder desktop.
The phone can read a paired session. Replies and approvals stay in T3.

## Verification required for a new build

Run root `bun run typecheck`, `bun run lint`, `bun run test --maxWorkers=2`, and
`bun run build`. From `mobile/`, run `bun run typecheck`, `bun run test`, and
`bun run check:bundle`. Build the APK, retain its manifest, and exercise the actual
phone flow. Record the source, build and device evidence separately. An Android
export or a browser-shaped phone frame is not native device proof.
