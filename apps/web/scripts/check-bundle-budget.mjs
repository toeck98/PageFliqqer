// Prüft den Build (apps/web/build) gegen bundle-budget.json (T-805). Aufruf nach "pnpm build":
//
//   node apps/web/scripts/check-bundle-budget.mjs [Build-Ordner] [--report]
//
// Ohne --report endet das Skript mit Code 1, wenn ein Grenzwert überschritten ist. Mit --report werden nur die
// Werte ausgegeben (zum Neufestlegen des Budgets nach einer begründeten Änderung).

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { evaluate, formatBytes } from './bundle-budget.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const reportOnly = args.includes('--report');
const buildDir = resolve(args.find((a) => !a.startsWith('--')) ?? join(here, '..', 'build'));

/** @param {string} dir @returns {string[]} */
function walk(dir) {
	return readdirSync(dir).flatMap((name) => {
		const full = join(dir, name);
		return statSync(full).isDirectory() ? walk(full) : [full];
	});
}

let paths;
try {
	paths = walk(buildDir);
} catch {
	console.error(`Build-Ordner nicht lesbar: ${buildDir} (zuerst "pnpm build" ausführen)`);
	process.exit(2);
}

const files = paths.map((full) => {
	const data = readFileSync(full);
	return {
		path: relative(buildDir, full).split(sep).join('/'),
		size: data.length,
		// gzip nur für Text, Bilder und Schriften sind bereits komprimiert; sie zählen mit ihrer Rohgröße.
		gzip: /\.(js|css|html|json|webmanifest|svg)$/.test(full)
			? gzipSync(data, { level: 9 }).length
			: data.length
	};
});

const budget = JSON.parse(readFileSync(join(here, 'bundle-budget.json'), 'utf8'));
const { ok, results, summary } = evaluate(files, budget);

for (const r of results) {
	console.log(
		`${r.ok ? 'ok    ' : 'ZU GROSS'} ${r.label}: ${formatBytes(r.actual)} (Grenze ${formatBytes(r.limit)}, ${r.actual} B)`
	);
}
console.log(`größter Chunk: ${summary.largestJsPath}`);

if (!ok && !reportOnly) {
	console.error(
		'Bundle-Budget überschritten. Ursache prüfen (neue Abhängigkeit? fehlendes Code-Splitting?). Nur mit Begründung ' +
			'im Commit die Grenzen in apps/web/scripts/bundle-budget.json erhöhen.'
	);
	process.exit(1);
}
