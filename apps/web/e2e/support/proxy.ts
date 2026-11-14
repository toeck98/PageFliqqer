// Lokaler Proxy für die E2E-Läufe (T-112): bildet die Regeln von deploy/docker/Caddyfile nach, ohne Caddy zu
// brauchen. Allowlist, apiKey-Einsetzen und CSP-Header werden aus dem Caddyfile gelesen, damit es nur eine
// Quelle gibt; Cache-Regeln und SPA-Fallback stehen hier (siehe Abschnitt "handle" im Caddyfile).
//
//   node e2e/support/proxy.ts
//
// Umgebung: PORT (Standard 4180), KAVITA_UPSTREAM (Standard http://127.0.0.1:5101), BUILD_DIR (Standard build),
// OPDS_UPSTREAM (optional, der Mock-OPDS-Server: schaltet /opds/kavita/ und /opds/index.json frei).
// Läuft per eingebautem Type-Stripping von Node (keine Enums, keine Parameter-Properties).

import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const caddyfile = readFileSync(
	fileURLToPath(new URL('../../../../deploy/docker/Caddyfile', import.meta.url)),
	'utf8'
);

function fromCaddyfile(pattern: RegExp, what: string): string {
	const found = pattern.exec(caddyfile)?.[1];
	if (!found) throw new Error(`${what} fehlt im Caddyfile`);
	return found;
}

const allowlist = new RegExp(fromCaddyfile(/path_regexp kavita (\S+)/, 'Allowlist'));
const readerImage = new RegExp(fromCaddyfile(/path_regexp reader_image (\S+)/, 'Bild-Matcher'));
const csp = fromCaddyfile(/Content-Security-Policy "([^"]+)"/, 'CSP');

const port = Number(process.env.PORT ?? 4180);
const upstream = new URL(process.env.KAVITA_UPSTREAM ?? 'http://127.0.0.1:5101');
const root = resolve(process.env.BUILD_DIR ?? 'build');
// Ohne OPDS_UPSTREAM gibt es keine OPDS-Quelle (leere Liste, 404), wie ohne OPDS_KAVITA im Caddyfile.
const opdsUpstream = process.env.OPDS_UPSTREAM ? new URL(process.env.OPDS_UPSTREAM) : undefined;

if (!existsSync(join(root, '200.html'))) {
	console.error(`Keine gebaute App unter ${root}. Zuerst "pnpm build" ausführen.`);
	process.exit(1);
}

const types: Record<string, string> = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.webmanifest': 'application/manifest+json',
	'.png': 'image/png',
	'.svg': 'image/svg+xml',
	'.ico': 'image/x-icon',
	'.woff2': 'font/woff2',
	'.txt': 'text/plain; charset=utf-8'
};

function securityHeaders(res: ServerResponse) {
	res.setHeader('Content-Security-Policy', csp);
	res.setHeader('Strict-Transport-Security', 'max-age=31536000');
	res.setHeader('X-Content-Type-Options', 'nosniff');
	res.setHeader('Referrer-Policy', 'no-referrer');
}

function notFound(res: ServerResponse) {
	res.statusCode = 404;
	res.setHeader('Content-Type', 'text/plain; charset=utf-8');
	res.end('Not found');
}

function forward(req: IncomingMessage, res: ServerResponse, url: URL) {
	const upstreamReq = request(
		{
			host: upstream.hostname,
			port: upstream.port,
			method: req.method,
			path: url.pathname + url.search,
			headers: { ...req.headers, host: upstream.host },
			timeout: 180_000
		},
		(upstreamRes) => {
			res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
			upstreamRes.pipe(res);
		}
	);
	upstreamReq.on('error', () => {
		res.statusCode = 502;
		res.end('Bad gateway');
	});
	req.pipe(upstreamReq);
}

/**
 * Kavitas OPDS-Route wie in deploy/docker/opds-routes.sh (T-902): Der Header x-api-key (^[A-Za-z0-9_-]{1,128}$,
 * sonst 401) wird in den Pfad /api/opds/<Schlüssel>/… eingesetzt; für /image wird ein mitgeschickter
 * saveProgress entfernt und der User-Agent "Panels (PageFliqqer)" gesetzt. Der umgeschriebene Pfad wird nicht
 * protokolliert.
 */
function forwardOpdsKavita(req: IncomingMessage, res: ServerResponse, url: URL, target: URL) {
	const key = req.headers['x-api-key'];
	if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(key)) {
		res.statusCode = 401;
		res.setHeader('Content-Type', 'text/plain; charset=utf-8');
		return res.end('Unauthorized');
	}
	const rest = url.pathname.slice('/opds/kavita'.length).replace(/^\/$/, '');
	const search = new URLSearchParams(url.search);
	const headers: Record<string, string> = { host: target.host };
	if (rest === '/image') {
		search.delete('saveProgress');
		headers['user-agent'] = 'Panels (PageFliqqer)';
	}
	const query = search.toString();
	const upstreamReq = request(
		{
			host: target.hostname,
			port: target.port,
			method: req.method,
			path: `/api/opds/${key}${rest}${query ? `?${query}` : ''}`,
			headers,
			timeout: 60_000
		},
		(upstreamRes) => {
			res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
			upstreamRes.pipe(res);
		}
	);
	upstreamReq.on('error', () => {
		res.statusCode = 502;
		res.end('Bad gateway');
	});
	req.pipe(upstreamReq);
}

function serveStatic(res: ServerResponse, pathname: string) {
	let file = normalize(join(root, pathname));
	// Kein Ausbrechen aus dem Auslieferungsverzeichnis.
	if (file !== root && !file.startsWith(root + sep)) return notFound(res);
	if (!existsSync(file) || !statSync(file).isFile()) file = join(root, '200.html');

	const name = file.slice(root.length);
	if (name.startsWith(`${sep}_app${sep}immutable${sep}`)) {
		res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
	} else if (
		['/service-worker.js', '/200.html', '/manifest.webmanifest', '/_app/version.json'].includes(
			name.split(sep).join('/')
		)
	) {
		res.setHeader('Cache-Control', 'no-cache');
	}
	res.setHeader('Content-Type', types[extname(file)] ?? 'application/octet-stream');
	createReadStream(file).pipe(res);
}

const server = createServer((req, res) => {
	securityHeaders(res);
	const url = new URL(req.url ?? '/', 'http://proxy.local');
	const { pathname } = url;

	if (pathname.startsWith('/api/') || pathname === '/api') {
		if (readerImage.test(pathname)) {
			// Wie im Caddyfile: apiKey aus dem Header einsetzen, einen mitgeschickten Wert ersetzen.
			const key = req.headers['x-api-key'];
			url.searchParams.set('apiKey', typeof key === 'string' ? key : '');
			return forward(req, res, url);
		}
		if (allowlist.test(pathname)) return forward(req, res, url);
		return notFound(res);
	}
	if (pathname === '/opds/index.json') {
		// Wie opds-index.json aus opds-routes.sh: Namen und Anzeigenamen, keine Adressen.
		res.setHeader('Content-Type', 'application/json');
		return res.end(
			JSON.stringify({
				sources: opdsUpstream ? [{ name: 'kavita', displayName: 'Kavita', kind: 'kavita' }] : []
			})
		);
	}
	if (opdsUpstream && (pathname === '/opds/kavita' || pathname.startsWith('/opds/kavita/'))) {
		return forwardOpdsKavita(req, res, url, opdsUpstream);
	}
	if (pathname.startsWith('/translate/') || pathname.startsWith('/opds/')) return notFound(res);
	serveStatic(res, decodeURIComponent(pathname));
});

server.listen(port, '127.0.0.1', () => {
	console.log(
		`E2E-Proxy auf http://127.0.0.1:${port} (Build: ${root}, Kavita: ${upstream.origin})`
	);
});
