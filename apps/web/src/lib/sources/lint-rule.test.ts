// Belegt die ESLint-Regel aus T-113: kavita-api darf nur unter lib/sources/ importiert werden.
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));

async function lint(file: string, code: string) {
	const eslint = new ESLint({ cwd: ROOT });
	const [result] = await eslint.lintText(code, { filePath: `${ROOT}${file}` });
	return (result?.messages ?? []).filter((m) => m.ruleId === 'no-restricted-imports');
}

describe('Lint-Regel: kavita-api nur in lib/sources/', () => {
	const code =
		"import { createKavitaApi } from '@pagefliqqer/kavita-api';\nvoid createKavitaApi;\n";

	it('meldet den Import in der Bibliothek', async () => {
		const messages = await lint('apps/web/src/routes/library/foo.ts', code);
		expect(messages).toHaveLength(1);
		expect(messages[0]?.message).toContain('lib/sources');
	});

	it('meldet den Import in Komponenten und in anderen Teilen von lib/', async () => {
		expect(
			await lint('apps/web/src/routes/+page.svelte', `<script lang="ts">\n${code}</script>\n`)
		).toHaveLength(1);
		expect(await lint('apps/web/src/lib/library/cache.ts', code)).toHaveLength(1);
	});

	it('meldet auch tiefe relative Importe in das Paket', async () => {
		const deep = "import x from '../../../../packages/kavita-api/src/api.ts';\nvoid x;\n";
		expect(await lint('apps/web/src/lib/library/cache.ts', deep)).toHaveLength(1);
	});

	it('erlaubt den Import unter lib/sources/', async () => {
		expect(await lint('apps/web/src/lib/sources/kavita.ts', code)).toHaveLength(0);
		expect(await lint('apps/web/src/lib/sources/kavita.test.ts', code)).toHaveLength(0);
	});
});
