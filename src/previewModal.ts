import { Component, MarkdownRenderer, Modal, Notice, Setting, setIcon } from 'obsidian';
import { t } from './i18n';
import { BUILTIN_RULES } from './redact';
import { conversationKey, plainTitle, reportReason, showContext, unread, withoutRemoteImages } from './render';
import { DayDraft, Entry, SourceReport, SOURCE_LABEL } from './types';

// The same reports appear in the note. Translate their descriptions only for the preview UI.
function previewReason(report: SourceReport): string {
	const reason = reportReason(report);
	switch (reason) {
		case 'folder not found': return t(reason, '找不到文件夹', 'フォルダが見つかりません');
		case 'could not be read': return t(reason, '读取失败', '読み込めませんでした');
		case 'choose an account': return t(reason, '请选择账号', 'アカウントを選択してください');
		case 'several accounts found; choose one in settings':
			return t(reason, '找到多个账号，请在设置中选择一个', '複数のアカウントが見つかりました。設定で選択してください');
	}
	const count = /^(\d+) file\(s\) could not be read$/.exec(reason)?.[1];
	return count ? t(reason, `有 ${count} 个文件读取失败`, `${count} 件のファイルを読み込めませんでした`) : reason;
}

/** ChatGPT exports without an account name, next to one that has it. */
export function leftOutText(n: number): string {
	return t(
		`${n} ChatGPT ${n === 1 ? 'export does' : 'exports do'} not say whose ${n === 1 ? 'it is and was' : 'they are and were'} left out.`,
		`有 ${n} 份 ChatGPT 导出没写是哪个账号的，没有读取。`,
		`アカウントが分からない ChatGPT のエクスポート ${n} 件は読み込んでいません。`,
	);
}

export type PreviewView = 'note' | 'entries';

export interface PreviewOptions {
	redactionOn: boolean;
	includeContext: boolean;
	/** Opening and closing marks around your words, as the note will have them. */
	quotes?: [string, string];
	/** The Markdown the day would get, without its heading; shown rendered in the Note view. */
	render?: (draft: DayDraft) => string;
	/** Where the day's note is, so links and images in the Note view resolve as they will in the note. */
	sourcePath?: (day: string) => string;
	/** The index is on: conversations are named as the index names them. */
	named?: boolean;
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
		const dayCount = this.drafts.length;
		this.setTitle(!onWrite ? t('Said today · Sample', 'Said Today · 示例', 'Said Today · サンプル') : dayCount === 1
			? t(`Said today · ${this.drafts[0].day}`, `Said Today · ${this.drafts[0].day}`, `Said Today · ${this.drafts[0].day}`)
			: t(`Said today · ${dayCount} days`, `Said Today · ${dayCount} 天`, `Said Today · ${dayCount} 日分`));
		if (this.opts.render) this.renderSwitch(contentEl);
		if (!this.opts.redactionOn) {
			contentEl.createDiv({ cls: 'said-today-warning', text: onWrite ? t(
				'Redaction is off. Keys, emails and phone numbers below will be written exactly as typed.',
				'打码已关闭。下面的密钥、邮箱和电话号码会原样写入。',
				'マスキングはオフです。以下のキー、メールアドレス、電話番号はそのまま書き込まれます。',
			) : t(
				'Redaction is off, so a real run would keep keys, emails and phone numbers exactly as typed.',
				'打码已关闭。实际写入时会保留密钥、邮箱和电话号码的原文。',
				'マスキングはオフです。実際に書き込むと、キー、メールアドレス、電話番号はそのまま残ります。',
			) });
		}
		const edited = this.opts.edited ?? [];
		if (onWrite && edited.length) {
			const dates = edited.join(', ');
			contentEl.createDiv({ cls: 'said-today-warning', text: t(
				`The Said today section of ${dates} may hold your own edits: it was changed, emptied or removed after it was written, the note was deleted, or an older version wrote it. Writing replaces it (or makes the note again), edits included.`,
				`${dates} 日记里的 Said today 一节可能有你自己的修改：写入后被改过、清空、删掉，或整篇日记被删，或由旧版本写入。写入会覆盖它（或重新建出日记），包括你的修改。`,
				`${dates} の「Said today」セクションに手動の変更がある可能性があります（書き込み後の変更・削除、ノート自体の削除、または旧バージョンでの書き込み）。書き込むと、変更も含めて置き換わります（ノートも作り直されます）。`,
			) });
		}
		const body = contentEl.createDiv({ cls: 'said-today-preview-body' });
		for (const draft of this.drafts) this.renderDay(body, draft);
		const footer = new Setting(contentEl).setClass('said-today-footer');
		if (!onWrite) {
			footer.addButton(b => b.setCta().setButtonText(t('Close', '关闭', '閉じる')).onClick(() => this.close()));
			return;
		}
		footer
			.addButton(b => b.setButtonText(t('Cancel', '取消', 'キャンセル')).onClick(() => this.close()))
			.addButton(b => b.setCta().setButtonText(total ? t(`Write ${total} ${total === 1 ? 'entry' : 'entries'}`, `写入 ${total} 条`, `${total} 件を書き込む`) : t('Write anyway', '仍然写入', 'そのまま書き込む')).onClick(async () => {
				if (this.writing) return;
				this.writing = true;
				b.setDisabled(true);
				try {
					await onWrite(this.drafts);
					this.close();
				} catch (error) {
					const reason = error instanceof Error ? error.message : String(error);
					new Notice(t(`The note could not be written: ${reason}`, `无法写入日记：${reason}`, `ノートに書き込めませんでした：${reason}`));
					this.writing = false;
					b.setDisabled(false);
				}
			}));
	}

	/** Two views of the same day: as the note will look, and one message per row. */
	private renderSwitch(parent: HTMLElement): void {
		const bar = parent.createDiv({ cls: 'said-today-switch', attr: { role: 'tablist', 'aria-label': t('Preview', '预览', 'プレビュー') } });
		const tab = (view: PreviewView, label: string) => {
			const button = bar.createEl('button', { text: label, cls: 'said-today-switch-option', attr: { type: 'button', role: 'tab', 'aria-selected': String(this.view === view) } });
			if (this.view === view) button.addClass('is-active');
			button.addEventListener('click', () => {
				if (this.view === view) return;
				this.view = view;
				this.render();
			});
		};
		tab('note', t('Note', '日记', 'ノート'));
		tab('entries', t('Entries', '条目', '項目'));
	}

	private renderDay(parent: HTMLElement, draft: DayDraft): void {
		const section = parent.createDiv({ cls: 'said-today-day' });
		if (this.drafts.length > 1) section.createEl('h3', { text: draft.day });
		const redactions = draft.entries.reduce((n, e) => n + e.redactions, 0);
		const count = draft.entries.length;
		const bits = [t(`${count} ${count === 1 ? 'entry' : 'entries'}`, `${count} 条`, `${count} 件`)];
		if (redactions) bits.push(t(`${redactions} redacted`, `已打码 ${redactions} 处`, `${redactions} か所をマスキング`));
		if (draft.omitted) bits.push(draft.picked
			? t(`${draft.omitted} not picked`, `${draft.omitted} 条未选中`, `選外 ${draft.omitted} 件`)
			: t(`${draft.omitted} over the daily limit`, `${draft.omitted} 条超出每日上限`, `1日の上限を超えた項目 ${draft.omitted} 件`));
		section.createDiv({ cls: 'said-today-summary', text: bits.join(' · ') });
		const missing = draft.reports.filter(unread);
		if (missing.length) {
			const sources = missing.map(r => `${SOURCE_LABEL[r.source]} (${previewReason(r)})`);
			section.createDiv({ cls: 'said-today-summary', text: t(`Not read: ${sources.join('; ')}`, `未读取：${sources.join('、')}`, `読み込めなかったもの：${sources.join('、')}`) });
		}
		for (const { leftOut } of draft.reports) if (leftOut) section.createDiv({ cls: 'said-today-summary', text: leftOutText(leftOut) });
		if (this.view === 'note' && this.opts.render) {
			this.renderNote(section, draft);
			return;
		}
		if (!draft.entries.length) {
			section.createEl('p', { cls: 'said-today-empty', text: t(
				'Nothing you typed was picked for this day. Writing adds a line saying so, with the sources that were not read.',
				'当天没有选中任何消息。写入后，日记里会注明这一点，并列出未能读取的来源。',
				'この日のメッセージは選ばれませんでした。書き込むと、その旨と、読み込みに失敗した対象がノートに記載されます。',
			) });
			return;
		}
		const list = section.createDiv({ cls: 'said-today-list' });
		const titles = new Map<string, string>();
		// With the index on, a conversation is called what the Note view and the index call it.
		if (this.opts.named) for (const c of draft.conversations ?? []) titles.set(conversationKey(c), plainTitle({ sessionTitle: c.sessionTitle, shown: c.firstShown }));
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
		// Redactions in the assistant's lines have no marks; their placeholders are highlighted where they appear.
		if (this.opts.redactionOn && this.opts.includeContext) for (const e of draft.entries) for (const p of PLACEHOLDERS) if (e.contextShown.includes(p)) replaced.add(p);
		void MarkdownRenderer.render(this.app, withoutRemoteImages(render(draft)), el, this.opts.sourcePath?.(draft.day) ?? '', this.markdown).then(() => markReplaced(el, replaced));
	}

	private renderEntry(list: HTMLElement, draft: DayDraft, entry: Entry, index: number, title: string): void {
		if (this.opts.includeContext && showContext(draft.entries, index)) {
			const said = list.createDiv({ cls: 'said-today-context' });
			said.createSpan({ cls: 'said-today-context-label', text: t(`${SOURCE_LABEL[entry.source]} said`, `${SOURCE_LABEL[entry.source]} 的回复`, `${SOURCE_LABEL[entry.source]} の返信`) });
			said.appendText(entry.contextShown);
		}
		const [open, close] = this.opts.quotes ?? ['', ''];
		const row = list.createDiv({ cls: 'said-today-entry' });
		const body = row.createDiv({ cls: 'said-today-entry-body' });
		const meta = body.createDiv({ cls: 'said-today-meta' });
		meta.createSpan({ cls: 'said-today-meta-time', text: entry.time });
		if (entry.nextDay) meta.createSpan({ cls: 'said-today-meta-next-day', text: t('next day', '次日', '翌日') });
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
		const remove = row.createEl('button', { cls: 'clickable-icon said-today-remove', attr: { 'aria-label': t('Leave this one out', '排除这条消息', 'この項目を除く') } });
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
/** The fixed text each built-in rule puts in place of what it removes. */
const PLACEHOLDERS = Array.from(new Set(BUILTIN_RULES.map(r => r.replacement.replace(/\$\d/g, '')).filter(Boolean)));

function markReplaced(root: HTMLElement, replaced: Set<string>): void {
	const needles = Array.from(replaced).filter(Boolean).sort((a, b) => b.length - a.length);
	if (!needles.length) return;
	const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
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
