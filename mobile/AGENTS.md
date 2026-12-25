This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Existing builds

Read `../docs/mobile-builds.md` before reporting mobile availability or installing
an APK. It records actual native builds, installation evidence, artifact paths,
known limitations, and the repeatable archive/build script. Keep its build history
current when delivering a new phone build. Never confuse an approved HTML canvas
with implemented native screens or claim that the older sign-in-only APK is the
latest build without checking this record.

## Prototype presentation and test evidence

For HTML phone prototypes and browser screen-layout testing, follow
`../prototypes/AGENTS.md` and the Mobile presentation section in
`../prototypes/canvas/README.md`. Use `canvas:create --mobile` for new phone
boards. Preserve existing authored frames and keep other device types explicit.
A framed browser viewport is layout evidence only. Native app, device/emulator,
OS keyboard, safe-area, touch and accessibility claims require those actual
flows; mark anything not exercised Not Verified.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

## GitHub sign-in

The device-flow sign-in lives in `src/auth/`; setting up the GitHub OAuth app and the client ID is in `docs/mobile-sign-in.md`. Get the token for each request from `useAuth()` (`tokens.token()`), which renews it; `state.session.token` goes stale after eight hours. Never store it anywhere but SecureStore (`src/auth/sessionStore.ts`).

## Canvas review and voice notes

- `src/canvas/useReview.ts` holds one review of a whole canvas: the open note, the saved notes of every option and the single post. `ReviewDock.tsx` and `ReviewPages.tsx` draw it. Notes stay in the per-option lists of `notesStore.ts`; a note on the whole option has an empty `path`.
- Nothing is posted by voice, and nothing is posted before the confirm page has shown the exact comment.
- `src/canvas/speech.ts` puts `expo-speech-recognition` behind a small interface, so tests use a fake. `phoneSpeech.ts` is the only file that touches the native module, and typing must keep working when that module is missing. Never set `recordingOptions`: Wayfinder keeps no audio.
- `expo-speech-recognition` is native code. It needs a new native build (not Expo Go, and not an update to an installed build). Its config plugin in `app.json` adds `RECORD_AUDIO` and the speech-service `<queries>` on Android, and the microphone and speech texts on iOS. Keep its major version equal to the Expo SDK's.
- `expo-camera` must carry the same `microphonePermission` text. With `false` it deletes the text from Info.plist, and iOS kills the app at the first Talk.
