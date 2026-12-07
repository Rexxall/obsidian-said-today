# Changelog

## 0.3.0

- **See a sample preview**: the command, or the button on the folder page, shows what Said Today writes using made-up logs. It needs no folder access and has no write button, so nothing is written.

## 0.2.1

- Settings end with two links, *Report a problem* and *Suggest a feature*. They open the GitHub issue form with the plugin version, Obsidian version and system filled in; nothing from your vault or settings is sent.
- The preview list sets its own text colour so dark themes keep it readable.

## 0.2.0

- Highlights by default: ten messages a day that note something down, settle something, say what you like or dislike, or ask a real question, picked by fixed word rules in English, Chinese and Japanese (no AI), at most three from one conversation. Bare replies, links, pasted text and commands are left out. The overview line counts all the day's messages; *Everything* keeps the old full list. Extra "go on" replies can be added in settings.
- Claude Code question boxes: what you type under *Other* and notes you add to an option are now kept. Options you only picked are still left out, since the assistant wrote them; other tool output stays out too.
- Codex threads run with `codex exec` (scripts and other agents handing Codex a brief) are no longer taken for your own words.
- Much less work per run: tool output and long internal records are recognised from their first two kilobytes and never parsed, only the day's own lines reach `JSON.parse`, screenshots are dropped before parsing while the words beside them stay, long Claude Code logs are entered near the day's start by a binary search instead of read from the top, and Codex `.zst` logs are decompressed as a stream, line by line.

## 0.1.0

First release.

- Reads what you typed in Claude Code (`~/.claude/projects`), Codex (`~/.codex`, plain and zstd-compressed logs, user-opened threads only) and ChatGPT exports (ZIP files or extracted folders, one account at a time).
- Keeps only your own words, verbatim. The daily note gets an overview line and one foldable callout per conversation, titled with its name, app and time span; inside, one item per message with the time and your words, and the end of the reply you were answering nested in italics under the message it followed, once even when several messages followed it. Messages typed after midnight are marked "next day" (once in the title when the whole conversation was); unnamed conversations take their first words as a title and long titles are clipped; links, tags and HTML in your words are escaped. The "Not read" line names only sources that could not be read. Plain Markdown and built-in callouts; the plugin's stylesheet refines them (title colour, spacing, an icon per app) through callout metadata. A flat timeline layout, folded-by-default conversations and the quotation marks (automatic by interface language) are settings.
- Skips reminders, scheduled prompts, tool output, continuation summaries and sub-agent chatter; replaces pasted material and keeps only the opening of long documents; drops edited-and-resent duplicates and forked copies.
- Writes into the daily note of the Daily notes core plugin (its folder, date format and template), only between `<!-- said-today:start -->` and `<!-- said-today:end -->`; the rest of the note is never touched.
- Redacts API keys (OpenAI, Anthropic, Google, AWS, GitHub, Slack), JSON web tokens, private key blocks, database connection strings, passwords, email addresses, Chinese ID and mobile numbers and Japanese phone numbers before anything is shown or written; custom patterns can be added; the preview highlights every replacement and lets you leave entries out.
- Runs once a day at a chosen time while Obsidian is open, catches up to seven missed days on the next start (three seconds after the window is ready, so opening Obsidian stays quick; nothing is read at startup), and notes which sources could not be read.
- Asks before the first run which folders outside the vault may be read. Nothing is sent anywhere; the plugin's own data holds only settings and per-file bookkeeping, never message text.
