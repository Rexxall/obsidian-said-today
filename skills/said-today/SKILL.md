---
name: said-today
description: Write the user's own messages from local Claude Code, Codex and ChatGPT histories into Obsidian daily notes. Use when asked to collect a diary day, preview its entries or review source-folder access.
---

# Said Today

Said Today collects messages from the sources the user enables, applies the configured redactions and writes a marked section into the corresponding daily note.

## Before you start

Keep Obsidian Desktop 1.13.0+ running with the target vault open. The CLI needs the 1.12.7+ installer and this plugin requires app version 1.13.0+. Enable **Settings → General → Command line interface** and install and enable **Said Today** in that vault. From the vault directory, run:

```sh
obsidian commands filter=said-today
```

Check the output for the command ID before invoking it. The CLI can report an error with exit status 0. If the app cannot be reached or the ID is missing, resolve that first.

All sources start off. In the plugin settings, check the diary time zone, day-start hour (04:00 by default), source folders and daily-note destination with the user.

## Commands

The write commands choose their targets from the diary settings. The active note does not select the day.

| Run                                             | Note or selection | What happens                                                                                                                                      |
| ----------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `obsidian command id=said-today:write-today`    | Any               | Collects the current diary day. Opens source consent if needed, then a preview by default. With preview disabled it writes immediately.           |
| `obsidian command id=said-today:write-day`      | Any               | Opens the date dialog, initially set to the previous diary day. Enter YYYY-MM-DD and choose Collect. The same consent and preview settings apply. |
| `obsidian command id=said-today:sample-preview` | Any               | Opens a preview of bundled made-up logs. Needs no source consent and has no write button; nothing is written.                                     |
| `obsidian command id=said-today:review-folders` | Any               | Opens the source-consent dialog. Save applies the selected sources. Cancel leaves them unchanged.                                                 |

## Files and formats

Read the sources through the plugin, with the user's chosen access. Claude Code reads per-session `.jsonl` logs. Codex reads eligible user-started session files such as `rollout-2030-05-02T10-00-00-demo.jsonl` or the compressed `.jsonl.zst` equivalent. ChatGPT reads an official export ZIP or extracted folder with `conversations.json` or numbered parts such as `conversations-1.json`. Choose the intended account in settings if exports contain several accounts. Preserve these source files as read-only.

These fictional excerpts illustrate the source formats. Use the user's original exports for collection.

- Claude Code, one session line in `demo.jsonl`:

  ```text
  {"type":"user","timestamp":"2030-05-02T10:00:00Z","message":{"role":"user","content":"When do the exhibits open?"}}
  ```

- Codex, two lines in a rollout:

  ```text
  {"type":"session_meta","payload":{"id":"exhibit-demo","thread_source":"user"}}
  {"type":"response_item","timestamp":"2030-05-02T10:00:00Z","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"Compare the map scales."}]}}
  ```

- ChatGPT, one conversation in `conversations.json` (the timestamp is in seconds):

  ```text
  [{"id":"demo","mapping":{"m1":{"message":{"author":{"role":"user"},"create_time":1903946400,"content":{"parts":["Sketch a reading timetable."]}}}}}]
  ```

The daily-notes folder, date format and template determine the output path. With folder `Journal` and format `YYYY-MM-DD`, the target for May 2 is `Journal/2030-05-02.md`. The plugin creates missing notes and folders and applies the template on creation. With no configured folder or format, it uses a date-named note at the vault root. No custom frontmatter or input code block is needed.

A minimal generated block on an empty day looks like this:

```text
<!-- said-today:start -->
## Said today

*Nothing you said was found for this day.*
<!-- said-today:end -->
```

On a run with entries, the block contains grouped conversation callouts or timeline entries according to the layout setting. A rerun replaces the text between the markers, inclusive. Put any personal commentary outside the block. To choose placement, you can create the approved daily note or add a Markdown heading matching the plugin's **Write under heading** setting. Let the plugin generate the entries.

## Safety

Confirm the day, source choices and destination before collecting or writing. Let the user review the preview for sensitive material, including optional assistant context. Redaction rules cannot identify every private detail. Keep raw histories and diary excerpts out of external services. Leave plugin bookkeeping and credentials in `data.json` alone, and never delete the daily note to rerun a day.

## Check it worked

Use the vault path from the write notice. Inspect the marker pair, date and surrounding text locally, for example with `obsidian read path="Journal/2030-05-02.md"` when the user has authorized reading that note. A “Not read” line identifies a source the run missed. Confirm the result with the date and count, without quoting private messages.
