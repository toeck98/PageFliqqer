// EPUB-Ressourcen: erfassen, auf lokale Verweise umschreiben, beim Anzeigen durch Blob-URLs
// ersetzen (T-502, D-08, FR-501, FR-506; Format siehe docs/adr/D-08-epub.md).
//
// Kavitas book-page-HTML verweist auf Ressourcen mit
//   //<Host>/api/book/<chapterId>/book-resources?apiKey=<Image-only-Schlüssel>&file=<Name>
// in src/href (auch xlink:href) und in url(...) innerhalb von <style> und style-Attributen. Beim
// Speichern und vor dem Anzeigen werden diese Adressen zu `epub-res:<kodierter Name>`: Host und
// eingebetteter Schlüssel verschwinden (Pflicht, D-08). Alles Weitere sind reine Funktionen.

import { transformHtml } from './html-scan.ts';
import { mapCssUrls, scrubCssUrls, unescapeCss } from './css.ts';

/** Schema der lokalen Verweise im gespeicherten HTML. */
export const LOCAL_SCHEME = 'epub-res:';

/** Attribute, deren Wert eine Adresse ist und die Ressourcen tragen können. */
const RESOURCE_ATTRS = new Set(['src', 'href', 'xlink:href']);

/** Zeichen, die encodeURIComponent stehen lässt, in HTML/CSS aber Ärger machen können. */
const extraEncode = (s: string) =>
	s.replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** Lokaler Verweis auf eine Ressource, z. B. `epub-res:OEBPS%2Fbilder%2Fa.png`. */
export function localRef(file: string): string {
	return `${LOCAL_SCHEME}${extraEncode(encodeURIComponent(file))}`;
}

/** Name der Ressource aus einem lokalen Verweis, sonst null. */
export function fileOfLocalRef(ref: string): string | null {
	const clean = ref.trim();
	if (clean.slice(0, LOCAL_SCHEME.length).toLowerCase() !== LOCAL_SCHEME) return null;
	try {
		const file = decodeURIComponent(clean.slice(LOCAL_SCHEME.length));
		return file === '' ? null : file;
	} catch {
		return null;
	}
}

/** Erkennt den lokalen Verweis in beliebigem Text (Attribute, CSS). */
const LOCAL_REF_IN_TEXT = /epub-res:[A-Za-z0-9%._~-]+/gi;

const BOOK_RESOURCE_PATH = /^\/api\/book\/(\d+)\/book-resources\/?$/i;
const PLACEHOLDER_BASE = 'https://placeholder.invalid';

/** Ob die Adresse einen eingebetteten Schlüssel trägt (Parameter apiKey, ohne Beachtung der Schreibweise). */
function hasApiKey(url: URL): boolean {
	for (const name of url.searchParams.keys()) if (name.toLowerCase() === 'apikey') return true;
	return false;
}

function parseUrl(raw: string): URL | null {
	try {
		return new URL(raw.trim(), PLACEHOLDER_BASE);
	} catch {
		return null;
	}
}

export type ParsedResourceUrl =
	/** Ressource dieses Buchs: Dateiname laut Parameter `file`. */
	| { kind: 'resource'; file: string }
	/** Adresse mit eingebettetem Schlüssel, die keine Ressource dieses Buchs ist: verwerfen. */
	| { kind: 'foreign-key' }
	/** Alles andere. */
	| { kind: 'other' };

/**
 * Ordnet eine Adresse aus dem HTML ein. Host und Schema (auch protokollrelativ `//host/...`) spielen
 * keine Rolle: Wir laden Ressourcen nie von dort, sondern über die Quelle mit dem Dateinamen.
 */
export function classifyResourceUrl(raw: string, chapterId: string): ParsedResourceUrl {
	if (fileOfLocalRef(raw) !== null) return { kind: 'other' };
	const url = parseUrl(raw);
	if (!url) return { kind: 'other' };
	const match = BOOK_RESOURCE_PATH.exec(url.pathname);
	const file = url.searchParams.get('file');
	if (match && match[1] === chapterId && file) return { kind: 'resource', file };
	// Schlüssel nie weiterreichen, auch nicht in Adressen, die wir nicht verstehen.
	if (hasApiKey(url)) return { kind: 'foreign-key' };
	return { kind: 'other' };
}

/** Ergebnis von localizeBookHtml. */
export interface LocalizedHtml {
	/** HTML ohne Host und Schlüssel; Ressourcen verweisen auf `epub-res:`. Sonst unbereinigt. */
	html: string;
	/** Namen der referenzierten Ressourcen, ohne Doppelte, in Reihenfolge des Auftretens. */
	files: string[];
}

/**
 * Schreibt die Ressourcen-URLs eines book-page-HTMLs auf lokale Verweise um und sammelt die Namen.
 * Idempotent: bereits umgeschriebenes HTML bleibt unverändert und liefert dieselbe Liste.
 * `chapterId` ist die Kennung des Kapitels in der Quelle (bei Kavita die Zahl).
 */
export function localizeBookHtml(html: string, chapterId: string): LocalizedHtml {
	const files = new Set<string>();

	const rewriteUrl = (value: string): string | null | undefined => {
		const local = fileOfLocalRef(value);
		if (local !== null) {
			files.add(local);
			return undefined;
		}
		const parsed = classifyResourceUrl(value, chapterId);
		if (parsed.kind === 'resource') {
			files.add(parsed.file);
			return localRef(parsed.file);
		}
		return parsed.kind === 'foreign-key' ? null : undefined;
	};

	const rewriteCss = (css: string): string => {
		const out = mapCssUrls(css, (url) => {
			const result = rewriteUrl(url);
			if (result === undefined) return null;
			// localRef enthält nur [A-Za-z0-9%._~-]: ohne Anführungszeichen sicher (auch im style-Attribut).
			return result === null ? 'none' : `url(${result})`;
		});
		// Netz gegen Verschleierung (u\72l(...), Kommentare): Bleibt irgendwo ein eingebetteter Schlüssel
		// stehen, wird der ganze CSS-Text verworfen, statt den Schlüssel zu speichern (D-08, fail closed).
		return /apikey\s*=/i.test(unescapeCss(out)) ? '' : out;
	};

	const out = transformHtml(html, {
		attr(_tag, name, value) {
			if (RESOURCE_ATTRS.has(name)) return rewriteUrl(value);
			if (name === 'style') {
				const css = rewriteCss(value);
				return css === value ? undefined : css;
			}
			return undefined;
		},
		style: rewriteCss
	});
	return { html: out, files: [...files] };
}

/** Alle lokalen Verweise in einem Text (HTML oder CSS): Namen ohne Doppelte, in Reihenfolge. */
export function collectLocalRefs(text: string): string[] {
	const files = new Set<string>();
	for (const match of text.matchAll(LOCAL_REF_IN_TEXT)) {
		const file = fileOfLocalRef(match[0]);
		if (file !== null) files.add(file);
	}
	return [...files];
}

/**
 * Ersetzt jeden lokalen Verweis durch das Ergebnis von `resolve` (Blob-URL). Liefert `resolve` null,
 * wird der Verweis durch `about:blank` ersetzt (kein Netzzugriff).
 */
export function replaceLocalRefs(text: string, resolve: (file: string) => string | null): string {
	return text.replace(LOCAL_REF_IN_TEXT, (token) => {
		const file = fileOfLocalRef(token);
		return (file === null ? null : resolve(file)) ?? 'about:blank';
	});
}

/** Erlaubte Ziele in Ressourcenpositionen (src, url(...)): lokale Verweise, Fragmente, data:-Rasterbilder und -Schriften. */
const SAFE_DATA =
	/^data:(?:image\/(?:png|jpe?g|gif|webp|avif|bmp)|font\/[a-z0-9.+-]+|application\/(?:font-woff2?|x-font-[a-z0-9-]+|vnd\.ms-fontobject));base64,[a-z0-9+/=\s]*$/i;

/**
 * Entfernt Leerraum und Steuerzeichen aus einer Adresse, wie es Browser beim Lesen des Schemas tun
 * ("java\tscript:" ist javascript:). Nur zum Prüfen; die Adresse selbst bleibt unverändert.
 */
export function squashUrl(raw: string): string {
	let out = '';
	for (const char of raw) {
		const code = char.codePointAt(0) ?? 0;
		if (code <= 0x20 || (code >= 0x7f && code <= 0x9f)) continue;
		out += char;
	}
	return out;
}

export function isAllowedResourceTarget(raw: string): boolean {
	const clean = squashUrl(raw);
	return (
		clean.slice(0, LOCAL_SCHEME.length).toLowerCase() === LOCAL_SCHEME ||
		clean.startsWith('#') ||
		SAFE_DATA.test(clean)
	);
}

/** CSS (<style>, style-Attribut) auf erlaubte Ziele beschränken; siehe scrubCssUrls. */
export const scrubCss = (css: string): string => scrubCssUrls(css, isAllowedResourceTarget);

// ---- Hash, Typ ------------------------------------------------------------------------------

/** SHA-1 des Ressourcennamens als Hexzeichenkette (opfs_layout: epub/res/{hash}). */
export async function resourceHash(file: string): Promise<string> {
	const digest = await globalThis.crypto.subtle.digest('SHA-1', new TextEncoder().encode(file));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const MIME_BY_EXTENSION: Record<string, string> = {
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	gif: 'image/gif',
	webp: 'image/webp',
	avif: 'image/avif',
	bmp: 'image/bmp',
	svg: 'image/svg+xml',
	css: 'text/css',
	woff: 'font/woff',
	woff2: 'font/woff2',
	ttf: 'font/ttf',
	otf: 'font/otf',
	eot: 'application/vnd.ms-fontobject'
};

/** Typ nach Dateiendung, wenn die Quelle keinen liefert. */
export function guessMime(file: string): string {
	const ext = /\.([a-z0-9]+)$/i.exec(file)?.[1]?.toLowerCase();
	return (ext && MIME_BY_EXTENSION[ext]) || 'application/octet-stream';
}

// ---- Blob-URLs ------------------------------------------------------------------------------

export interface ObjectUrlApi {
	createObjectURL(blob: Blob): string;
	revokeObjectURL(url: string): void;
}

/**
 * Hält die Blob-URLs einer angezeigten Buchseite, damit sie beim Seitenwechsel gesammelt widerrufen
 * werden (D-10: begrenztes Fenster). Nach revokeAll erzeugt add() nichts mehr.
 */
export interface BlobUrlScope {
	/** Erzeugt eine URL; null, wenn der Bereich schon freigegeben ist. */
	add(blob: Blob): string | null;
	revokeAll(): void;
	readonly size: number;
	readonly released: boolean;
}

export function createBlobUrlScope(api: ObjectUrlApi): BlobUrlScope {
	const urls = new Set<string>();
	let released = false;
	return {
		add(blob) {
			if (released) return null;
			const url = api.createObjectURL(blob);
			urls.add(url);
			return url;
		},
		revokeAll() {
			released = true;
			for (const url of urls) api.revokeObjectURL(url);
			urls.clear();
		},
		get size() {
			return urls.size;
		},
		get released() {
			return released;
		}
	};
}
