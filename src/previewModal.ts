import { Modal, Notice, Setting, setIcon } from 'obsidian';
import { conversationKey, groupByConversation, reportReason, showContext, unread } from './render';
import { DayDraft, Entry, SOURCE_LABEL } from './types';

export interface PreviewOptions {
	redactionOn: boolean;
	includeContext: boolean;
	/** Left out for the sample: the modal then only shows, with no way to write. */
	onWrite?: (drafts: DayDraft[]) => Promise<void>;
}

/** What is about to be written, with redacted parts highlighted; any entry can be dropped first. */
export class PreviewModal extends Modal {
	private writing = false;

	constructor(private plugin: { app: Modal['app'] }, private drafts: DayDraft[], private opts: PreviewOptions) {
		super(plugin.app);
	}

	onOpen(): void {
		this.modalEl.addClass('said-today-preview-modal');
		this.render();
	}

	private render(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass('said-today-preview');
		const total = this.drafts.reduce((n, d) => n + d.entries.length, 0);
		const onWrite = this.opts.onWrite;
		this.setTitle(!onWrite ? 'Said today · Sample' : this.drafts.length === 1 ? `Said today · ${this.drafts[0].day}` : `Said today · ${this.drafts.length} days`);
		if (!this.opts.redactionOn) {
			contentEl.createDiv({ cls: 'said-today-warning', text: 'Redaction is off. Keys, emails and phone numbers below will be written exactly as typed.' });
		}
		for (const draft of this.drafts) this.renderDay(contentEl, draft);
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
		if (!draft.entries.length) {
			section.createEl('p', { cls: 'said-today-empty', text: 'Nothing you typed was found for this day. Writing adds a line saying so, with the sources that were not read.' });
			return;
		}
		const list = section.createDiv({ cls: 'said-today-list' });
		const titles = new Map(groupByConversation(draft.entries).map(c => [conversationKey(c), c.title]));
		draft.entries.forEach((entry, index) => this.renderEntry(list, draft, entry, index, titles.get(conversationKey(entry)) ?? ''));
	}

	private renderEntry(list: HTMLElement, draft: DayDraft, entry: Entry, index: number, title: string): void {
		if (this.opts.includeContext && showContext(draft.entries, index)) {
			const said = list.createDiv({ cls: 'said-today-context' });
			said.createSpan({ cls: 'said-today-context-label', text: `${SOURCE_LABEL[entry.source]} said` });
			said.appendText(entry.contextShown);
		}
		const row = list.createDiv({ cls: 'said-today-entry' });
		const body = row.createDiv({ cls: 'said-today-entry-body' });
		const meta = body.createDiv({ cls: 'said-today-meta' });
		meta.createSpan({ cls: 'said-today-meta-time', text: entry.time });
		if (entry.nextDay) meta.createSpan({ cls: 'said-today-meta-next-day', text: 'next day' });
		meta.createSpan({ text: SOURCE_LABEL[entry.source] });
		if (title) meta.createSpan({ cls: 'said-today-meta-title', text: title });
		const text = body.createDiv({ cls: 'said-today-text' });
		text.appendText('「');
		let cursor = 0;
		for (const [start, end] of entry.marks) {
			if (start > cursor) text.appendText(entry.shown.slice(cursor, start));
			text.createEl('mark', { cls: 'said-today-mark', text: entry.shown.slice(start, end) });
			cursor = end;
		}
		text.appendText(`${entry.shown.slice(cursor)}」`);
		const remove = row.createEl('button', { cls: 'clickable-icon said-today-remove', attr: { 'aria-label': 'Leave this one out' } });
		setIcon(remove, 'x');
		remove.addEventListener('click', () => {
			draft.entries.splice(index, 1);
			this.render();
		});
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
