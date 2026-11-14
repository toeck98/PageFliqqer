// Adressen aus OPDS-Feeds auflösen und auf die Proxy-Route umschreiben (T-903, D-21, NFR-04).
//
// Der Browser spricht OPDS-Server nie direkt an, sondern nur die festen Routen /opds/{name}/ des Proxys
// (plan.yaml: architecture.proxy). Deshalb wird jede Adresse aus einem Feed relativ zur Feed-Adresse
// aufgelöst und muss danach unter der Proxy-Route der Quelle liegen. Was anderswohin zeigt, wird nicht
// geladen, sondern als nicht erreichbar markiert (kein Weg zu frei gewählten Zielen).
//
// Kavita (Flavor 'kavita'): Seine Adressen tragen den Auth Key als Pfadsegment (/api/opds/<Schlüssel>/…)
// und, bei Covern, als Query-Parameter apiKey. Der Browser darf den Schlüssel in keiner Adresse führen
// (AGENTS.md): Das Segment wird entfernt (Caddy setzt es beim Weiterleiten aus dem Header ein), Cover
// laufen über die vorhandene native Route /api/Image/… (Header x-api-key genügt, docs/spikes/T-008).
// Für alle Flavors wird ein Query-Parameter apiKey entfernt.

export type OpdsFlavor = 'kavita' | 'generic';

export interface SourceRoute {
	flavor: OpdsFlavor;
	/** Proxy-Präfix ohne Schrägstrich am Ende, z. B. "/opds/kavita". */
	proxyPrefix: string;
	/** Herkunft der App (z. B. "https://reader.example"); absolute Adressen dorthin gelten als eigene. */
	ownOrigin?: string;
}

export type UnreachableReason =
	/** Anderer Host als die Proxy-Route. */
	| 'foreign-host'
	/** Kein http(s), z. B. javascript: oder data:. */
	| 'scheme'
	/** Nicht auflösbar oder mit Zugangsdaten in der Adresse. */
	| 'invalid'
	/** Eigener Host, aber außerhalb der Route dieser Quelle. */
	| 'outside-source';

export type ResolvedLink = { ok: true; url: string } | { ok: false; reason: UnreachableReason };

/** Dummy-Herkunft, um relative Adressen mit URL aufzulösen; sie erscheint nie im Ergebnis. */
const LOCAL = 'http://opds.invalid';

const normalizePrefix = (prefix: string): string => `/${prefix.replace(/^\/+|\/+$/g, '')}`;

/** Query ohne apiKey (Groß-/Kleinschreibung egal), unveränderte Reihenfolge und Kodierung der übrigen. */
function cleanQuery(search: string): string {
	if (!search || search === '?') return '';
	const kept = search
		.slice(1)
		.split('&')
		.filter((pair) => pair !== '' && !/^apikey(=|$)/i.test(pair));
	return kept.length > 0 ? `?${kept.join('&')}` : '';
}

/** Pfad innerhalb von Kavitas OPDS-Routen: Pfad mit Schluessel nach OPDS-Praefix -> Restpfad. Null, wenn es keiner ist. */
function stripKavitaOpdsPath(pathname: string): string | null {
	const index = pathname.search(/\/api\/opds(?=\/|$)/i);
	if (index < 0) return null;
	const rest = pathname.slice(index + ('/api' + '/opds').length); // "", "/", "/<Schlüssel>", "/<Schlüssel>/…"
	const parts = rest.split('/'); // ["", "<Schlüssel>", …]
	const tail = parts.slice(2).join('/');
	return `/${tail}`;
}

/**
 * Löst `href` relativ zur Adresse des Feeds (`feedUrl`, Pfad oder absolute Adresse) auf und schreibt sie auf die
 * Proxy-Route der Quelle um. Das Ergebnis ist ein Pfad mit Query (ohne Herkunft), nie mit Schlüssel.
 */
export function resolveLink(route: SourceRoute, feedUrl: string, href: string): ResolvedLink {
	const prefix = normalizePrefix(route.proxyPrefix);
	let base: URL;
	let url: URL;
	try {
		base = new URL(feedUrl, route.ownOrigin ?? LOCAL);
		url = new URL(href.trim(), base);
	} catch {
		return { ok: false, reason: 'invalid' };
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:') {
		return { ok: false, reason: 'scheme' };
	}
	if (url.username !== '' || url.password !== '') return { ok: false, reason: 'invalid' };
	const own = new Set([base.origin, ...(route.ownOrigin ? [new URL(route.ownOrigin).origin] : [])]);
	if (!own.has(url.origin)) return { ok: false, reason: 'foreign-host' };

	const query = cleanQuery(url.search);
	const { pathname } = url;

	if (route.flavor === 'kavita') {
		const opds = stripKavitaOpdsPath(pathname);
		if (opds !== null) return { ok: true, url: `${prefix}${opds === '/' ? '/' : opds}${query}` };
		// Cover: /api/image/series-cover?… -> /api/Image/series-cover?… (die Weiterleitung unterscheidet Groß- und
		// Kleinschreibung, Kavita nicht).
		const image = /^(?:\/[^/]+)*?\/api\/image\/([A-Za-z0-9-]+)$/i.exec(pathname);
		if (image) return { ok: true, url: `${'/api'}/Image/${image[1]}${query}` };
	}

	if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
		return { ok: true, url: `${pathname}${query}` };
	}
	return { ok: false, reason: 'outside-source' };
}

/** Kürzel für Tests und Anzeige: die Adresse oder undefined, wenn der Link nicht erreichbar ist. */
export function resolvedUrl(result: ResolvedLink): string | undefined {
	return result.ok ? result.url : undefined;
}

/** Enthält die Adresse einen Schlüssel (Parameter apiKey oder das genannte Geheimnis irgendwo)? */
export function leaksKey(url: string, secret?: string): boolean {
	if (/[?&]apikey=/i.test(url)) return true;
	return secret !== undefined && secret !== '' && url.includes(secret);
}

/** Startadresse einer Quelle: die Proxy-Route mit Schrägstrich am Ende. */
export function sourceStartUrl(proxyPrefix: string): string {
	return `${normalizePrefix(proxyPrefix)}/`;
}

/** Gehört die Adresse (Pfad) zur Route dieser Quelle? */
export function isInsideSource(proxyPrefix: string, url: string): boolean {
	const prefix = normalizePrefix(proxyPrefix);
	const path = url.split(/[?#]/, 1)[0] ?? '';
	return path === prefix || path.startsWith(`${prefix}/`);
}
