<p align="right"><a href="README.zh.md">中文</a> · <a href="README.ja.md">日本語</a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-dark.png">
  <img src="assets/readme/hero-light.png" width="100%" alt="Said Today: what you said to Claude Code, Codex and ChatGPT, in tonight's daily note. A cassette labelled SIDE A · SAID TODAY · 12/09, number 04; its window shows the index of the day, 2 conversations and 4 messages, then the first conversation.">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/demo-dark.svg">
  <img src="assets/readme/demo-light.svg" width="100%" alt="Three steps in Said Today: a preview that shows the day as the note will render it, with a key already removed; the Said today section with an index of the day's conversations and one fold per conversation; one conversation opened, each line with its time and the assistant's line beneath.">
</picture>

Each night Said Today writes what you typed to Claude Code and Codex on this computer into that day's daily note. ChatGPT is read from the export files you download; it cannot read ChatGPT on the web. Keys, passwords, email addresses and card numbers are replaced before anything is written. Nothing is read until you turn on a source from the speech-bubble icon in the ribbon or from *Settings → Said Today*. If you cancel the first preview opened from the ribbon, click the icon again that day to reopen it.

## How it differs

| | Said Today | Session archivers (Claude Sessions, Codex Session Archive, Claude Code Sync…) | Chat importers (Nexus AI Chat Importer…) |
|---|---|---|---|
| Unit | **One day**, inside the daily note you already keep | One note per session or conversation | One note per conversation |
| What is kept | **What you typed**, verbatim, with the time of each message and an optional excerpt from the end of the preceding reply (about 120 characters). On a busy day fixed rules pick ten messages (you set the number); the index still lists every conversation | Whole transcripts, tool calls included | Whole transcripts |
| Sources | **Claude Code, Codex and ChatGPT exports together** | One tool each | Web exports only |
| Compressed Codex logs (`.jsonl.zst`, most of them on a Codex machine) | Read | Usually skipped | — |
| Needs a key or an account | **No** | No | No |
| Network | **None**; the bundle contains no network call and CI fails if one appears. The feedback links in settings open GitHub in your browser | Varies | Varies |

It is the opposite of an archive: a small, readable record of what you asked for, redacted, that you can glance at a year later.

## Install

Until it is listed in the community directory: download `main.js`, `manifest.json` and `styles.css` from a release into `<vault>/.obsidian/plugins/said-today/`, reload Obsidian and enable **Said Today**. Obsidian 1.13 or later, desktop only.

## Files accessed outside your vault

The plugin is desktop-only and reads these folders with Node's file system, read-only. It writes only into your daily notes. Each source is off until you turn it on, and the first time you do, a page lists every folder below and asks which to allow.

| Path (changeable) | Why | Access |
|---|---|---|
| `~/.claude/projects/**/*.jsonl` | Claude Code's session logs. Only `user` records you typed are kept (plus words typed while the assistant was still working, which Claude Code stores as `queued_command` attachments); tool results, injected reminders, continuation summaries and sub-agent lines are skipped. An excerpt from the end of the preceding reply provides context for each message. | Read-only |
| `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` and `.jsonl.zst`, `~/.codex/archived_sessions/` | Codex's session logs. Only threads whose first line says `thread_source: user` are read; reviews, sub-agents and `codex exec` runs (started by scripts or other agents) are not. Compressed logs are decoded with Node's built-in zstd when the Obsidian installer ships it, otherwise with the bundled [fzstd](https://github.com/101arrowz/fzstd) (MIT). | Read-only |
| A folder you choose, holding ChatGPT export ZIPs or the folders they were extracted to | The official export (Settings → Data controls → Export data). Only messages with `author.role = user` are kept, optionally with an excerpt from the end of the preceding reply. When exports from more than one account share the folder, you pick one by the email in `user.json`. | Read-only |
| `<vault>/.obsidian/plugins/said-today/data.json` | Your settings, the last day that ran, and for each log file its size, modification time and the days it covers, so unchanged files are not parsed twice. **No message text is stored here.** A file that cannot be read is copied to `data-unreadable-<date>.json` beside it before it is replaced. | Read and write |

Nothing is sent anywhere: there is no `fetch`, `requestUrl` or `XMLHttpRequest` in the code, and the CI job refuses a build that contains one.

## What it writes

First an index: every conversation of the day on one numbered line, with its time span, app and how many messages you sent, including conversations with no highlight below, so a busy day can still be recalled at a glance. Then one foldable callout per conversation, titled with its name, then the app and the time span; inside, one item per message with the time and your words. If you include context, the excerpt from the end of each reply appears only once, even if you sent several messages in response. Messages typed after midnight say so. A conversation that was never named takes the first words you said in it; long titles are clipped. `[[links]]`, `#tags` and HTML in your words are escaped, so a note never gains links or tags you did not put there.

Plain Markdown and Obsidian's built-in callouts, so the note reads the same in any editor and on the phone. The callouts carry `said-today` and the app as callout metadata, which Obsidian ignores on its own; while the plugin is installed, its stylesheet uses it to colour the title, tighten the spacing, set the assistant's line upright in a smaller muted type and give each app its own icon. In a narrow pane, titles and index lines wrap.

```markdown
## Said today

> [!abstract|said-today index]+ 2 conversations · 6 messages
> 1. **10:00 – 01:30 (next day)** Garden plan · *Claude Code · 4 messages*
> 2. **10:00 – 10:01** Bread starter · *ChatGPT · 2 messages*

> [!abstract|said-today claude]+ Garden plan · *Claude Code · 10:00 – 01:30 (next day)*
> - **10:00** Help me plan the tomato beds
>     - *Claude Code: Sure. Two beds should do. Which varieties?*
> - **10:02** Cherry and Roma, my key is [key removed]
> - **10:05** also add basil
> - **01:30** (next day) what is this plant? [image]

> [!abstract|said-today chatgpt]+ Bread starter · *ChatGPT · 10:00 – 10:01*
> - **10:00** How do I keep a sourdough starter alive?
>     - *ChatGPT: Feed it daily with equal flour and water.*
> - **10:01** Can I keep it in the fridge?
```

Prefer one flat list in time order? Switch **Layout** to *Timeline*; each line then names its app and conversation. Conversations can start folded, the index can be turned off (it starts on for new installs and off when you upgrade from 0.3.0 or earlier, so a note you know keeps its look; your one-line overview stays), and the quotation marks around your words follow the interface language (「 」 for Chinese, Japanese and Korean, none otherwise) or a fixed choice.

## Set up

To see what it writes before allowing any folder, run **Said Today: See a sample preview** (also on the folder page). It shows made-up logs, rendered exactly as the daily note would show them, and writes nothing.

1. **Settings → Said Today → Sources.** Turn on Claude Code, Codex or ChatGPT. The first switch opens the page of folders read outside the vault; tick what you allow. Nothing outside the vault is looked at before that; once a source is on, it shows its folder and how many logs were found there. **Review** (or the command **Review folders read outside the vault**) reopens that page.
2. **When.** The daily run time (default 23:30, while Obsidian is open; what you say after it is added when the day ends), whether to catch up missed days, your time zone (empty follows the system) and when your day starts (default 04:00, so a 01:00 message belongs to the evening you wrote it).
3. **Daily note.** The folder, date format and template come from the **Daily notes** core plugin. Optionally name a heading to write under; otherwise a `## Said today` section is added at the end. The layout (by conversation or timeline), whether conversations start folded, the index of the day, the quotation marks, highlights or everything, how many a day, characters an entry, and whether to include an excerpt from the end of the preceding reply.
4. **Filters.** Message prefixes to skip, extra replies that only mean "go on" (kept out of highlights), and session titles to skip, for sessions someone else drives on your account.
5. **Redaction.** On by default. Add your own patterns, one regular expression per line, optionally `pattern => replacement`.

Run **Said Today: Write today** from the command palette to try it now, or **Write a chosen day** for an earlier date.

<img src="docs/screenshots/settings.png" width="900" alt="Sources in the settings: Claude Code, Codex and ChatGPT, each with its folder and how many logs or exports were found, the ChatGPT account, and Review for the folders read outside the vault">

## What a run does

1. Reads the enabled sources for that day (Codex logs are also looked up for the 14 days before, since a thread is filed by the day it started).
2. Keeps only your own words. Drops reminders, scheduled prompts, tool output, continuation summaries, sub-agent lines and messages that are only a pasted document; long pasted material keeps its opening. A message edited and sent again within ten minutes keeps the last version; a forked session's copy is not repeated.
3. Picks the highlights, ten a day by default: messages that note something down ("remember this"), settle something ("from now on", "don't", "go with"), say what you like or dislike, or ask a real question. Bare replies ("ok", "continue"), links, pasted text and commands are left out, and one conversation gives at most three while others have some. Fixed word rules in English, Chinese and Japanese, run on this computer; no AI rewrites or ranks your words. Set **What to keep** to *Everything* for the full list.
4. Redacts: OpenAI, Anthropic, Google, AWS, GitHub, Slack, Stripe, Hugging Face, npm, GitLab, Groq, xAI, SendGrid and Telegram bot keys, JSON web tokens, private key blocks (also with the end missing), database connection strings, secrets in links (`?token=`), `Authorization` headers, values after a name such as `API_KEY=`, `CLIENT_SECRET=` or 密钥, passwords (also written `pw`, `pass`, `passphrase`, 密码, パスワード, 暗証番号, with or without quotes), email addresses, card numbers (checked with the Luhn checksum), Chinese ID and mobile numbers, US and Japanese phone numbers and numbers with a country code, and your own patterns. A long message is redacted before it is shortened. IP addresses, and a passphrase of several words without quotes, are not recognised; add a pattern for those.
5. Shows the preview. A command opens it at once; the nightly run and missed days only show in the status bar, open when you click there, are not written until you do, and are dropped after 7 days. If you say more after writing a day from its preview, it is offered there once more when the day ends. **Note** renders the section as the daily note will show it; **Entries** lists one message per row. Every replacement is highlighted in both; the × in Entries leaves an entry out. A day already open in a preview is not previewed twice. If you edited that day's section by hand since it was written, the preview says so before you replace it; with the preview turned off, such a day is left alone. Turning redaction off is allowed and warned about.
6. Writes between `<!-- said-today:start -->` and `<!-- said-today:end -->` in that day's note, creating the note from your template when it does not exist. Everything outside the markers stays byte for byte, and running again only replaces that span. When a source, or part of it, could not be read, the section ends with a line saying which and why; with the preview turned off, a section already there is then kept as it is.

<img src="docs/screenshots/preview.png" width="900" alt="The sample preview on Note: the index of four conversations, then each conversation as the daily note will show it, with the [key removed] placeholder highlighted">

## FAQ

**How do I export ChatGPT?** In ChatGPT: Settings → Data controls → Export data. A link arrives by email; download the ZIP into the folder you chose in the plugin. Recent exports split conversations into `conversations-000.json`, `-001.json` and so on; both the split and the single `conversations.json` are read, and the same message is never written twice even when two exports overlap.

**Why desktop only?** The logs live in `~/.claude` and `~/.codex` on the computer where you use those tools; phones do not have them. The daily notes the plugin writes sync to your phone like any other note.

**Why did a day say "Not read: Codex (folder not found)"?** The folder in settings does not exist on this computer. Check the path (the settings show how many logs each folder holds), or turn that source off.

**Why is a day missing, or an entry I expected?** Did the day run? Said Today runs only while Obsidian is open at the run time, and the system pauses the clock while the window is hidden behind other windows or minimised, so the run happens when the window is shown again. Missed days are caught up, at most 7, on the next start; with the preview on they wait in the status bar for your click. Use **Write a chosen day** for older ones. The message may have been filtered: anything starting with `<`, a system reminder, a scheduled prompt, a continuation summary or a message in a sub-agent is not yours. Codex threads not opened by you (reviews, sub-agents, `codex exec` runs) are skipped on purpose.

**Why is a run for an older day slow?** A Claude Code log can only be skipped when it was last changed before that day began, so writing a day from last week means reading every log touched since then. The first run does that once; afterwards the plugin remembers which days each unchanged file covers and skips it. Today's run reads only the logs that changed today. While the Obsidian window is hidden behind other windows, the system slows the plugin down as well; it still finishes.

**Can I keep the original text of a redacted entry?** No; the plugin never stores message text, and the daily note is the only output. Turn redaction off in settings before a run if you really want the raw text, and a warning stays on the preview.

**Will it change the rest of my daily note?** No. Only the span between the two markers is written. If you delete the markers, the next run appends a fresh section instead of editing anything else.

## Development

```bash
npm install
npm test        # Node's test runner on made-up log samples under tests/fixtures
npm run lint    # eslint-plugin-obsidianmd, also with the directory scanner's type setup, and stylelint
npm run build   # tsc then esbuild → main.js
```

Samples under `tests/fixtures` are invented and regenerated with `node tests/fixtures/build.mjs`. Please do not add real logs.

## Licence

MIT.

<details>
<summary><b>Use it from your AI agent</b></summary>

[`skills/said-today/`](skills/said-today/) contains the commands and file formats your agent can use.
Copy the folder into `~/.claude/skills/` for Claude Code or `~/.codex/skills/` for Codex.
Enable **Settings → General → Command line interface** in Obsidian Desktop.

</details>

<details>
<summary><b>Something not working?</b></summary>

Something not working? Check the [FAQ](#faq) first. If the answer is not there, press **Report a problem** at the bottom of **Settings → Said Today**. It opens a GitHub issue form with the plugin, Obsidian and system versions filled in; add the steps that make it happen. Do not paste your real conversations: a made-up message, or a screenshot with the text covered, is enough.

</details>
