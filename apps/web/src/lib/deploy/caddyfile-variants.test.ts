import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// T-801, T-802: Die nativen Caddyfiles müssen dieselben Regeln enthalten wie das Container-Caddyfile
// (Allowlist, apiKey für Bildabrufe, Sicherheits-Header und CSP, Cache-Regeln, SPA-Fallback). Der Vergleich
// ignoriert Kommentare, Leerzeilen und die Stellen, an denen sich die Varianten bewusst unterscheiden
// (Bausteine, Webverzeichnis, Gesundheitsprüfung des Containers).

const read = (path: string) =>
	readFileSync(fileURLToPath(new URL(`../../../../../${path}`, import.meta.url)), 'utf8');

const variants = {
	docker: read('deploy/docker/Caddyfile'),
	'native-linux': read('deploy/native-linux/Caddyfile'),
	'native-windows': read('deploy/native-windows/Caddyfile')
};

/** Alle ausgelieferten Caddyfiles, auch das für Staging. */
const allCaddyfiles = { ...variants, staging: read('deploy/docker/Caddyfile.staging') };

/** Der globale Optionsblock: "{" allein auf einer Zeile bis zur ersten "}" am Zeilenanfang. */
const globalBlock = (text: string) => /^\{\n[\s\S]*?\n\}$/m.exec(text)?.[0] ?? '';

/** Regeln ohne Kommentare und Leerzeilen; Pfade der Varianten durch Platzhalter ersetzt. */
function rules(text: string): string[] {
	return text
		.split('\n')
		.map((line) => line.replace(/\s+#.*$/, '').trimEnd())
		.filter((line) => line.trim() !== '' && !line.trim().startsWith('#'))
		.map((line) => line.replace(/(import|root \*) \S+/, '$1 <pfad>'));
}

/** Der Container-Gesundheitsblock (http://127.0.0.1:8081) gehört nur zum Image. */
function withoutHealthBlock(lines: string[]): string[] {
	const start = lines.findIndex((l) => l.startsWith('http://127.0.0.1:8081'));
	if (start < 0) return lines;
	const end = lines.findIndex((l, i) => i > start && l === '}');
	return [...lines.slice(0, start), ...lines.slice(end + 1)];
}

/** Das Zertifikats-Import im Container hängt von TLS_MODE ab; native Varianten importieren tls.caddy. */
const normalized = (text: string) => withoutHealthBlock(rules(text));

describe('Caddyfile-Varianten haben dieselben Regeln', () => {
	const reference = normalized(variants.docker);

	it('das Container-Caddyfile enthält die erwarteten Regeln (Vergleichsbasis nicht leer)', () => {
		expect(reference.join('\n')).toContain('@kavita_api path_regexp kavita');
		expect(reference.join('\n')).toContain('Content-Security-Policy');
		expect(reference.length).toBeGreaterThan(40);
	});

	it.each(['native-linux', 'native-windows'] as const)(
		'%s stimmt mit dem Container überein',
		(name) => {
			expect(normalized(variants[name])).toEqual(reference);
		}
	);
});

describe('Native Caddyfiles: Zusammenbau', () => {
	it('Linux: Bausteine unter /etc/reader/caddy, Webverzeichnis aus der Umgebung', () => {
		const text = variants['native-linux'];
		expect(text).toContain('import /etc/reader/caddy/global.caddy');
		expect(text).toContain('import /etc/reader/caddy/tls.caddy');
		expect(text).toContain('import /etc/reader/caddy/translate.caddy');
		expect(text).toContain('root * {$READER_WEB_ROOT}');
		expect(text).toContain('{$READER_SITE_ADDRESS} {');
	});

	it('Windows: Bausteine über READER_CONFIG_DIR, Webverzeichnis aus der Umgebung', () => {
		const text = variants['native-windows'];
		expect(text).toContain('import {$READER_CONFIG_DIR}/global.caddy');
		expect(text).toContain('import {$READER_CONFIG_DIR}/tls.caddy');
		expect(text).toContain('import {$READER_CONFIG_DIR}/translate.caddy');
		expect(text).toContain('root * {$READER_WEB_ROOT}');
	});

	it.each(Object.entries(allCaddyfiles))('%s: Zugriffsprotokolle bleiben aus', (_name, text) => {
		// Der einzige log-Block ist der Filter des Standardprotokolls im globalen Block; ein "log" in einem
		// Site-Block würde das Zugriffsprotokoll einschalten.
		const outside = text.replace(globalBlock(text), '');
		expect(outside).not.toMatch(/^\s*log(\s+\S+)?\s*(\{|$)/m);
		expect(text).not.toMatch(/^\s*output\b/m);
	});

	it.each(Object.entries(allCaddyfiles))(
		'%s: entfernt den Auth Key aus dem Fehlerprotokoll (S-01)',
		(_name, text) => {
			const global = globalBlock(text);
			expect(text.match(/^\s*log \{$/gm)).toHaveLength(1);
			expect(global).toContain('format filter {');
			expect(global).toMatch(/^\s*request>headers>X-Api-Key delete$/m);
			expect(global).toMatch(/request>uri query \{\s*delete apiKey\s*\}/);
		}
	);

	it.each([
		'deploy/docker/entrypoint.sh',
		'deploy/native-linux/render-config.sh',
		'deploy/native-windows/New-ReaderConfig.ps1'
	])('%s: erzeugt keinen zweiten log-Block oder globalen Block', (path) => {
		// global.caddy wird in den globalen Block importiert und darf deshalb nur Optionen wie email enthalten.
		const script = read(path);
		expect(script).not.toMatch(/\blog\s*\{/);
		expect(script).not.toContain('format filter');
		expect(script).not.toContain('admin off');
	});

	it('Windows: die Umgebungsvariablen aus dem Caddyfile erzeugt New-ReaderConfig.ps1', () => {
		const script = read('deploy/native-windows/New-ReaderConfig.ps1');
		for (const name of [
			'READER_SITE_ADDRESS',
			'KAVITA_UPSTREAM',
			'READER_WEB_ROOT',
			'READER_CONFIG_DIR'
		]) {
			expect(script, name).toContain(`${name}=`);
		}
		for (const file of ['global.caddy', 'tls.caddy', 'translate.caddy']) {
			expect(script, file).toContain(file);
		}
	});

	it('Linux: die Umgebungsvariablen aus dem Caddyfile erzeugt render-config.sh', () => {
		const script = read('deploy/native-linux/render-config.sh');
		for (const name of ['READER_SITE_ADDRESS', 'KAVITA_UPSTREAM', 'READER_WEB_ROOT']) {
			expect(script, name).toContain(`${name}=`);
		}
		for (const file of ['global.caddy', 'tls.caddy', 'translate.caddy']) {
			expect(script, file).toContain(file);
		}
	});
});
