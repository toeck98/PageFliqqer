import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Prüft die Caddy-Konfiguration (T-103) ohne Caddy zu starten: Allowlist für /api/, Filter des Fehlerprotokolls
// und Aufteilung der CSP.
const caddyfile = readFileSync(
	fileURLToPath(new URL('../../../../../deploy/docker/Caddyfile', import.meta.url)),
	'utf8'
);

function matcherRegex(name: string): RegExp {
	const source = new RegExp(`path_regexp ${name} (\\S+)`).exec(caddyfile)?.[1];
	if (!source) throw new Error(`Matcher ${name} fehlt im Caddyfile`);
	// Die Ausdrücke sind in Go (RE2) und JavaScript gleich lesbar.
	return new RegExp(source);
}

describe('Caddyfile: Allowlist für /api/', () => {
	const allowed = matcherRegex('kavita');

	it.each([
		'/api/Health',
		'/api/Health/',
		'/api/Plugin/authenticate',
		'/api/Server/server-info-slim',
		'/api/Account/refresh-account',
		'/api/Library/libraries',
		'/api/Series/series-detail',
		'/api/Search/search',
		'/api/Image/chapter-cover',
		'/api/Reader/image',
		'/api/Book/12/book-page',
		'/api/Download/chapter',
		'/api/Collection',
		'/api/ReadingList/lists',
		'/api/want-to-read'
	])('lässt %s durch', (path) => {
		expect(allowed.test(path)).toBe(true);
	});

	it.each([
		'/api/Admin/',
		'/api/Admin/users',
		'/api/Account/login',
		'/api/Server/clear-cache',
		'/api/Library/scan',
		'/api/Settings',
		'/api/health', // Groß-/Kleinschreibung zählt
		'/api/Healthz',
		'/api/Volumes',
		// Von der App nicht genutzt (T-804): nicht freigegeben, bis die App sie aufruft.
		'/api/Volume',
		'/api/Volume/12',
		'/api/Chapter',
		'/api/reading-profile',
		'/api/Rating/series',
		'/api/Rating/chapter',
		'/api/Annotation',
		'/api/Annotation/all',
		'/api/'
	])('sperrt %s', (path) => {
		expect(allowed.test(path)).toBe(false);
	});

	it('hat einen 404-Zweig für alles übrige unter /api/', () => {
		expect(caddyfile).toMatch(/handle \/api\/\* \{\s*respond "Not found" 404/);
	});
});

describe('Caddyfile: apiKey für Bildabrufe', () => {
	const image = matcherRegex('reader_image');

	it('trifft nur Reader/image und Reader/thumbnail', () => {
		expect(image.test('/api/Reader/image')).toBe(true);
		expect(image.test('/api/Reader/thumbnail')).toBe(true);
		expect(image.test('/api/Reader/pdf')).toBe(false);
		expect(image.test('/api/Reader/image/x')).toBe(false);
	});

	it('setzt apiKey aus dem Header, protokolliert nicht und wartet mindestens 180 s', () => {
		const block = /handle @kavita_reader_image \{[\s\S]*?\n\t\}\n/.exec(caddyfile)?.[0] ?? '';
		expect(block).toContain('log_skip');
		expect(block).toContain('uri query apiKey {http.request.header.x-api-key}');
		expect(block).toContain('read_timeout 180s');
	});
});

describe('Caddyfile: Auth Key im Fehlerprotokoll (S-01)', () => {
	// Der globale Block ist der Block ohne Adresse.
	const global = /^\{\n[\s\S]*?\n\}$/m.exec(caddyfile)?.[0] ?? '';

	it('filtert das Standardprotokoll im globalen Block', () => {
		expect(global).toMatch(/\n\tlog \{\n\t\tformat filter \{\n\t\t\twrap json\n\t\t\tfields \{/);
	});

	it('entfernt den Header X-Api-Key in der kanonischen Schreibweise', () => {
		expect(global).toMatch(/^\s*request>headers>X-Api-Key delete$/m);
	});

	it('entfernt den Query-Parameter apiKey aus der URI', () => {
		expect(global).toMatch(/request>uri query \{\s*delete apiKey\s*\}/);
	});
});

describe('Caddyfile: CSP-Aufteilung zwischen SvelteKit und Caddy', () => {
	const header =
		/Content-Security-Policy "([^"]+)"/.exec(caddyfile)?.[1] ?? 'CSP-Header fehlt im Caddyfile';
	const directives = new Map(
		header.split(';').map((d) => {
			const [name, ...values] = d.trim().split(/\s+/);
			return [name, values] as const;
		})
	);

	it('setzt die Direktiven aus architecture.proxy.security_headers', () => {
		expect(directives.get('default-src')).toEqual(["'self'"]);
		expect(directives.get('img-src')).toEqual(["'self'", 'blob:', 'data:']);
		expect(directives.get('font-src')).toEqual(["'self'", 'blob:', 'data:']);
		expect(directives.get('connect-src')).toEqual(["'self'"]);
		expect(directives.get('worker-src')).toEqual(["'self'"]);
		expect(directives.get('object-src')).toEqual(["'none'"]);
		expect(directives.get('base-uri')).toEqual(["'self'"]);
		// Wirkt nur als Header, nicht im Meta-Tag von SvelteKit.
		expect(directives.get('frame-ancestors')).toEqual(["'none'"]);
	});

	it('lässt das Inline-Startskript zu; der Hash-Schutz kommt aus dem Meta-Tag von SvelteKit', () => {
		const scriptSrc = directives.get('script-src') ?? [];
		expect(scriptSrc).toContain("'self'");
		expect(scriptSrc).toContain("'unsafe-inline'");
		// Ein Hash im Header würde mit jedem Build veralten.
		expect(scriptSrc.some((v) => v.startsWith("'sha"))).toBe(false);
		expect(scriptSrc).not.toContain("'unsafe-eval'");
	});

	it('setzt die übrigen Sicherheits-Header', () => {
		expect(caddyfile).toContain('Strict-Transport-Security "max-age=31536000"');
		expect(caddyfile).toContain('X-Content-Type-Options nosniff');
		expect(caddyfile).toContain('Referrer-Policy no-referrer');
	});
});

describe('Caddyfile: Cache-Regeln', () => {
	it('unterscheidet unveränderliche und zu prüfende Dateien', () => {
		expect(caddyfile).toContain('Cache-Control "public, max-age=31536000, immutable"');
		expect(caddyfile).toMatch(
			/@revalidate path \/service-worker\.js \/200\.html \/manifest\.webmanifest/
		);
		expect(caddyfile).toContain('try_files {path} /200.html');
	});
});
