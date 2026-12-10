import { getLanguage } from 'obsidian';

export function t(en: string, zh: string, ja: string): string {
	const language = getLanguage();
	if (language.startsWith('zh')) return zh;
	if (language.startsWith('ja')) return ja;
	return en;
}
