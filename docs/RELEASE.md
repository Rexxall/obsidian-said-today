# Release checklist

Run through this before tagging a version. The tag triggers `.github/workflows/release.yml`, which builds, attests and publishes the release with the matching `CHANGELOG.md` section as notes.

1. **Version.** `manifest.json`, `versions.json` and `package.json` agree; `CHANGELOG.md` has a `## <version>` section.
2. **Checks.** `npm run lint`, `npm test` and `npm run build` pass with no warnings; `main.js` contains no `fetch`, `XMLHttpRequest`, `requestUrl` or `WebSocket` call (CI checks this too).
3. **Startup time.** The plugin must stay unnoticeable when Obsidian opens: nothing is read from disk during `onload`, and the catch-up waits `STARTUP_DELAY_MS` after the layout is ready. `tests/startup.test.ts` guards both. Measure the real number in the clean test vault: enable the plugin, then **Settings → Community plugins → Debug startup time**; Said Today should load in under 10 ms (0.1.0 on a 2024 laptop: about 3 ms to evaluate the bundle, 6 ms for `onload`). If it grows past that, find what moved into `onload` before shipping.
4. **Worst-case data.** `node tests/fixtures/build-stress.mjs <folder>/Projects-garden`, point the Claude Code folder at `<folder>` in the clean test vault and write 2026-03-12 to 2026-03-14: long titles, URLs, Chinese and Japanese, emoji, Markdown markers, an all-night conversation, 196 messages, an empty day and a one-message day. Nothing may overflow, create links or tags, or break the callout titles.
5. **Design pass.** The daily note and the settings tab go through the design skills (impeccable critique and polish, apple-design and emil-design-eng for hierarchy and spacing, break-ui for the data above) and the report names what was checked and changed.
6. **Screenshots.** Retake the ones a change affected, in the clean test vault with the invented samples only: `docs/screenshots/*.png`, light and dark for the daily note.
7. **Privacy.** `git grep` the repository for absolute home paths, real names, keys and anything that matches a real person's life; test data stays invented.
8. **Tag.** `git tag <version>` and push the tag; check the published release has `main.js`, `manifest.json` and `styles.css`.
