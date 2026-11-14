import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

// T-902: Die Skripte opds-routes.sh (Docker, Linux) erzeugen opds.caddy und opds-index.json. Die Tests führen sie mit
// Beispielumgebungen in einem temporären Verzeichnis aus. Gegen Caddy selbst wird hier nicht validiert (kein Caddy
// im Testlauf); die erzeugte Syntax ist ungeprüft, siehe docs/deploy/opds.md.

const root = (path: string) => fileURLToPath(new URL(`../../../../../${path}`, import.meta.url));
const read = (path: string) => readFileSync(root(path), 'utf8');

const SCRIPTS = {
	docker: root('deploy/docker/opds-routes.sh'),
	'native-linux': root('deploy/native-linux/opds-routes.sh')
};

const hasSh = !spawnSync('sh', ['-c', 'true']).error;
const scratch = mkdtempSync(join(tmpdir(), 'opds-routes-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let counter = 0;
function run(script: string, env: Record<string, string>) {
	const dir = join(scratch, `run-${counter++}`);
	spawnSync('mkdir', ['-p', dir]);
	const result = spawnSync('sh', [script, join(dir, 'opds.caddy')], {
		env: { PATH: process.env.PATH ?? '/usr/bin:/bin', ...env },
		encoding: 'utf8'
	});
	const file = (name: string) => {
		try {
			return readFileSync(join(dir, name), 'utf8');
		} catch {
			return undefined;
		}
	};
	return {
		status: result.status,
		stderr: result.stderr,
		caddy: file('opds.caddy'),
		index: file('opds-index.json')
	};
}

/** Regeln ohne Kommentare und Leerzeilen. */
function code(text: string): string[] {
	return text
		.split('\n')
		.map((line) => line.trimEnd())
		.filter((line) => line.trim() !== '' && !line.trim().startsWith('#'));
}

describe.skipIf(!hasSh).each(Object.entries(SCRIPTS))('opds-routes.sh (%s)', (_name, script) => {
	it('leere Konfiguration: leere Quellenliste und 404 für alles unter /opds/', () => {
		const out = run(script, {});
		expect(out.status, out.stderr).toBe(0);
		expect(JSON.parse(out.index ?? '')).toEqual({ sources: [] });
		const text = out.caddy ?? '';
		expect(text).toContain('@opds_index path_regexp ^/opds/index\\.json$');
		expect(text).toContain('@opds_other path_regexp ^/opds(/.*)?$');
		expect(text).toMatch(/handle @opds_other \{\s*respond "Not found" 404/);
		expect(text).not.toContain('opds_kavita');
		expect(text).not.toContain('reverse_proxy');
	});

	it('OPDS_KAVITA=off verhält sich wie leer', () => {
		const out = run(script, { OPDS_KAVITA: 'off', OPDS_UPSTREAMS: '' });
		expect(out.status, out.stderr).toBe(0);
		expect(JSON.parse(out.index ?? '')).toEqual({ sources: [] });
		expect(out.caddy).not.toContain('reverse_proxy');
	});

	it('Kavita an: Schlüssel nur aus dem Header, 401 ohne Header, kein Schlüsselwert in der Datei', () => {
		const out = run(script, { OPDS_KAVITA: 'on' });
		expect(out.status, out.stderr).toBe(0);
		expect(JSON.parse(out.index ?? '')).toEqual({
			sources: [{ name: 'kavita', displayName: 'Kavita', kind: 'kavita' }]
		});
		const text = out.caddy ?? '';
		expect(text).toContain('@opds_kavita path_regexp ^/opds/kavita(/.*)?$');
		expect(text).toContain('header_regexp opds_key x-api-key ^[A-Za-z0-9_-]{1,128}$');
		expect(text).toContain('rewrite * /api/opds/{http.request.header.x-api-key}{path}');
		expect(text).toContain('reverse_proxy {$KAVITA_UPSTREAM}');
		expect(text).toContain('respond "Unauthorized" 401');
		expect(text).toContain('read_timeout 180s');
		// log_skip steht im Kavita-Block vor allen Weiterleitungen.
		const block = text.slice(text.indexOf('handle @opds_kavita {'));
		expect(block.indexOf('log_skip')).toBeGreaterThan(-1);
		expect(block.indexOf('log_skip')).toBeLessThan(block.indexOf('reverse_proxy'));
		// Der Auth Key kommt nur als Platzhalter vor, nie als Wert.
		expect(text).not.toMatch(/apiKey=/i);
	});

	it('User-Agent für den Lesestand nur im Block des Seitenbilds, saveProgress des Clients entfernt', () => {
		const text = run(script, { OPDS_KAVITA: 'on' }).caddy ?? '';
		const lines = code(text);
		const agent = lines.filter((l) => l.includes('header_up User-Agent'));
		expect(agent).toHaveLength(1);
		const imageBlock = text.slice(
			text.indexOf('handle @opds_kavita_image {'),
			text.indexOf('# Kataloge, Suche und alles Übrige.')
		);
		expect(imageBlock).toContain('header_up User-Agent "Panels (PageFliqqer)"');
		expect(imageBlock).toContain('uri query -saveProgress');
		const rest = text.slice(text.indexOf('# Kataloge, Suche und alles Übrige.'));
		expect(rest).not.toContain('User-Agent');
	});

	it('weiterer Server: eigene Route, Adresse steht nicht in der Quellenliste', () => {
		const out = run(script, {
			OPDS_KAVITA: 'on',
			OPDS_UPSTREAMS: 'calibre|Calibre-Web=http://calibre-web:8083, komga=http://10.0.0.5:25600'
		});
		expect(out.status, out.stderr).toBe(0);
		const index = JSON.parse(out.index ?? '');
		expect(index.sources).toEqual([
			{ name: 'kavita', displayName: 'Kavita', kind: 'kavita' },
			{ name: 'calibre', displayName: 'Calibre-Web', kind: 'opds' },
			{ name: 'komga', displayName: 'komga', kind: 'opds' }
		]);
		expect(out.index).not.toMatch(/calibre-web:8083|10\.0\.0\.5|http/);
		const text = out.caddy ?? '';
		expect(text).toContain('@opds_calibre path_regexp ^/opds/calibre(/.*)?$');
		expect(text).toContain('uri strip_prefix /opds/calibre');
		expect(text).toContain('reverse_proxy http://calibre-web:8083 {');
		expect(text).toContain('reverse_proxy http://10.0.0.5:25600 {');
		// Das Fallback-404 steht nach allen Quellen: nicht konfigurierte Namen landen dort.
		expect(text.lastIndexOf('handle @opds_other')).toBeGreaterThan(
			text.lastIndexOf('reverse_proxy')
		);
		// Caddy bekommt nirgends ein vom Client wählbares Ziel.
		for (const line of code(text).filter((l) => l.includes('reverse_proxy'))) {
			expect(line).toMatch(/reverse_proxy (\{\$KAVITA_UPSTREAM\}|https?:\/\/[A-Za-z0-9.:-]+) \{$/);
		}
	});

	it('Namen mit Bindestrich ergeben gültige Matcher-Namen', () => {
		const out = run(script, { OPDS_UPSTREAMS: 'my-server=http://[::1]:8080' });
		expect(out.status, out.stderr).toBe(0);
		expect(out.caddy).toContain('@opds_my_server path_regexp ^/opds/my-server(/.*)?$');
		expect(out.caddy).toContain('reverse_proxy http://[::1]:8080 {');
	});

	it.each([
		['OPDS_KAVITA=maybe', { OPDS_KAVITA: 'maybe' }],
		['Name in Großbuchstaben', { OPDS_UPSTREAMS: 'Calibre=http://calibre-web:8083' }],
		['Name beginnt mit Ziffer', { OPDS_UPSTREAMS: '1x=http://calibre-web:8083' }],
		['reservierter Name kavita', { OPDS_UPSTREAMS: 'kavita=http://x:1' }],
		['reservierter Name index', { OPDS_UPSTREAMS: 'index=http://x:1' }],
		['doppelter Name', { OPDS_UPSTREAMS: 'a=http://x:1,a=http://y:2' }],
		['Adresse ohne Schema', { OPDS_UPSTREAMS: 'a=calibre-web:8083' }],
		['Adresse mit Pfad', { OPDS_UPSTREAMS: 'a=http://x:1/opds' }],
		['Adresse mit Leerzeichen und Klammer', { OPDS_UPSTREAMS: 'a=http://x:1 { respond 200 }' }],
		// Ein Zeilenumbruch trennt Einträge wie ein Komma; jeder Eintrag wird einzeln geprüft.
		[
			'Zeilenumbruch mit eingeschleuster Anweisung',
			{ OPDS_UPSTREAMS: 'a=http://x:1\nrespond 200' }
		],
		['Eintrag ohne Adresse', { OPDS_UPSTREAMS: 'a' }],
		['Anzeigename mit Anführungszeichen', { OPDS_UPSTREAMS: 'a|Ca"lib=http://x:1' }]
	])('lehnt ab: %s', (_label, env) => {
		const out = run(script, env as Record<string, string>);
		expect(out.status).toBe(1);
		expect(out.stderr).toContain('opds-routes:');
		expect(out.caddy).toBeUndefined();
	});
});

describe('Skripte und Caddyfiles', () => {
	it('Docker- und Linux-Skript haben denselben Code (nur Kommentare unterscheiden sich)', () => {
		const strip = (text: string) => code(text.replace(/^#!.*\n/, '')).join('\n');
		expect(strip(read('deploy/native-linux/opds-routes.sh'))).toBe(
			strip(read('deploy/docker/opds-routes.sh'))
		);
	});

	it('die drei Caddyfiles binden opds.caddy ein und enthalten keinen eigenen /opds/-Block mehr', () => {
		const imports: Record<string, string> = {
			'deploy/docker/Caddyfile': 'import /tmp/caddy/opds.caddy',
			'deploy/native-linux/Caddyfile': 'import /etc/reader/caddy/opds.caddy',
			'deploy/native-windows/Caddyfile': 'import {$READER_CONFIG_DIR}/opds.caddy'
		};
		for (const [file, line] of Object.entries(imports)) {
			const text = read(file);
			expect(text, file).toContain(line);
			expect(text, file).not.toMatch(/^\s*handle \/opds\//m);
		}
	});

	it('Docker: Startskript ruft das Skript auf, das Image enthält es', () => {
		expect(read('deploy/docker/entrypoint.sh')).toContain(
			'/usr/local/bin/reader-opds-routes.sh /tmp/caddy/opds.caddy'
		);
		expect(read('deploy/docker/Dockerfile')).toContain(
			'COPY deploy/docker/opds-routes.sh /usr/local/bin/reader-opds-routes.sh'
		);
		const compose = read('deploy/docker/compose.yaml');
		expect(compose).toContain('OPDS_KAVITA: ${OPDS_KAVITA:-off}');
		expect(compose).toContain('OPDS_UPSTREAMS: ${OPDS_UPSTREAMS:-}');
	});

	it('Linux: render-config.sh liest die Variablen und ruft das Skript auf, install.sh installiert es', () => {
		const render = read('deploy/native-linux/render-config.sh');
		expect(render).toMatch(/OPDS_KAVITA \| OPDS_UPSTREAMS\)/);
		expect(render).toContain('"$OUT/opds.caddy"');
		const install = read('deploy/native-linux/install.sh');
		expect(install).toContain('/usr/local/sbin/reader-opds-routes');
		expect(install).toContain('opds-routes.sh');
	});

	it('Windows: gleiche Regeln wie die Shell-Fassung, Dateinamen und Aufruf aus New-ReaderConfig.ps1', () => {
		const script = read('deploy/native-windows/New-OpdsRoutes.ps1');
		for (const needle of [
			'opds.caddy',
			'opds-index.json',
			'header_regexp opds_key x-api-key ^[A-Za-z0-9_-]{1,128}$',
			'rewrite * /api/opds/{http.request.header.x-api-key}{path}',
			'header_up User-Agent "Panels (PageFliqqer)"',
			'uri query -saveProgress',
			'respond "Unauthorized" 401',
			'@opds_other path_regexp ^/opds(/.*)?$',
			'read_timeout 180s',
			'[a-z][a-z0-9-]*',
			'[A-Za-z0-9 ._-]{1,40}',
			'^https?://[\\w.:\\[\\]-]+$'
		]) {
			expect(script, needle).toContain(needle);
		}
		const config = read('deploy/native-windows/New-ReaderConfig.ps1');
		expect(config).toContain('OPDS_KAVITA');
		expect(config).toContain('OPDS_UPSTREAMS');
		expect(config).toContain('New-OpdsRoutes.ps1');
		const install = read('deploy/native-windows/Install-Reader.ps1');
		expect(install.match(/New-OpdsRoutes\.ps1/g)?.length).toBeGreaterThanOrEqual(2);
	});

	it('die Kavita-Regeln stimmen in allen drei Fassungen überein', () => {
		const norm = (text: string) =>
			code(text.slice(text.indexOf('@opds_kavita path_regexp'), text.indexOf('# Alles andere')))
				.filter((l) => !/^\s*(EOF|'@)$/.test(l))
				.join('\n');
		const docker = norm(read('deploy/docker/opds-routes.sh'));
		const windows = norm(read('deploy/native-windows/New-OpdsRoutes.ps1'));
		// In der PowerShell-Fassung stehen die Blöcke in Here-Strings; Kopf- und Fußzeilen fallen weg.
		expect(windows.startsWith('@opds_kavita path_regexp')).toBe(true);
		expect(windows.split('\n').filter((l) => docker.includes(l.trim())).length).toBeGreaterThan(30);
	});
});
