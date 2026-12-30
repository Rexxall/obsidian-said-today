# Changelog

## 0.5.1

- Settings that cannot be read are never overwritten: the file is copied first, or left alone.
- A password on the next line, or with Markdown marks inside, is now hidden too.
- Conversations you left out stay out: by title also in very long logs, and in the nightly run after you dropped entries in a first preview. An export that does not say whose it is stays out once an account is known.
- A folder that cannot be read is reported as not read, not as a day without messages. That day is completed once it can be read, and other sources stay up to date meanwhile.
- Section markers quoted in your own words or shown in a code block are never taken for the section, so your text around them is safe.
- Turning the nightly run off while it is reading stops it, and nothing is written.
- Very long words and messages with many links no longer hold Obsidian up.

## 0.5.0

- What you say after the nightly run, until your day ends at 04:00, is now added too. Opening Obsidian after midnight collects the day that is ending.
- Nothing opens by itself any more: the nightly run and missed days show in the status bar, and the preview opens when you click there.
- More is redacted: passwords in quotes, private keys that were cut off, Stripe, Hugging Face, npm, GitLab, Groq, xAI, Google OAuth, SendGrid and Telegram bot keys, Slack app tokens and webhooks, Authorization headers, values named like `API_KEY=` or `CLIENT_SECRET=`, and US phone numbers. Long messages are redacted before they are shortened.
- A short message is no longer dropped because a later one starts with the same words, and the same words on two days stay on both.
- When part of a ChatGPT export or a log cannot be read, the section says so, and with the preview off the section already in the note is kept.

## 0.4.2

- **Short passwords are masked again.** A password that ended a clause (`password=7x9;`) could stay in the note.
- **Your own redaction rules see the whole text.** A built-in rule that masked a password first could cut a rule such as `password=.*` short and leave the rest of the line in the note. In an assistant's reply, your rules also match words written with underscores, and a `$1` in your placeholder never brings back what another rule hides.
- **A cancelled first preview stays cancelled.** The day is not written by the timer, a retry, a restart or the catch-up on the next days until you confirm it, and a day you confirmed by hand is not written again by a later start.
- A retry that was still saved when Obsidian closed is not replayed over a section already written.
- Turning the plugin off right after Obsidian starts also stops the catch-up.
- A source switched on in settings stays off until you save the folder page, and the settings page redraws after you do. The daily note row shows the current *Daily notes* settings.
- A comma after a password stays in the sentence.

## 0.4.1

- **Your edits are not overwritten.** Right before a day is written, its section is checked again: if it changed or was deleted while the preview was open, that day is left alone and you are told. A section the plugin wrote that you deleted or emptied since, or a daily note you deleted, is no longer put back, with the preview off too (0.3.0 wrote it again). An empty section, such as the markers in your daily-note template, is written into as usual; one that already holds words of yours is left alone. When a source cannot be read, a section already there is kept instead of being rewritten without that source, and you are told. Before a preview replaces a section the plugin wrote that you removed or emptied since, or remakes a daily note you deleted, it says so. A section written by 0.3.0 or earlier, or so long ago that the plugin no longer keeps its record, counts as possibly edited: the preview warns before replacing it, and without a preview it is skipped with a notice.
- **Redaction never removes less than 0.3.0 or 0.4.0 did.** Each message, title and assistant line is also checked with the built-in rules of both earlier versions, and whatever they would have removed is removed too; only a closing bracket that ends a Markdown link is left to the link. So `wifiPassword: …`, `db_password=…` and bracketed values in links (`?token=ab(cd)ef`, `?password=Kiwi[blue]99`) are redacted again, while a link keeps its own closing bracket. Also caught now: a card number followed by its expiry (`4111 1111 1111 1111 12/29`) and phones written `+1 (415) 555-0123`. The assistant's line is redacted before it is shortened and keeps underscores, so a key such as `ghp_…`, or one in italics, is recognised; text is also checked flattened the way the earlier versions flattened the assistant's line (Markdown marks and underscores, each run one space), so `password_is_…` or a card number written with underscores is caught; a custom placeholder that repeats its match goes through the built-in rules too, and over a secret a built-in or earlier rule hides it gives way to `[removed]`; the shortened line never cuts a placeholder. A custom rule whose replacement starts with `$1` keeps that group in place only when it opens the match; otherwise the whole match is replaced, as before. As in 0.3.0, punctuation right after a password value goes with it, now after `pass`, `pw` and `pin` too, and so does the rest of a link after `?password=` (`&next=home` included). Backslashes typed right before `<` can no longer cancel the escaping that keeps HTML in your words from running.
- **Conversation titles are redacted** like your words. The index names every conversation of the day, including ones with nothing listed, so an address in a title was written as typed.
- **Opening a preview never loads images.** In the Note view every image embed in your words shows as text, whatever its form, inside inline code too; the note itself is written unchanged. The Note view now also shows the section's heading and resolves links against the day's note, so it matches what is written.
- **The first-run icon always leads to a preview,** even with *Preview before writing* off, and goes away once a source is on, from the icon or from the settings.
- **Messages that differ only in a number are both kept** (`1.5 px` and `15 px`, or `1:5` and `1.5`, `.5` and `5`, `1：5` and `15`, counted as the same follow-up). A point that only ends a sentence (`step 1.`) still counts as the same words.
- **A run at the set time while today's preview is open tries again** once that preview is closed without writing, even after midnight or after a restart, so what you said after opening it is not lost. If you write today from a preview after the run time, that counts as the day's run, across a restart too: nothing you left out is collected back. While that preview stays open the plugin waits quietly, and the next day's run is not held up. Turning the preview off while a run reads the logs no longer leaves that day stuck as "preview already open".
- With the index off, conversations are no longer summarized, as in 0.3.0. With it on, the Entries view names conversations as the index does. In the Note view, built-in placeholders in the assistant's lines are highlighted too. A ChatGPT account is no longer called "not in the folder" while the ChatGPT source is off.
- As since 0.3.0, the same words said in two apps in the same minute count once, in the index too; a timeline line shows the time of the message listed, while the index shows the conversation's whole span.

## 0.4.0

- **Chinese and Japanese interface:** settings, commands, the source list, the preview and notices follow Obsidian's language (Chinese or Japanese; English for every other language). What is written into the daily note is unchanged.
- **A place to start:** until a source is on, the ribbon has a speech-bubble icon that opens the source list; once you save a source, today's preview opens. Vaults that already read a source do not get the icon.
- **Index of the day** at the top of the section: every conversation on one numbered line with its time span, app and how many messages you sent, including those with no highlight below. It is on for new installs; when you upgrade, it starts off and your overview line stays, so the note keeps its look until you turn the index on. With the index on, each conversation's title, and each line of the timeline layout, shows the conversation's whole time span and the same name as in the index; with it off, the section is written exactly as in 0.3.0.
- **The preview shows the note**: the *Note* view renders the section exactly as the daily note will, redactions highlighted; *Entries* keeps the one-per-row list with the ×. The sample opens on *Note*. The write button stays in view on long days, and the quotation marks follow your setting.
- **Hand edits are not lost silently**: when a day's section was changed by hand since it was written, the preview says so before replacing it; without a preview that day is skipped with a notice.
- **Redaction** also catches card numbers (Luhn-checked, typed as 15 or 16 digits or in 4-4-4-4 / 4-6-5 groups, so two dates side by side or a millisecond timestamp are left alone), phone numbers with a country code, Japanese landlines in parentheses and mobiles without hyphens, `pw` / `pass` / パスワード / 暗証番号 passwords, and `?token=`-style secrets in links.
- **Highlights** count "do not …" and "remember to …", and a follow-up repeated across sessions ("and the lint warning?") is kept once.
- Settings no longer look into a source's folder before you turn that source on.
- A day already shown in an open preview is not previewed again (a catch-up and a manual run used to stack two previews of one day).
- In a narrow pane, conversation titles and index lines wrap instead of running past the edge.
- The assistant's line under your message is set upright in a muted, smaller type, which reads better in Chinese and Japanese than a slanted one; the same at the top of a conversation.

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
