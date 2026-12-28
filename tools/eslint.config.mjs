import { resolve } from 'node:path';
import tseslint from 'typescript-eslint';
import obsidianmd from 'eslint-plugin-obsidianmd';
import globals from 'globals';
import { globalIgnores } from 'eslint/config';

const root = resolve(import.meta.dirname, '..');

// The community directory's review rules, with type information. Warnings fail the lint too (--max-warnings 0 below).
export function config(tsconfig) {
	return tseslint.config(
		{
			languageOptions: {
				globals: { ...globals.browser },
				parserOptions: tsconfig
					? { project: tsconfig, tsconfigRootDir: root }
					: { projectService: { allowDefaultProject: ['manifest.json'] }, tsconfigRootDir: root },
			},
			linterOptions: { reportUnusedDisableDirectives: 'error' },
		},
		...obsidianmd.configs.recommended,
		{
			files: ['src/**/*.ts'],
			rules: {
				'@typescript-eslint/no-redundant-type-constituents': 'error',
				'@typescript-eslint/no-unnecessary-type-assertion': 'error',
			},
		},
		// Same exclusions as the directory scanner.
		globalIgnores(['node_modules', 'main.js', 'release', 'docs', 'tests', '**/*.mjs', 'versions.json', 'tsconfig*.json']),
	);
}

export default config();
