import { App, TFile, moment, normalizePath } from 'obsidian';

export interface DailyNoteConfig {
	enabled: boolean;
	folder: string;
	format: string;
	template: string;
}

interface DailyNotesOptions { folder?: string; format?: string; template?: string }
interface InternalPlugins { getPluginById?: (id: string) => { enabled?: boolean; instance?: { options?: DailyNotesOptions } } | null | undefined }

/** The Daily notes core plugin's folder, date format and template. */
export function dailyNoteConfig(app: App): DailyNoteConfig {
	const internal = (app as unknown as { internalPlugins?: InternalPlugins }).internalPlugins;
	const plugin = internal?.getPluginById?.('daily-notes');
	const o = plugin?.instance?.options ?? {};
	return {
		enabled: !!plugin?.enabled,
		folder: (o.folder ?? '').trim().replace(/^\/+|\/+$/g, ''),
		format: (o.format ?? '').trim() || 'YYYY-MM-DD',
		template: (o.template ?? '').trim(),
	};
}

export function dailyNotePath(cfg: Pick<DailyNoteConfig, 'folder' | 'format'>, day: string): string {
	const name = moment(day, 'YYYY-MM-DD', true).format(cfg.format);
	return normalizePath(`${cfg.folder ? `${cfg.folder}/` : ''}${name}.md`);
}

/** The core plugin's variables: {{date}}, {{time}}, {{title}}, each with an optional :format. */
export function fillTemplate(template: string, day: string, dateFormat: string, now: moment.Moment, title: string): string {
	const date = moment(day, 'YYYY-MM-DD', true);
	return template.replace(/{{\s*(date|time|title)\s*(?::([^}]*))?\s*}}/gi, (_, name: string, format: string | undefined) => {
		switch (name.toLowerCase()) {
			case 'date': return date.format(format || dateFormat);
			case 'time': return now.format(format || 'HH:mm');
			default: return title;
		}
	});
}

async function ensureFolder(app: App, folder: string): Promise<void> {
	if (!folder) return;
	const parts = folder.split('/');
	for (let i = 1; i <= parts.length; i++) {
		const p = parts.slice(0, i).join('/');
		if (!app.vault.getFolderByPath(p)) await app.vault.createFolder(p);
	}
}

/** The day's note; created from the template when it does not exist yet. */
export async function ensureDailyNote(app: App, cfg: DailyNoteConfig, day: string): Promise<TFile> {
	const path = dailyNotePath(cfg, day);
	const existing = app.vault.getFileByPath(path);
	if (existing) return existing;
	const slash = path.lastIndexOf('/');
	await ensureFolder(app, slash === -1 ? '' : path.slice(0, slash));
	let content = '';
	if (cfg.template) {
		const templatePath = normalizePath(cfg.template.endsWith('.md') ? cfg.template : `${cfg.template}.md`);
		const templateFile = app.vault.getFileByPath(templatePath);
		if (templateFile) content = fillTemplate(await app.vault.read(templateFile), day, cfg.format, moment(), path.slice(slash + 1, -3));
	}
	return app.vault.create(path, content);
}
