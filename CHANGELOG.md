# Changelog

## 0.1.0

First release.

- Reads what you typed in Claude Code (`~/.claude/projects`), Codex (`~/.codex`, plain and zstd-compressed logs, user-opened threads only) and ChatGPT exports (ZIP files or extracted folders, one account at a time).
- Keeps only your own words, quoted verbatim, each with the time, the source and the session title. The end of the reply you were answering sits above your words, named by its source and shown once even when several messages answered it; messages typed after midnight are marked "next day".
- Skips reminders, scheduled prompts, tool output, continuation summaries and sub-agent chatter; replaces pasted material and keeps only the opening of long documents; drops edited-and-resent duplicates and forked copies.
- Writes into the daily note of the Daily notes core plugin (its folder, date format and template), only between `<!-- said-today:start -->` and `<!-- said-today:end -->`; the rest of the note is never touched.
- Redacts API keys (OpenAI, Anthropic, Google, AWS, GitHub, Slack), JSON web tokens, private key blocks, database connection strings, passwords, email addresses, Chinese ID and mobile numbers and Japanese phone numbers before anything is shown or written; custom patterns can be added; the preview highlights every replacement and lets you leave entries out.
- Runs once a day at a chosen time while Obsidian is open, catches up to seven missed days on the next start, and notes which sources could not be read.
- Asks before the first run which folders outside the vault may be read. Nothing is sent anywhere; the plugin's own data holds only settings and per-file bookkeeping, never message text.
