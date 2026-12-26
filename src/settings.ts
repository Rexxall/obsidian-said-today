import { Notice, Platform, PluginSettingTab, Setting, SettingDefinitionItem, apiVersion } from 'obsidian';
import { t } from './i18n';
import { ConsentModal } from './consentModal';
import { dailyNoteConfig } from './dailyNote';
import { isValidClock, isValidZone, resolveZone } from './days';
import type SaidTodayPlugin from './main';
import { BUILTIN_RULES, parseCustomRules } from './redact';
import { Layout, QuoteStyle } from './render';
import { leftOutText } from './previewModal';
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
	get claude() {
		return t(
			'Claude Code keeps one .jsonl log per session here. Only the lines you typed are kept. Tool output and the replies are skipped, except the last sentence before each of your messages, which is kept as context.',
			'Claude Code 在这里为每段会话保存一个 .jsonl 日志。只保留你打的字，以及每条消息前 AI 回复的最后一句，方便回看。工具输出和其余回复都会跳过。',
			'Claude Code はセッションごとに .jsonl ログをここに保存します。自分が入力した内容と、その直前の返信の最後の一文だけを残します。ツールの出力と返信の残りは読み飛ばします。',
		);
	},
	get codex() {
		return t(
			'Codex keeps its session logs here, most of them zstd-compressed. Only threads you opened yourself are read; reviews, sub-agents and "codex exec" runs started by scripts or other agents are skipped.',
			'Codex 的会话日志在这里，大多用 zstd 压缩。只读取你自己开的会话，跳过审查、子代理以及脚本或其他代理发起的 codex exec 任务。',
			'Codex のセッションログはここに保存され、大半は zstd で圧縮されています。自分で始めたスレッドだけを読み込み、レビュー、サブエージェント、スクリプトや他のエージェントによる codex exec の実行は除外します。',
		);
	},
	get chatgpt() {
		return t(
			'A folder where you keep the ZIP files ChatGPT exports (Settings → Data controls → Export data). Only the messages you wrote are kept, plus the last sentence of the reply before each, as context (turn that off under Daily note).',
			'存放 ChatGPT 导出 ZIP 的文件夹（设置 → 数据控制 → 导出数据）。只保留你发的消息，以及每条消息前 AI 回复的最后一句。可以在“日记”中关闭后者。',
			'ChatGPT からエクスポートした ZIP を置くフォルダです（設定 → データコントロール → データをエクスポート）。自分のメッセージと、その直前の返信の最後の一文を残します。返信を含める設定は「デイリーノート」でオフにできます。',
		);
	},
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
			new ConsentModal(this.plugin, key.split('.')[0] as SourceId, () => undefined).open();
			// The switch has moved already; it shows off again until the folder page is saved, which redraws the tab.
			this.update();
			return;
		}
		if (key === 'runTime') {
			if (typeof value !== 'string' || !isValidClock(value.trim())) {
				new Notice(t('Type a time like 23:30.', '请输入时间，例如 23:30。', '23:30 の形式で時刻を入力してください。'));
				return;
			}
			value = value.trim();
		}
		if (key === 'timeZone' && typeof value === 'string' && value.trim() && !isValidZone(value.trim())) {
			const zone = value.trim();
			new Notice(t(
				`Unknown time zone "${zone}"; the system zone is used until it is fixed.`,
				`无法识别时区“${zone}”，暂时使用系统时区。`,
				`タイムゾーン「${zone}」を認識できません。修正するまではシステムのタイムゾーンを使います。`,
			));
		}
		if (key === 'redact' && value === false) new Notice(t(
			'Redaction is off: keys, emails and phone numbers will be written exactly as typed.',
			'打码已关闭。密钥、邮箱和电话号码会原样写入。',
			'マスキングはオフです。キー、メールアドレス、電話番号はそのまま書き込まれます。',
		));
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
		const chatgpt = allowed('chatgpt') ? probeChatgpt(expandHome(s.chatgpt.path)) : { exists: false, exports: 0, accounts: [] as string[], leftOut: 0 };
		const found = (exists: boolean, n: number, what: 'session logs' | 'exports') => {
			if (!exists) return t('Folder not found.', '找不到文件夹。', 'フォルダが見つかりません。');
			return what === 'exports'
				? t(`${n} ${n === 1 ? 'export' : 'exports'} found.`, `找到 ${n} 份导出。`, `エクスポートが ${n} 件見つかりました。`)
				: t(`${n} ${n === 1 ? 'session log' : 'session logs'} found.`, `找到 ${n} 个会话日志。`, `セッションログが ${n} 件見つかりました。`);
		};
		let compression = '';
		if (codex?.compressed) {
			const decoder = zstdBackend() === 'node'
				? t('the built-in zstd', '内置 zstd', '内蔵の zstd')
				: t('the bundled decoder', '插件自带的解码器', '同梱のデコーダー');
			compression = t(
				` ${codex.compressed} compressed, decoded with ${decoder}.`,
				`其中 ${codex.compressed} 个已压缩，使用${decoder}解压。`,
				`うち ${codex.compressed} 件は圧縮されており、${decoder}で展開します。`,
			);
		}
		const notYet = t('Not read until you turn it on.', '开启后才会读取。', '有効にすると読み込みます。');
		const accountOptions: Record<string, string> = { '': chatgpt.accounts.length > 1 ? t('Choose an account…', '选择账号…', 'アカウントを選択…') : t('The only account in the folder', '文件夹中唯一的账号', 'フォルダ内の唯一のアカウント') };
		for (const a of chatgpt.accounts) accountOptions[a] = a;
		if (s.chatgpt.account && !allowed('chatgpt')) accountOptions[s.chatgpt.account] = s.chatgpt.account;
		// Only said when the folder was actually looked into; a source that is off is not read at all.
		if (s.chatgpt.account && !accountOptions[s.chatgpt.account] && allowed('chatgpt')) accountOptions[s.chatgpt.account] = t(`${s.chatgpt.account} (not in the folder now)`, `${s.chatgpt.account}（当前文件夹里没有这个账号）`, `${s.chatgpt.account}（現在フォルダ内にありません）`);
		const invalid = parseCustomRules(s.customRedactions).invalid;
		// Read again each time the row is drawn: the Daily notes settings can change while this tab is cached.
		const dailyDesc = () => {
			const daily = dailyNoteConfig(this.app);
			return daily.enabled
				? t(
					`Folder "${daily.folder || '/'}", file names "${daily.format}"${daily.template ? `, template "${daily.template}"` : ', no template'}. Change these in Settings → Daily notes.`,
					`文件夹“${daily.folder || '/'}”，文件名格式“${daily.format}”，${daily.template ? `模板“${daily.template}”` : '无模板'}。可在“设置 → 日记”中修改。`,
					`フォルダ「${daily.folder || '/'}」、ファイル名の形式「${daily.format}」、${daily.template ? `テンプレート「${daily.template}」` : 'テンプレートなし'}。「設定 → デイリーノート」で変更できます。`,
				)
				: t(
					'The Daily notes core plugin is off; notes are created as YYYY-MM-DD.md in the vault root until it is turned on.',
					'核心插件“日记”已关闭。开启前，日记会以 YYYY-MM-DD.md 命名，放在库的根目录。',
					'コアプラグイン「デイリーノート」はオフです。有効にするまでは、保管庫の直下に YYYY-MM-DD.md の形式でノートを作成します。',
				);
		};

		return [
			{
				type: 'group',
				heading: t('Sources', '来源', '読み込み元'),
				items: [
					{
						name: SOURCE_LABEL.claude,
						desc: `${shortenHome(expandHome(s.claude.path))} · ${claude ? found(claude.exists, claude.files, 'session logs') : notYet}`,
						control: { type: 'toggle', key: 'claude.enabled' },
					},
					{
						name: t('Claude Code folder', 'Claude Code 文件夹', 'Claude Code のフォルダ'),
						desc: SOURCE_REASON.claude,
						control: { type: 'text', key: 'claude.path', placeholder: DEFAULT_PATHS.claude },
					},
					{
						name: SOURCE_LABEL.codex,
						desc: `${shortenHome(expandHome(s.codex.path))} · ${codex ? found(codex.exists, codex.files, 'session logs') : notYet}${compression}`,
						control: { type: 'toggle', key: 'codex.enabled' },
					},
					{
						name: t('Codex folder', 'Codex 文件夹', 'Codex のフォルダ'),
						desc: SOURCE_REASON.codex,
						control: { type: 'text', key: 'codex.path', placeholder: DEFAULT_PATHS.codex },
					},
					{
						name: SOURCE_LABEL.chatgpt,
						desc: s.chatgpt.path ? `${shortenHome(expandHome(s.chatgpt.path))} · ${allowed('chatgpt') ? found(chatgpt.exists, chatgpt.exports, 'exports') : notYet}${chatgpt.leftOut && !s.chatgpt.account ? ` ${leftOutText(chatgpt.leftOut)}` : ''}` : t('Choose the folder with your exports below.', '请在下方指定存放导出文件的文件夹。', '下の欄でエクスポートを保存したフォルダを指定してください。'),
						control: { type: 'toggle', key: 'chatgpt.enabled' },
					},
					{
						name: t('ChatGPT export folder', 'ChatGPT 导出文件夹', 'ChatGPT のエクスポートフォルダ'),
						desc: SOURCE_REASON.chatgpt,
						control: { type: 'text', key: 'chatgpt.path', placeholder: '~/Downloads' },
					},
					{
						name: t('ChatGPT account', 'ChatGPT 账号', 'ChatGPT のアカウント'),
						desc: t(
							'When exports from several accounts share the folder, only this one is read.',
							'如果文件夹里有多个账号的导出，只读取选中的账号。',
							'複数のアカウントのエクスポートが同じフォルダにある場合は、選択したアカウントだけを読み込みます。',
						),
						control: { type: 'dropdown', key: 'chatgpt.account', options: accountOptions },
					},
					{
						name: t('Folders read outside the vault', '读取库外的文件夹', '保管庫の外で読み取るフォルダ'),
						desc: t('Read-only, on this computer. Nothing is sent anywhere.', '只读本机文件，数据不会外发。', 'この端末での読み取り専用です。データを外部に送信することはありません。'),
						render: (setting: Setting) => { setting.addButton(b => b.setButtonText(t('Review', '查看', '確認')).onClick(() => new ConsentModal(this.plugin, null, () => undefined).open())); },
					},
				],
			},
			{
				type: 'group',
				heading: t('When', '运行时间', 'スケジュール'),
				items: [
					{
						name: t('Run at', '每天运行时间', '毎日の実行時刻'),
						desc: t(
							'Each day at this time, while Obsidian is open, the day is collected; with the preview on, it waits in the status bar until you click it. What you say later is added when the day ends.',
							'每天到这个时间，若 Obsidian 开着，就收集当天的记录；开了预览时，在状态栏提示，点击后打开。之后说的话在这一天结束时补上。',
							'毎日この時刻に Obsidian が開いていれば、その日の記録を集めます。プレビューがオンの場合はステータスバーに表示され、クリックすると開きます。その後の発言は一日の終わりに追加されます。',
						),
						control: { type: 'text', key: 'runTime', placeholder: DEFAULT_SETTINGS.runTime },
					},
					{
						name: t('Catch up missed days', '补上漏掉的日子', '実行できなかった日を補う'),
						desc: t(
							`When Obsidian was closed at that time, the missed days (up to ${MAX_CATCH_UP_DAYS}) are offered on the next start.`,
							`如果到点时 Obsidian 没开，下次启动时会补上漏掉的日子，最多 ${MAX_CATCH_UP_DAYS} 天。`,
							`実行時刻に Obsidian が閉じていた場合は、次の起動時に最大 ${MAX_CATCH_UP_DAYS} 日分をまとめて処理できます。`,
						),
						control: { type: 'toggle', key: 'catchUpMissedDays' },
					},
					{
						name: t('Preview before writing', '写入前预览', '書き込み前にプレビュー'),
						desc: t(
							'Shows the entries with redacted parts highlighted and lets you drop any before they are written.',
							'预览中会标出打码的部分，也可以去掉不想写入的条目。',
							'マスキングした箇所が強調表示されます。書き込み前に不要な項目を除けます。',
						),
						control: { type: 'toggle', key: 'previewBeforeWrite' },
					},
					{
						name: t('Time zone', '时区', 'タイムゾーン'),
						desc: t(
							`Empty follows the system (${systemZone}). Now using ${zone}.`,
							`留空则跟随系统（${systemZone}）。当前使用 ${zone}。`,
							`空欄にするとシステム設定（${systemZone}）に従います。現在は ${zone} です。`,
						),
						control: { type: 'text', key: 'timeZone', placeholder: systemZone },
					},
					{
						name: t('Day starts at', '一天从几点开始', '1日の開始時刻'),
						desc: t(
							'Hours before this belong to the previous day, so a message at 01:00 lands in the evening you wrote it.',
							'这个时间之前的消息算在前一天。例如设为 04:00，凌晨 01:00 的消息就会写进前一天的日记。',
							'この時刻より前のメッセージは前日分になります。たとえば 04:00 に設定すると、午前 01:00 のメッセージは前日のノートに入ります。',
						),
						control: { type: 'slider', key: 'dayStartHour', min: 0, max: 12, step: 1 },
					},
				],
			},
			{
				type: 'group',
				heading: t('Daily note', '日记', 'デイリーノート'),
				items: [
					{
						name: t('Where notes go', '日记保存位置', 'ノートの保存先'),
						desc: dailyDesc(),
						render: (setting: Setting) => { setting.setDesc(dailyDesc()); },
					},
					{
						name: t('Write under heading', '写入哪个标题下', '書き込み先の見出し'),
						desc: t(
							'Empty adds a "Said today" section at the end. Only the part between the Said Today markers is ever rewritten.',
							'留空会在文末添加 Said today 一节。再次写入时，只替换 Said Today 标记之间的内容。',
							'空欄にすると、末尾に「Said today」セクションを追加します。書き換えるのは Said Today のマーカーで囲まれた部分だけです。',
						),
						control: { type: 'text', key: 'heading', placeholder: t('Leave empty to append', '留空则追加到文末', '空欄なら末尾に追加') },
					},
					{
						name: t('Layout', '版式', 'レイアウト'),
						desc: t(
							'By conversation: one foldable callout per conversation, titled with its name, app and time span. Timeline: one flat list in time order, each line naming its app and conversation.',
							'按对话：每段对话一个折叠块，标题显示对话名、应用和时间段。按时间：把所有消息按时间列出，每行显示应用和对话名。',
							'会話別では、会話名・アプリ名・時間帯を見出しにした折りたたみ枠に会話をまとめます。時系列では、各行にアプリ名と会話名を添えて、すべてのメッセージを時間順に並べます。',
						),
						control: { type: 'dropdown', key: 'layout', options: { grouped: t('By conversation', '按对话', '会話別'), timeline: t('Timeline', '按时间', '時系列') } },
					},
					{
						name: t('Start conversations folded', '默认折叠对话', '会話を折りたたんで表示'),
						desc: t(
							'Only the titles show until you open one. Applies to the layout by conversation.',
							'按对话显示时，展开前只看得到标题。',
							'会話別の表示で、展開するまで見出しだけを表示します。',
						),
						control: { type: 'toggle', key: 'foldConversations' },
					},
					{
						name: t('Index of the day', '当天索引', 'その日の会話一覧'),
						desc: t(
							'A numbered list at the top of every conversation of the day, with its time span and how many messages you sent.',
							'在开头按编号列出当天的每段对话，显示时间段和你发的消息数。',
							'冒頭にその日の会話を番号付きで並べ、時間帯と送信したメッセージ数を表示します。',
						),
						control: { type: 'toggle', key: 'dayIndex' },
					},
					...(s.dayIndex ? [] : [{
						name: t('Overview line', '概览行', '集計行'),
						desc: t('Counts apps, conversations and messages at the top of the section.', '在这一节开头列出应用数、对话数和消息数。', 'セクションの冒頭にアプリ数、会話数、メッセージ数を表示します。'),
						control: { type: 'toggle' as const, key: 'overviewLine' },
					}]),
					{
						name: t('Quotation marks around your words', '原话两侧的引号', '自分の発言を囲む引用符'),
						desc: t(
							'Auto uses 「 」 for Chinese, Japanese and Korean interfaces and none otherwise.',
							'选“自动”时，中日韩文界面用「 」，其他语言不加引号。',
							'「自動」では、中国語・日本語・韓国語の画面で「 」を使い、それ以外の言語では引用符を付けません。',
						),
						control: { type: 'dropdown', key: 'quotes', options: { auto: t('Auto', '自动', '自動'), none: t('None', '无', 'なし'), corner: '「 」', curly: '“ ”' } },
					},
					{
						name: t('Include what the assistant had just said', '带上 AI 刚说的那句', '直前の AI の返信を含める'),
						desc: t(
							'The end of the reply before each of your messages, shortened to 120 characters, placed above the words that answered it.',
							'在你的消息上方显示 AI 上一条回复的末尾，最多 120 字。',
							'自分の発言の上に、直前の AI の返信の末尾を最大120文字まで表示します。',
						),
						control: { type: 'toggle', key: 'includeContext' },
					},
					{
						name: t('What to keep', '保留哪些消息', '残すメッセージ'),
						desc: t(
							'Highlights keeps the messages that ask, decide, say what you like or dislike, or ask to note something, and drops bare replies, links, pasted text and commands. No AI: fixed word rules, run on this computer.',
							'“只挑重点”保留提问、决定、喜好和要求记下的事，跳过简单回复、链接、粘贴的文字和命令。筛选用本机的固定词语规则，无需 AI。',
							'「ハイライト」では、質問、決定、好み、記録してほしいことを残し、短い相づちやリンク、貼り付けた文章、コマンドは除きます。AI は使わず、この端末で決まった語句をもとに選びます。',
						),
						control: { type: 'dropdown', key: 'pick', options: { highlights: t('Highlights', '只挑重点', 'ハイライト'), all: t('Everything', '全部', 'すべて') } },
					},
					{
						name: t('Highlights a day', '每天最多保留几条重点', '1日あたりのハイライト上限'),
						desc: t(
							`At most ${PER_CONVERSATION} from one conversation while others have some. 0 for no limit.`,
							`其他对话也有重点可选时，每段对话最多取 ${PER_CONVERSATION} 条。每日上限填 0 表示不限。`,
							`他の会話にも候補がある場合、1つの会話からは最大 ${PER_CONVERSATION} 件まで選びます。1日の上限は 0 で無制限になります。`,
						),
						control: { type: 'number', key: 'highlightsPerDay', min: 0, step: 1 },
					},
					{
						name: t('Entries a day when keeping everything', '选“全部”时每天最多几条', 'すべて残す場合の1日あたりの上限'),
						desc: t('0 for no limit.', '填 0 表示不限。', '0 にすると無制限です。'),
						control: { type: 'number', key: 'maxPerDay', min: 0, step: 1 },
					},
					{
						name: t('Characters an entry', '每条最多多少字', '1件あたりの文字数'),
						desc: t('Longer entries are cut. 0 for no limit.', '超出的文字会截短。填 0 表示不限。', '上限を超えた部分は省略します。0 にすると無制限です。'),
						control: { type: 'number', key: 'maxChars', min: 0, step: 10 },
					},
				],
			},
			{
				type: 'group',
				heading: t('Filters', '过滤', 'フィルター'),
				items: [
					{
						name: t('Skip messages starting with', '跳过以这些文字开头的消息', '指定した語句で始まるメッセージを除く'),
						desc: t(
							'One prefix per line. Reminders, scheduled prompts and tool output are always skipped.',
							'每行写一个开头。提醒、定时任务提示词和工具输出始终会跳过。',
							'先頭の語句を1行に1つ入力してください。リマインダー、定期実行のプロンプト、ツールの出力は常に除外します。',
						),
						control: { type: 'textarea', key: 'skipPrefixes', placeholder: t('You are a', '你是一名', 'あなたは'), rows: 3 },
					},
					{
						name: t('Replies that only mean "go on"', '只表示“继续”的回复', '「続けて」という意味だけの返信'),
						desc: t(
							'One per line. Left out of highlights, like the built-in "ok", "continue", "好的", "はい".',
							'每行写一条。这些回复不算重点，和内置的“ok”“continue”“好的”“はい”一样。',
							'1行に1つ入力してください。「ok」「continue」「好的」「はい」と同様にハイライトから除外します。',
						),
						control: { type: 'textarea', key: 'skipReplies', placeholder: t('ship it', '就这么办', 'それで進めて'), rows: 3 },
					},
					{
						name: t('Skip sessions whose title starts with', '跳过标题以这些文字开头的会话', 'タイトルが指定した語句で始まるセッションを除く'),
						desc: t(
							'One prefix per line; case does not matter. For sessions someone else drives on your account.',
							'每行写一个开头，不区分大小写。可用来跳过别人借你账号开的会话。',
							'タイトルの先頭の語句を1行に1つ入力してください。大文字と小文字は区別しません。自分のアカウントを他の人が使ったセッションを除くときに使えます。',
						),
						control: { type: 'textarea', key: 'excludeTitles', placeholder: t('Shared', '共享', '共有'), rows: 3 },
					},
				],
			},
			{
				type: 'group',
				heading: t('Redaction', '打码', 'マスキング'),
				items: [
					{
						name: t('Redact secrets and personal numbers', '给密钥和个人信息打码', '機密情報や個人情報をマスキング'),
						desc: t(
							`${BUILTIN_RULES.map(r => r.label).join(', ')}. Replaced before the preview; the replaced parts are highlighted there.${s.redact ? '' : ' Off: everything is written exactly as typed.'}`,
							`预览前会给私钥、JWT、Anthropic、OpenAI、Google 和 AWS 密钥、GitHub 和 Slack 令牌、数据库连接串、链接里的密钥、密码、邮箱、中国身份证号和手机号、银行卡号、带国家码的号码和日本电话号码打码。替换处会在预览中标出。${s.redact ? '' : '打码已关闭，所有内容都会原样写入。'}`,
							`秘密鍵、JWT、Anthropic・OpenAI・Google・AWS のキー、GitHub・Slack のトークン、データベース接続文字列、リンク内の機密情報、パスワード、メールアドレス、中国の身分証番号・携帯電話番号、カード番号、国番号付きの電話番号、日本の電話番号が対象です。プレビュー前に置き換え、該当箇所を強調表示します。${s.redact ? '' : '現在はオフのため、すべて入力どおりに書き込まれます。'}`,
						),
						control: { type: 'toggle', key: 'redact' },
					},
					{
						name: t('Custom patterns', '自定义规则', 'カスタムルール'),
						desc: t(
							`One regular expression per line, or "pattern => replacement".${invalid.length ? ` Not valid, ignored: ${invalid.join(' · ')}` : ''}`,
							`每行写一个正则表达式，也可写成“正则 => 替换文本”。${invalid.length ? `已忽略无效规则：${invalid.join(' · ')}` : ''}`,
							`正規表現を1行に1つ入力してください。「正規表現 => 置換後の文字列」の形式も使えます。${invalid.length ? `無効なため除外したルール：${invalid.join(' · ')}` : ''}`,
						),
						control: { type: 'textarea', key: 'customRedactions', placeholder: t('ACME-\\d{6} => [ticket]', 'ACME-\\d{6} => [工单号]', 'ACME-\\d{6} => [チケット番号]'), rows: 3 },
					},
				],
			},
			{
				name: t('Feedback', '反馈', 'フィードバック'),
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
		link(t('Report a problem', '报告问题', '問題を報告'), 'bug');
		link(t('Suggest a feature', '建议新功能', '機能を提案'), 'feature');
	}
}
