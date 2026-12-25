// Tests run in Node, where the Obsidian app is not available. Only what the tested modules use.
// moment is installed with the obsidian package (its own dependency), the same library Obsidian ships.
import moment from 'moment';
export { moment };
export function normalizePath(p: string): string {
	return p.replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/^\/+|\/+$/g, '');
}
export class TFile {}
export class Component { load(): void { /* nothing */ } unload(): void { /* nothing */ } }
export const MarkdownRenderer = { render(): Promise<void> { return Promise.resolve(); } };
export type App = unknown;
export type SettingDefinitionItem = unknown;
export function getLanguage(): string { return 'en'; }
export const apiVersion = '1.13.0';
export const Platform = { isDesktopApp: true, isMacOS: true };
export function setIcon(): void { /* no icons in Node */ }
export class Notice { constructor(public message = '') {} hide(): void { /* nothing shown */ } }
export class Setting {
	constructor(public containerEl: unknown) {}
	setClass(): this { return this; }
	addButton(): this { return this; }
	addToggle(): this { return this; }
	desc: unknown = '';
	setDesc(desc: unknown): this { this.desc = desc; return this; }
}
export class Modal {
	app: unknown;
	modalEl = { addClass(): void { /* no DOM */ } };
	contentEl = { empty(): void { /* no DOM */ }, addClass(): void { /* no DOM */ } };
	constructor(app: unknown) { this.app = app; }
	open(): void { /* no DOM */ }
	close(): void { /* no DOM */ }
	setTitle(): void { /* no DOM */ }
}
export class PluginSettingTab {
	containerEl = { addClass(): void { /* no DOM */ } };
	/** How many times the tab was asked to redraw. */
	updates = 0;
	constructor(public app: unknown, public plugin: unknown) {}
	update(): void { this.updates++; }
}
/** The shape `Plugin` offers to `onload`; what each call received is kept for the tests to inspect. */
export class Plugin {
	manifest: unknown;
	commands: Array<{ id: string; name: string }> = [];
	intervals: number[] = [];
	settingTabs: unknown[] = [];
	stored: unknown = null;
	constructor(public app: unknown, manifest: unknown = {}) { this.manifest = manifest; }
	addSettingTab(tab: unknown): void { this.settingTabs.push(tab); }
	addCommand(command: { id: string; name: string }): void { this.commands.push(command); }
	ribbonIcons: Array<{ icon: string; title: string; callback: () => void }> = [];
	addRibbonIcon(icon: string, title: string, callback: () => void): HTMLElement { this.ribbonIcons.push({ icon, title, callback }); return {} as HTMLElement; }
	statusBarItems: Array<{ text: string; removed: boolean; click: () => void }> = [];
	addStatusBarItem(): HTMLElement {
		const item = { text: '', removed: false, click: () => undefined as void };
		this.statusBarItems.push(item);
		return Object.assign(item, {
			addClass(): void { /* no DOM */ },
			setAttribute(): void { /* no DOM */ },
			setText(text: string): void { item.text = text; },
			addEventListener(_type: string, run: () => void): void { item.click = run; },
			remove(): void { item.removed = true; },
		}) as unknown as HTMLElement;
	}
	cleanups: Array<() => void> = [];
	register(cb: () => void): void { this.cleanups.push(cb); }
	registerInterval(id: number): number { window.clearInterval(id); this.intervals.push(id); return id; }
	loadData(): Promise<unknown> { return Promise.resolve(this.stored); }
	saveData(data: unknown): Promise<void> { this.stored = data; return Promise.resolve(); }
}
