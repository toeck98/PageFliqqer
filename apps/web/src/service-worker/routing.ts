// Entscheidung des Service Workers pro Anfrage (T-102, D-04). Rein und ohne Worker-Umgebung testbar.
//
// Der Service Worker cacht ausschließlich die Build-Dateien der App-Shell. Er beantwortet Navigationen
// offline mit der Fallback-Seite und lässt alles andere unberührt, insbesondere /api/ (nie im Cache).

/** Pfade, die der Service Worker nie anfasst: Anfragen gehen immer direkt ans Netz. */
export const BYPASS_PREFIXES = ['/api/', '/translate/', '/opds/'] as const;

export type RequestAction =
	/** Nicht abfangen; der Browser behandelt die Anfrage wie ohne Service Worker. */
	| 'ignore'
	/** Datei der App-Shell: aus dem Cache dieser Version. */
	| 'shell'
	/** Seitenaufruf: die Fallback-Seite derselben Version. */
	| 'navigate';

export interface RequestFacts {
	method: string;
	url: URL;
	/** Origin der App (self.location.origin). */
	origin: string;
	/** Request.mode ("navigate" bei Seitenaufrufen). */
	mode: string;
}

export function isBypassPath(pathname: string): boolean {
	const lower = pathname.toLowerCase();
	// Groß-/Kleinschreibung egal: auch /API/ oder /Api/ dürfen nie in den Cache geraten.
	return BYPASS_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

export function classifyRequest(
	request: RequestFacts,
	shellPaths: ReadonlySet<string>
): RequestAction {
	if (request.method !== 'GET') return 'ignore';
	if (request.url.origin !== request.origin) return 'ignore';
	if (isBypassPath(request.url.pathname)) return 'ignore';
	if (shellPaths.has(request.url.pathname)) return 'shell';
	if (request.mode === 'navigate') return 'navigate';
	return 'ignore';
}

/** Cache-Namen der App-Shell beginnen mit diesem Präfix; ältere Versionen werden beim Aktivieren gelöscht. */
export const CACHE_PREFIX = 'shell-';

export function cacheName(version: string): string {
	return `${CACHE_PREFIX}${version}`;
}

/** Welche Caches sind veraltet (gleiches Präfix, andere Version)? Fremde Caches bleiben unberührt. */
export function staleCaches(existing: readonly string[], current: string): string[] {
	return existing.filter((name) => name.startsWith(CACHE_PREFIX) && name !== current);
}
