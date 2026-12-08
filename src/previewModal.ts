import { Component, MarkdownRenderer, Modal, Notice, Setting, setIcon } from 'obsidian';
import { conversationKey, plainTitle, reportReason, showContext, unread } from './render';
import { DayDraft, Entry, SOURCE_LABEL } from './types';

export type PreviewView = 'note' | 'entries';

export interface PreviewOptions {
	redactionOn: boolean;
	includeContext: boolean;
	/** Opening and closing marks around your words, as the note will have them. */
	quotes?: [string, string];
	/** The Markdown the day would get, without its heading; shown rendered in the Note view. */
	render?: (draft: DayDraft) => string;
	/** Which view opens first; the Note view needs `render`. */
	view?: PreviewView;
	/** Days whose section you changed by hand since it was written; writing replaces those changes. */
	edited?: string[];
	/** Left out for the sample: the modal then only shows, with no way to write. */
	onWrite?: (drafts: DayDraft[]) => Promise<void>;
	/** Called once when the preview closes, written or not. */
	onClose?: () => void;
}

/**
 * What is about to be written. The Note view shows the section exactly as the daily note will render it;
 * the Entries view lists each message with its redacted parts highlighted, and any entry can be dropped there.
 */
export class PreviewModal extends Modal {
	private writing = false;
	private view: PreviewView;
	private markdown: Component | null = null;

	constructor(private plugin: { app: Modal['app'] }, private drafts: DayDraft[], private opts: PreviewOptions) {
		super(plugin.app);
		this.view = opts.render ? opts.view ?? 'note' : 'entries';
	}

	onOpen(): void {
		this.modalEl.addClass('said-today-preview-modal');
		this.render();
	}

	private render(): void {
		const { contentEl } = this;
		this.markdown?.unload();
		this.markdown = null;
		contentEl.empty();
		contentEl.addClass('said-today-preview');
		const total = this.drafts.reduce((n, d) => n + d.entries.length, 0);
		const onWrite = this.opts.onWrite;
		this.setTitle(!onWrite ? 'Said today · Sample' : this.drafts.length === 1 ? `Said today · ${this.drafts[0].day}` : `Said today · ${this.drafts.length} days`);
		if (this.opts.render) this.renderSwitch(contentEl);
		if (!this.opts.redactionOn) {
			contentEl.createDiv({ cls: 'said-today-warning', text: onWrite ? 'Redaction is off. Keys, emails and phone numbers below will be written exactly as typed.' : 'Redaction is off, so a real run would keep keys, emails and phone numbers exactly as typed.' });
		}
		const edited = this.opts.edited ?? [];
		if (onWrite && edited.length) {
			contentEl.createDiv({ cls: 'said-today-warning', text: `You changed the Said today section of ${edited.join(', ')} after it was written. Writing replaces it, your changes included.` });
		}
		const body = contentEl.createDiv({ cls: 'said-today-preview-body' });
		for (const draft of this.drafts) this.renderDay(body, draft);
		const footer = new Setting(contentEl).setClass('said-today-footer');
		if (!onWrite) {
			footer.addButton(b => b.setCta().setButtonText('Close').onClick(() => this.close()));
			return;
		}
		footer
			.addButton(b => b.setButtonText('Cancel').onClick(() => this.close()))
			.addButton(b => b.setCta().setButtonText(total ? `Write ${total} ${total === 1 ? 'entry' : 'entries'}` : 'Write anyway').onClick(async () => {
				if (this.writing) return;
				this.writing = true;
				b.setDisabled(true);
				try {
					await onWrite(this.drafts);
					this.close();
				} catch (error) {
					new Notice(`The note could not be written: ${error instanceof Error ? error.message : String(error)}`);
					this.writing = false;
					b.setDisabled(false);
				}
			}));
	}

	/** Two views of the same day: as the note will look, and one message per row. */
	private renderSwitch(parent: HTMLElement): void {
		const bar = parent.createDiv({ cls: 'said-today-switch', attr: { role: 'tablist', 'aria-label': 'Preview' } });
		const tab = (view: PreviewView, label: string) => {
			const button = bar.createEl('button', { text: label, cls: 'said-today-switch-option', attr: { type: 'button', role: 'tab', 'aria-selected': String(this.view === view) } });
			if (this.view === view) button.addClass('is-active');
			button.addEventListener('click', () => {
				if (this.view === view) return;
				this.view = view;
				this.render();
			});
		};
		tab('note', 'Note');
		tab('entries', 'Entries');
	}

	private renderDay(parent: HTMLElement, draft: DayDraft): void {
		const section = parent.createDiv({ cls: 'said-today-day' });
		if (this.drafts.length > 1) section.createEl('h3', { text: draft.day });
		const redactions = draft.entries.reduce((n, e) => n + e.redactions, 0);
		const bits = [`${draft.entries.length} ${draft.entries.length === 1 ? 'entry' : 'entries'}`];
		if (redactions) bits.push(`${redactions} redacted`);
		if (draft.omitted) bits.push(draft.picked ? `${draft.omitted} not picked` : `${draft.omitted} over the daily limit`);
		section.createDiv({ cls: 'said-today-summary', text: bits.join(' · ') });
		const missing = draft.reports.filter(unread);
		if (missing.length) section.createDiv({ cls: 'said-today-summary', text: `Not read: ${missing.map(r => `${SOURCE_LABEL[r.source]} (${reportReason(r)})`).join('; ')}` });
		if (this.view === 'note' && this.opts.render) {
			this.renderNote(section, draft);
			return;
		}
		if (!draft.entries.length) {
			section.createEl('p', { cls: 'said-today-empty', text: 'Nothing you typed was picked for this day. Writing adds a line saying so, with the sources that were not read.' });
			return;
		}
		const list = section.createDiv({ cls: 'said-today-list' });
		const titles = new Map<string, string>();
		for (const e of draft.entries) if (!titles.has(conversationKey(e))) titles.set(conversationKey(e), plainTitle(e));
		draft.entries.forEach((entry, index) => this.renderEntry(list, draft, entry, index, titles.get(conversationKey(entry)) ?? ''));
	}

	/** The section rendered by Obsidian itself, with the plugin's styles, and every redacted part highlighted. */
	private renderNote(parent: HTMLElement, draft: DayDraft): void {
		const render = this.opts.render;
		if (!render) return;
		const el = parent.createDiv({ cls: 'said-today-note markdown-rendered' });
		if (!this.markdown) {
			this.markdown = new Component();
			this.markdown.load();
		}
		const replaced = new Set<string>();
		for (const e of draft.entries) for (const [start, end] of e.marks) replaced.add(e.shown.slice(start, end));
		void MarkdownRenderer.render(this.app, render(draft), el, '', this.markdown).then(() => markReplaced(el, replaced));
	}

	private renderEntry(list: HTMLElement, draft: DayDraft, entry: Entry, index: number, title: string): void {
		if (this.opts.includeContext && showContext(draft.entries, index)) {
			const said = list.createDiv({ cls: 'said-today-context' });
			said.createSpan({ cls: 'said-today-context-label', text: `${SOURCE_LABEL[entry.source]} said` });
			said.appendText(entry.contextShown);
		}
		const [open, close] = this.opts.quotes ?? ['', ''];
		const row = list.createDiv({ cls: 'said-today-entry' });
		const body = row.createDiv({ cls: 'said-today-entry-body' });
		const meta = body.createDiv({ cls: 'said-today-meta' });
		meta.createSpan({ cls: 'said-today-meta-time', text: entry.time });
		if (entry.nextDay) meta.createSpan({ cls: 'said-today-meta-next-day', text: 'next day' });
		meta.createSpan({ text: SOURCE_LABEL[entry.source] });
		if (title) meta.createSpan({ cls: 'said-today-meta-title', text: title });
		const text = body.createDiv({ cls: 'said-today-text' });
		text.appendText(open);
		let cursor = 0;
		for (const [start, end] of entry.marks) {
			if (start > cursor) text.appendText(entry.shown.slice(cursor, start));
			text.createEl('mark', { cls: 'said-today-mark', text: entry.shown.slice(start, end) });
			cursor = end;
		}
		text.appendText(`${entry.shown.slice(cursor)}${close}`);
		const remove = row.createEl('button', { cls: 'clickable-icon said-today-remove', attr: { 'aria-label': 'Leave this one out' } });
		setIcon(remove, 'x');
		remove.addEventListener('click', () => {
			leaveOut(draft, index);
			this.render();
		});
	}

	onClose(): void {
		this.opts.onClose?.();
		this.markdown?.unload();
		this.markdown = null;
		this.contentEl.empty();
	}
}

/**
 * Drops one entry. When an unnamed conversation was called by the words of that entry, the name moves on to
 * the next listed entry of the conversation (or a neutral name), so words left out do not stay in the index.
 */
export function leaveOut(draft: DayDraft, index: number): void {
	const [gone] = draft.entries.splice(index, 1);
	if (!gone) return;
	const summary = draft.conversations?.find(c => c.source === gone.source && c.sessionId === gone.sessionId);
	if (!summary || summary.sessionTitle.trim() || summary.firstShown !== gone.shown) return;
	const next = draft.entries.find(e => e.source === gone.source && e.sessionId === gone.sessionId);
	summary.firstShown = next ? next.shown : '';
}

/** Wraps each replaced part (`[key removed]`, `[email]` …) of the rendered note in a highlight. */
function markReplaced(root: HTMLElement, replaced: Set<string>): void {
	const needles = Array.from(replaced).filter(Boolean).sort((a, b) => b.length - a.length);
	if (!needles.length) return;
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	const nodes: Text[] = [];
	for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
	for (const node of nodes) {
		const text = node.data;
		let cursor = 0;
		const parts: Array<string | HTMLElement> = [];
		while (cursor < text.length) {
			let best = -1;
			let found = '';
			for (const needle of needles) {
				const at = text.indexOf(needle, cursor);
				if (at !== -1 && (best === -1 || at < best)) { best = at; found = needle; }
			}
			if (best === -1) break;
			if (best > cursor) parts.push(text.slice(cursor, best));
			parts.push(createEl('mark', { cls: 'said-today-mark', text: found }));
			cursor = best + found.length;
		}
		if (!parts.length) continue;
		if (cursor < text.length) parts.push(text.slice(cursor));
		node.replaceWith(...parts);
	}
}
