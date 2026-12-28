# AGENTS.md

Constraints for anyone changing this repository, coding agents included. The README's *Development* section has the commands and [docs/RELEASE.md](docs/RELEASE.md) the release checklist. This page lists what the code does not tell you on its own.

Keep the repository root to what a visitor or a tool needs there: source in `src/`, tests in `tests/`, scripts and tool configuration in `tools/`, documents in `docs/`.

## A change is done when

- `npm run lint`, `npm test` and `npm run build` all exit 0 with no warnings. CI runs them on Node 20, 22 and 24.
- `main.js` contains no `fetch`, `XMLHttpRequest`, `requestUrl` or `WebSocket` call. CI greps the bundle and fails on any of them.
- A new test file is added to `testNames` in `tests/run-tests.mjs`. The runner does not discover tests by itself.

## Files

- `styles.css` is written by hand; there is no style build. `main.js` is build output and ignored by Git.
- Log samples under `tests/fixtures/` are invented and regenerated with `node tests/fixtures/build.mjs` (worst-case data: `tests/fixtures/build-stress.mjs`). Never add a real log, a real name or anything taken from a real conversation.
- `tests/fixtures/redact-0.3.0.ts` and `src/legacy/redact-0.4.0.ts` are frozen copies of older redaction. `tests/redact-floor.test.ts` requires the current rules to hide at least what those versions hid. Do not edit the copies to make a test pass.

## User data

- Nothing is sent anywhere. No network calls, no telemetry, no AI model: highlights come from fixed word rules that run on this computer.
- Folders outside the vault are read with Node's file system, read-only, and only after the user allows them on the consent page. Do not read a new location without adding it to that page and to the *Files accessed outside your vault* table in the README.
- The only files the plugin writes are daily notes, plus its own `data.json` (and a copy of it beside it, before a file that cannot be read is replaced). `data.json` never stores message text.
- In a daily note, only the span between `<!-- said-today:start -->` and `<!-- said-today:end -->` is written, through `vault.process`. The write compares that span with what the plugin last wrote or the preview showed; if the user edited it in between, the day is skipped, not overwritten. Everything outside the markers stays byte for byte.
- Redaction is on by default and runs before anything is shown or written. Add patterns; do not remove or loosen one.

## Startup and responsiveness

- `onload` reads no files. The catch-up run waits for `workspace.onLayoutReady` plus `STARTUP_DELAY_MS`. `tests/startup.test.ts` checks both; docs/RELEASE.md asks for an `onload` under 10 ms.
- Register intervals and events with `registerInterval` and `registerEvent`, so unloading cleans them up.
- An input that submits on Enter checks `event.isComposing` first, as `src/dateModal.ts` does, so Chinese and Japanese input methods can confirm a candidate.

## Interface

- Colours come from Obsidian's CSS variables; `styles.css` has no fixed hex colours. Keep animations off under `prefers-reduced-motion: reduce`.
- Nothing opens by itself on startup or after an update. The consent page opens only from the ribbon icon, a command or a setting the user clicks.
- The daily note output is plain Markdown with built-in callouts. Escape `[[links]]`, `#tags` and HTML in the user's words, so a note never gains links or tags they did not write.

## Language

- Every user-facing string goes through `t(en, zh, ja)` from `src/i18n.ts`: English first, then Chinese, then Japanese.
- The README exists in English and Chinese (`README.md`, `README.zh.md`). Change both together.

## Releases

- The maintainer releases. Do not change the version in `package.json`, `package-lock.json`, `manifest.json` or `versions.json`, add a version section to `CHANGELOG.md`, create a tag or push. Pushing a tag publishes a release.
- No absolute home paths, real names, keys or real message text in code, tests, fixtures or screenshots.
