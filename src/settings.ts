import { Notice, Platform, PluginSettingTab, Setting, SettingDefinitionItem, apiVersion } from 'obsidian';
import { ConsentModal } from './consentModal';
import { dailyNoteConfig } from './dailyNote';
import { isValidClock, isValidZone, resolveZone } from './days';
import type SaidTodayPlugin from './main';
import { BUILTIN_RULES, parseCustomRules } from './redact';
import { Layout, QuoteStyle } from './render';
import { probeChatgpt } from './sources/chatgpt';
import { probeClaude } from './sources/claude';
import { probeCodex } from './sources/codex';
import { feedbackUrl, platformName, type FeedbackKind } from './feedback';
import { expandHome, shortenHome } from './sources/fsutil';
import { zstdBackend } from './sources/zstd';
import { SOURCE_LABEL, SourceId } from './types';

export interface SourceSetting {
	enabled: boolean;
	/** A folder on this computer; `~` is the home folder. */
	path: string;
}

export interface SaidTodaySettings {
	/** 0 until the user has seen the list of folders read outside the vault. */
	consentVersion: number;
	claude: SourceSetting;
	codex: SourceSetting;
	chatgpt: SourceSetting & { account: string };
	/** IANA name; empty follows the system. */
	timeZone: string;
	dayStartHour: number;
	runTime: string;
	previewBeforeWrite: boolean;
	catchUpMissedDays: boolean;
	heading: string;
	layout: Layout;
	foldConversations: boolean;
	/** The numbered index of the day's conversations at the top of the section. */
	dayIndex: boolean;
	/** The one-line count at the top, used when the index is off. */
	overviewLine: boolean;
	quotes: QuoteStyle;
	includeContext: boolean;
	pick: 'highlights' | 'all';
	highlightsPerDay: number;
	skipReplies: string[];
	maxPerDay: number;
	maxChars: number;
	skipPrefixes: string[];
	excludeTitles: string[];
	redact: boolean;
	customRedactions: string[];
}

import { MAX_CATCH_UP_DAYS } from './scheduler';
import { PER_CONVERSATION } from './highlights';

export const CONSENT_VERSION = 1;

export const DEFAULT_PATHS: Record<SourceId, string> = {
	claude: '~/.claude/projects',
	codex: '~/.codex',
	chatgpt: '',
};

export const DEFAULT_SETTINGS: SaidTodaySettings = {
	consentVersion: 0,
	claude: { enabled: false, path: DEFAULT_PATHS.claude },
	codex: { enabled: false, path: DEFAULT_PATHS.codex },
	chatgpt: { enabled: false, path: DEFAULT_PATHS.chatgpt, account: '' },
	timeZone: '',
	dayStartHour: 4,
	runTime: '23:30',
	previewBeforeWrite: true,
	catchUpMissedDays: true,
	heading: '',
	layout: 'grouped',
	foldConversations: false,
	dayIndex: true,
	overviewLine: true,
	quotes: 'auto',
	includeContext: true,
	pick: 'highlights',
	highlightsPerDay: 10,
	skipReplies: [],
	maxPerDay: 80,
	maxChars: 400,
	skipPrefixes: [],
	excludeTitles: [],
	redact: true,
	customRedactions: [],
};

/** Why each folder is read; shown on the consent page, in settings and in the README. */
export const SOURCE_REASON: Record<SourceId, string> = {
	claude: 'Claude Code keeps one .jsonl log per session here. Only the lines you typed are kept. Tool output and the replies are skipped, except the last sentence before each of your messages, which is kept as context.',
	codex: 'Codex keeps its session logs here, most of them zstd-compressed. Only threads you opened yourself are read; reviews, sub-agents and "codex exec" runs started by scripts or other agents are skipped.',
	chatgpt: 'A folder where you keep the ZIP files ChatGPT exports (Settings → Data controls → Export data). Only the messages you wrote are kept, plus the last sentence of the reply before each, as context (turn that off under Daily note).',
};

function readPath(root: unknown, key: string): unknown {
	return key.split('.').reduce<unknown>((value, part) => (value && typeof value === 'object' ? (value as Record<string, unknown>)[part] : undefined), root);
}

function writePath(root: object, key: string, value: unknown): void {
	const parts = key.split('.');
	const last = parts.pop();
	const target = parts.reduce<unknown>((obj, part) => (obj && typeof obj === 'object' ? (obj as Record<string, unknown>)[part] : undefined), root);
	if (last && target && typeof target === 'object') (target as Record<string, unknown>)[last] = value;
}

const LIST_KEYS = new Set(['skipPrefixes', 'excludeTitles', 'customRedactions', 'skipReplies']);
const toLines = (value: unknown) => (typeof value === 'string' ? value.split('\n').map(l => l.trim()).filter(Boolean) : []);

/**
 * Settings saved by a version without the index (0.3.0 and before) lack `dayIndex`: those users keep the note
 * they know, so the index starts off for them. A fresh install has no saved data and gets the default, on.
 * Returns true when the stored settings were changed and should be saved once.
 */
export function migrateSettings(settings: SaidTodaySettings, stored: unknown): boolean {
	if (stored === null || stored === undefined) return false;
	const saved = (stored as { settings?: unknown }).settings;
	if (saved && typeof saved === 'object' && 'dayIndex' in saved) return false;
	settings.dayIndex = false;
	return true;
}

/** Fills missing keys, including inside the per-source objects, after a load or an upgrade. */
export function mergeSettings(stored: unknown): SaidTodaySettings {
	const s = (stored && typeof stored === 'object' ? stored : {}) as Partial<SaidTodaySettings>;
	return {
		...DEFAULT_SETTINGS,
		...s,
		claude: { ...DEFAULT_SETTINGS.claude, ...s.claude },
		codex: { ...DEFAULT_SETTINGS.codex, ...s.codex },
		chatgpt: { ...DEFAULT_SETTINGS.chatgpt, ...s.chatgpt },
		skipPrefixes: Array.isArray(s.skipPrefixes) ? s.skipPrefixes : [],
		excludeTitles: Array.isArray(s.excludeTitles) ? s.excludeTitles : [],
		customRedactions: Array.isArray(s.customRedactions) ? s.customRedactions : [],
		skipReplies: Array.isArray(s.skipReplies) ? s.skipReplies : [],
		pick: s.pick === 'all' ? 'all' : 'highlights',
		layout: s.layout === 'timeline' ? 'timeline' : 'grouped',
		quotes: s.quotes === 'none' || s.quotes === 'corner' || s.quotes === 'curly' ? s.quotes : 'auto',
	};
}

export class SaidTodaySettingTab extends PluginSettingTab {
	plugin: SaidTodayPlugin;

	constructor(plugin: SaidTodayPlugin) {
		super(plugin.app, plugin);
		this.plugin = plugin;
		this.containerEl.addClass('said-today-settings');
	}

	getControlValue(key: string): unknown {
		const value = readPath(this.plugin.settings, key);
		return LIST_KEYS.has(key) && Array.isArray(value) ? value.join('\n') : value;
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		const settings = this.plugin.settings;
		if (key.endsWith('.enabled') && value === true && settings.consentVersion < CONSENT_VERSION) {
			new ConsentModal(this.plugin, key.split('.')[0] as SourceId, () => this.update()).open();
			return;
		}
		if (key === 'runTime') {
			if (typeof value !== 'string' || !isValidClock(value.trim())) {
				new Notice('Type a time like 23:30.');
				return;
			}
			value = value.trim();
		}
		if (key === 'timeZone' && typeof value === 'string' && value.trim() && !isValidZone(value.trim())) {
			new Notice(`Unknown time zone "${value.trim()}"; the system zone is used until it is fixed.`);
		}
		if (key === 'redact' && value === false) new Notice('Redaction is off: keys, emails and phone numbers will be written exactly as typed.');
		writePath(settings, key, LIST_KEYS.has(key) ? toLines(value) : value);
		await this.plugin.saveSettings();
		if (key.endsWith('.path') || key.endsWith('.enabled') || key === 'redact' || key === 'customRedactions' || key === 'timeZone' || key === 'dayIndex') this.update();
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		const s = this.plugin.settings;
		const systemZone = resolveZone('');
		const zone = resolveZone(s.timeZone);
		// A folder is looked into only once its source is on: before that, nothing outside the vault is touched.
		const allowed = (id: SourceId) => s.consentVersion >= CONSENT_VERSION && s[id].enabled;
		const claude = allowed('claude') ? probeClaude(expandHome(s.claude.path)) : null;
		const codex = allowed('codex') ? probeCodex(expandHome(s.codex.path)) : null;
		const chatgpt = allowed('chatgpt') ? probeChatgpt(expandHome(s.chatgpt.path)) : { exists: false, exports: 0, accounts: [] as string[] };
		const found = (exists: boolean, n: number, what: string) => (exists ? `${n} ${n === 1 ? what.replace(/s$/, '') : what} found.` : 'Folder not found.');
		const notYet = 'Not read until you turn it on.';
		const accountOptions: Record<string, string> = { '': chatgpt.accounts.length > 1 ? 'Choose an account…' : 'The only account in the folder' };
		for (const a of chatgpt.accounts) accountOptions[a] = a;
		if (s.chatgpt.account && !accountOptions[s.chatgpt.account]) accountOptions[s.chatgpt.account] = `${s.chatgpt.account} (not in the folder now)`;
		const invalid = parseCustomRules(s.customRedactions).invalid;
		const daily = dailyNoteConfig(this.app);
		const dailyDesc = daily.enabled
			? `Folder "${daily.folder || '/'}", file names "${daily.format}"${daily.template ? `, template "${daily.template}"` : ', no template'}. Change these in Settings → Daily notes.`
			: 'The Daily notes core plugin is off; notes are created as YYYY-MM-DD.md in the vault root until it is turned on.';

		return [
			{
				type: 'group',
				heading: 'Sources',
				items: [
					{ name: SOURCE_LABEL.claude, desc: `${shortenHome(expandHome(s.claude.path))} · ${claude ? found(claude.exists, claude.files, 'session logs') : notYet}`, control: { type: 'toggle', key: 'claude.enabled' } },
					{ name: 'Claude Code folder', desc: SOURCE_REASON.claude, control: { type: 'text', key: 'claude.path', placeholder: DEFAULT_PATHS.claude } },
					{ name: SOURCE_LABEL.codex, desc: `${shortenHome(expandHome(s.codex.path))} · ${codex ? found(codex.exists, codex.files, 'session logs') : notYet}${codex?.compressed ? ` ${codex.compressed} compressed, decoded with ${zstdBackend() === 'node' ? 'the built-in zstd' : 'the bundled decoder'}.` : ''}`, control: { type: 'toggle', key: 'codex.enabled' } },
					{ name: 'Codex folder', desc: SOURCE_REASON.codex, control: { type: 'text', key: 'codex.path', placeholder: DEFAULT_PATHS.codex } },
					{ name: SOURCE_LABEL.chatgpt, desc: s.chatgpt.path ? `${shortenHome(expandHome(s.chatgpt.path))} · ${allowed('chatgpt') ? found(chatgpt.exists, chatgpt.exports, 'exports') : notYet}` : 'Choose the folder with your exports below.', control: { type: 'toggle', key: 'chatgpt.enabled' } },
					{ name: 'ChatGPT export folder', desc: SOURCE_REASON.chatgpt, control: { type: 'text', key: 'chatgpt.path', placeholder: '~/Downloads/ChatGPT exports' } },
					{ name: 'ChatGPT account', desc: 'When exports from several accounts share the folder, only this one is read.', control: { type: 'dropdown', key: 'chatgpt.account', options: accountOptions } },
					{ name: 'Folders read outside the vault', desc: 'Read-only, on this computer. Nothing is sent anywhere.', render: (setting: Setting) => { setting.addButton(b => b.setButtonText('Review').onClick(() => new ConsentModal(this.plugin, null, () => this.update()).open())); } },
				],
			},
			{
				type: 'group',
				heading: 'When',
				items: [
					{ name: 'Run at', desc: 'Each day at this time, while Obsidian is open, the day is collected and previewed.', control: { type: 'text', key: 'runTime', placeholder: DEFAULT_SETTINGS.runTime } },
					{ name: 'Catch up missed days', desc: `When Obsidian was closed at that time, the missed days (up to ${MAX_CATCH_UP_DAYS}) are offered on the next start.`, control: { type: 'toggle', key: 'catchUpMissedDays' } },
					{ name: 'Preview before writing', desc: 'Shows the entries with redacted parts highlighted and lets you drop any before they are written.', control: { type: 'toggle', key: 'previewBeforeWrite' } },
					{ name: 'Time zone', desc: `Empty follows the system (${systemZone}). Now using ${zone}.`, control: { type: 'text', key: 'timeZone', placeholder: systemZone } },
					{ name: 'Day starts at', desc: 'Hours before this belong to the previous day, so a message at 01:00 lands in the evening you wrote it.', control: { type: 'slider', key: 'dayStartHour', min: 0, max: 12, step: 1 } },
				],
			},
			{
				type: 'group',
				heading: 'Daily note',
				items: [
					{ name: 'Where notes go', desc: dailyDesc },
					{ name: 'Write under heading', desc: 'Empty adds a "Said today" section at the end. Only the part between the Said Today markers is ever rewritten.', control: { type: 'text', key: 'heading', placeholder: 'Leave empty to append' } },
					{ name: 'Layout', desc: 'By conversation: one foldable callout per conversation, titled with its name, app and time span. Timeline: one flat list in time order, each line naming its app and conversation.', control: { type: 'dropdown', key: 'layout', options: { grouped: 'By conversation', timeline: 'Timeline' } } },
					{ name: 'Start conversations folded', desc: 'Only the titles show until you open one. Applies to the layout by conversation.', control: { type: 'toggle', key: 'foldConversations' } },
					{ name: 'Index of the day', desc: 'A numbered list at the top of every conversation of the day, with its time span and how many messages you sent.', control: { type: 'toggle', key: 'dayIndex' } },
					...(s.dayIndex ? [] : [{ name: 'Overview line', desc: 'Counts apps, conversations and messages at the top of the section.', control: { type: 'toggle' as const, key: 'overviewLine' } }]),
					{ name: 'Quotation marks around your words', desc: 'Auto uses 「 」 for Chinese, Japanese and Korean interfaces and none otherwise.', control: { type: 'dropdown', key: 'quotes', options: { auto: 'Auto', none: 'None', corner: '「 」', curly: '“ ”' } } },
					{ name: 'Include what the assistant had just said', desc: 'The end of the reply before each of your messages, shortened to 120 characters, placed above the words that answered it.', control: { type: 'toggle', key: 'includeContext' } },
					{ name: 'What to keep', desc: 'Highlights keeps the messages that ask, decide, say what you like or dislike, or ask to note something, and drops bare replies, links, pasted text and commands. No AI: fixed word rules, run on this computer.', control: { type: 'dropdown', key: 'pick', options: { highlights: 'Highlights', all: 'Everything' } } },
					{ name: 'Highlights a day', desc: `At most ${PER_CONVERSATION} from one conversation while others have some. 0 for no limit.`, control: { type: 'number', key: 'highlightsPerDay', min: 0, step: 1 } },
					{ name: 'Entries a day when keeping everything', desc: '0 for no limit.', control: { type: 'number', key: 'maxPerDay', min: 0, step: 1 } },
					{ name: 'Characters an entry', desc: 'Longer entries are cut. 0 for no limit.', control: { type: 'number', key: 'maxChars', min: 0, step: 10 } },
				],
			},
			{
				type: 'group',
				heading: 'Filters',
				items: [
					{ name: 'Skip messages starting with', desc: 'One prefix per line. Reminders, scheduled prompts and tool output are always skipped.', control: { type: 'textarea', key: 'skipPrefixes', placeholder: 'You are a', rows: 3 } },
					{ name: 'Replies that only mean "go on"', desc: 'One per line. Left out of highlights, like the built-in "ok", "continue", "好的", "はい".', control: { type: 'textarea', key: 'skipReplies', placeholder: 'ship it', rows: 3 } },
					{ name: 'Skip sessions whose title starts with', desc: 'One prefix per line; case does not matter. For sessions someone else drives on your account.', control: { type: 'textarea', key: 'excludeTitles', placeholder: 'Shared', rows: 3 } },
				],
			},
			{
				type: 'group',
				heading: 'Redaction',
				items: [
					{ name: 'Redact secrets and personal numbers', desc: `${BUILTIN_RULES.map(r => r.label).join(', ')}. Replaced before the preview; the replaced parts are highlighted there.${s.redact ? '' : ' Off: everything is written exactly as typed.'}`, control: { type: 'toggle', key: 'redact' } },
					{ name: 'Custom patterns', desc: `One regular expression per line, or "pattern => replacement".${invalid.length ? ` Not valid, ignored: ${invalid.join(' · ')}` : ''}`, control: { type: 'textarea', key: 'customRedactions', placeholder: 'ACME-\\d{6} => [ticket]', rows: 3 } },
				],
			},
			{
				name: 'Feedback',
				aliases: ['feedback', 'bug', 'issue'],
				render: setting => this.renderFeedback(setting),
			},
		];
	}

	/** The last row: report a problem or suggest a feature on GitHub, opened in the browser. Only the three versions go in the link. */
	private renderFeedback(setting: Setting): void {
		const row = setting.settingEl;
		row.empty();
		row.addClass('said-today-feedback');
		const env = { pluginVersion: this.plugin.manifest.version, obsidianVersion: apiVersion, os: platformName(Platform) };
		const link = (label: string, kind: FeedbackKind) => {
			const button = row.createEl('button', { text: label, cls: 'said-today-feedback-link', attr: { type: 'button' } });
			button.addEventListener('click', () => { window.open(feedbackUrl('Rexxall/obsidian-said-today', kind, env)); });
		};
		link('Report a problem', 'bug');
		link('Suggest a feature', 'feature');
	}
}
