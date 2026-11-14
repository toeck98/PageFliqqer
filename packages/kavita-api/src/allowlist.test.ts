import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { readPlanContract } from '../scripts/plan-contract.ts';

// T-804: Die Allowlist des Reverse Proxys (deploy/*/Caddyfile, plan.yaml architecture.proxy.api_allowlist) darf
// nur Gruppen freigeben, aus denen die App tatsächlich Endpunkte aufruft, und die App darf nur Endpunkte aus
// architecture.api_contract aufrufen (NFR-12). "Genutzt" heißt: als Pfadliteral '/api/…' im Quelltext des Clients
// (packages/kavita-api/src, dort stehen alle Aufrufe) oder der Web-App (apps/web/src) vorhanden. Tests, erzeugter
// Code und Paraglide-Ausgabe zählen nicht. Der Übersetzungsdienst spricht Kavita direkt an, nicht über den Proxy.

const root = fileURLToPath(new URL('../../../', import.meta.url));
const sourceRoots = [join(root, 'apps/web/src'), join(root, 'packages/kavita-api/src')];

function sourceFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			return ['paraglide', 'generated', 'node_modules'].includes(entry.name)
				? []
				: sourceFiles(full);
		}
		return /\.(ts|svelte)$/.test(entry.name) && !/\.(test|spec)\.ts$/.test(entry.name)
			? [full]
			: [];
	});
}

/** Pfadliterale '/api/…' aus dem App-Quelltext; Platzhalter {name} werden zu {}. */
function usedPaths(): string[] {
	const found = new Set<string>();
	for (const file of sourceRoots.flatMap(sourceFiles)) {
		const text = readFileSync(file, 'utf8');
		for (const match of text.matchAll(/['"`](\/api\/[A-Za-z][A-Za-z0-9/_{}.-]*)/g)) {
			found.add((match[1] ?? '').replace(/\{[^}]*\}/g, '{}'));
		}
	}
	return [...found].sort();
}

function caddyAllowlist(file: string): { source: string; alternatives: string[] } {
	const text = readFileSync(join(root, file), 'utf8');
	const source = /path_regexp kavita (\S+)/.exec(text)?.[1];
	if (!source) throw new Error(`Allowlist fehlt in ${file}`);
	const inner = /^\^\/api\/\((.*)\)$/.exec(source)?.[1];
	if (!inner) throw new Error(`Allowlist in ${file} hat nicht die erwartete Form ^/api/(…)`);
	// An "|" auf oberster Ebene trennen (Klammern wie in Health(/|$) bleiben zusammen).
	const alternatives: string[] = [];
	let depth = 0;
	let current = '';
	for (const ch of inner) {
		if (ch === '(') depth++;
		if (ch === ')') depth--;
		if (ch === '|' && depth === 0) {
			alternatives.push(current);
			current = '';
		} else {
			current += ch;
		}
	}
	alternatives.push(current);
	return { source, alternatives };
}

/** Name der Gruppe: Text bis zur ersten Klammer oder zum Zeilenende-Anker, ohne Schrägstrich am Ende. */
const groupName = (alternative: string) => alternative.replace(/[($].*$/, '').replace(/\/$/, '');

const files = [
	'deploy/docker/Caddyfile',
	'deploy/native-linux/Caddyfile',
	'deploy/native-windows/Caddyfile'
];
const used = usedPaths();

describe('Allowlist gegen die tatsächlich genutzten Endpunkte (T-804)', () => {
	it('findet die genutzten Endpunkte im Quelltext', () => {
		expect(used.length).toBeGreaterThan(40);
		expect(used).toContain('/api/Reader/image');
		expect(used).toContain('/api/Book/{}/book-page');
	});

	it.each(files)('%s: lässt jeden genutzten Endpunkt durch', (file) => {
		const { source } = caddyAllowlist(file);
		const allowed = new RegExp(source);
		const blocked = used.map((p) => p.replace(/\{\}/g, '1')).filter((p) => !allowed.test(p));
		expect(blocked).toEqual([]);
	});

	// Ausnahme: Gruppen, deren Endpunkte im Vertrag ausschließlich als "optional" stehen (Rating A-47/A-48, Annotation
	// A-49 bis A-52). Der Plan-Validator verlangt jeden Vertragsendpunkt in der Allowlist; die App ruft diese noch nicht auf.
	// Die Ausnahme ist hier ausdrücklich benannt, damit keine weitere Gruppe unbemerkt dazukommt.
	const optionalOnlyGroups = (): string[] => {
		const plan = parse(readFileSync(join(root, 'plan/plan.yaml'), 'utf8')) as {
			architecture: { api_contract: { endpoints: { path: string; purpose: string }[] } };
		};
		const byGroup = new Map<string, boolean[]>();
		for (const e of plan.architecture.api_contract.endpoints) {
			const group = e.path.replace(/^\/api\//, '').split('/')[0] ?? '';
			byGroup.set(group, [...(byGroup.get(group) ?? []), /optional/.test(e.purpose)]);
		}
		return [...byGroup].filter(([, flags]) => flags.every(Boolean)).map(([group]) => group);
	};

	it.each(files)(
		'%s: enthält keine Gruppe, die die App nicht nutzt (außer optionalen Vertragsgruppen)',
		(file) => {
			const { alternatives } = caddyAllowlist(file);
			const unused = alternatives
				.filter((alt) => {
					const re = new RegExp(`^/api/(${alt})`);
					return !used.some((p) => re.test(p.replace(/\{\}/g, '1')));
				})
				.map(groupName)
				.sort();
			expect(unused).toEqual(['Annotation', 'Rating']);
			expect(optionalOnlyGroups()).toEqual(expect.arrayContaining(unused));
		}
	);

	it('plan.yaml (architecture.proxy.api_allowlist) und Caddyfile nennen dieselben Gruppen', () => {
		const plan = parse(readFileSync(join(root, 'plan/plan.yaml'), 'utf8')) as {
			architecture: { proxy: { api_allowlist: string[] } };
		};
		const planned = plan.architecture.proxy.api_allowlist
			.map((p) => p.replace(/^\/api\//, '').replace(/\/$/, ''))
			.sort();
		for (const file of files) {
			const names = caddyAllowlist(file).alternatives.map(groupName).sort();
			expect(names, file).toEqual(planned);
		}
	});

	it('die App ruft nur Endpunkte aus architecture.api_contract auf (NFR-12)', () => {
		const patterns = readPlanContract().map(
			(e) => new RegExp(`^${e.path.replace(/\{[^}]*\}/g, '\\{\\}').replace(/\//g, '\\/')}$`)
		);
		const unknown = used.filter((p) => !patterns.some((re) => re.test(p)));
		expect(unknown).toEqual([]);
	});
});
