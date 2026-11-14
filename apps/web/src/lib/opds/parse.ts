// OPDS-1.2-Parser (T-903, FR-902, FR-903): Atom-XML in ein internes Katalogmodell.
//
// Reine Funktionen ohne DOM und ohne Netz. Der Parser liest, was in einem Feed steht, und klassifiziert die
// Links; er schreibt keine Adressen um (das erledigt links.ts) und kennt keine Quelle. Texte (Titel,
// Zusammenfassungen, Autoren) bleiben reiner Text; die Oberfläche setzt sie nie als HTML ein (plan.yaml:
// security_notes).
//
// Form der Feeds: OPDS 1.2 und OPDS-PSE 1.2; Kavitas Ausprägung steht in docs/spikes/T-901-opds.md.

import {
	XmlParseError,
	attr,
	childNamed,
	childrenNamed,
	parseXml,
	type XmlElement
} from './xml.ts';

export const ATOM_NS = 'http://www.w3.org/2005/Atom';
export const PSE_NS = 'http://vaemendis.net/opds-pse/ns';
export const OPENSEARCH_NS = 'http://a9.com/-/spec/opensearch/1.1/';
export const DC_TERMS_NS = 'http://purl.org/dc/terms/';

export const REL_STREAM = 'http://vaemendis.net/opds-pse/stream';
export const REL_IMAGE = 'http://opds-spec.org/image';
export const REL_THUMBNAIL = 'http://opds-spec.org/image/thumbnail';
export const REL_ACQUISITION = 'http://opds-spec.org/acquisition';
export const REL_PROGRESSION = 'http://opds-spec.org/progression';

export class OpdsParseError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'OpdsParseError';
	}
}

export type LinkKind =
	| 'self'
	| 'start'
	| 'next'
	| 'prev'
	| 'search'
	| 'subsection'
	| 'image'
	| 'thumbnail'
	| 'stream'
	| 'acquisition'
	| 'progression'
	| 'other';

/** Angaben der Page Streaming Extension am Link (pse:count, pse:lastRead, pse:lastReadDate). */
export interface PseInfo {
	/** Seitenzahl; 0, wenn der Server sie nicht angibt. */
	count: number;
	/** Wert von pse:lastRead unverändert (die Zählweise hängt vom Server ab, siehe pse.ts); null ohne Angabe. */
	lastRead: number | null;
	lastReadDate: string | null;
}

export interface OpdsLink {
	/** Beziehung unverändert. */
	rel: string;
	kind: LinkKind;
	type: string;
	/** Adresse, wie sie im Feed steht (nur Entitäten aufgelöst); kann relativ oder eine Vorlage sein. */
	href: string;
	title: string;
	pse: PseInfo | null;
}

export type EntryKind =
	/** Führt zu einem weiteren Feed. */
	| 'navigation'
	/** Hat einen Page-Streaming-Link: im Bild-Reader lesbar. */
	| 'readable'
	/** Nur ganze Datei(en), kein Page Streaming (FR-908, noch nicht lesbar). */
	| 'file-only'
	/** Enthält nichts, was sich öffnen ließe. */
	| 'info';

export interface OpdsEntry {
	id: string;
	title: string;
	summary: string;
	authors: string[];
	categories: string[];
	updated: string;
	/** Dateiformat laut dcterms:format (z. B. "Archive", "Epub"), leer ohne Angabe. */
	format: string;
	/** Dateigröße als Text laut dcterms:extent. */
	extent: string;
	links: OpdsLink[];
	kind: EntryKind;
}

export type FeedKind = 'navigation' | 'acquisition';

export interface OpdsFeed {
	id: string;
	title: string;
	updated: string;
	/** Aus dem Link-Typ (kind=navigation|acquisition) oder, ohne Angabe, aus den Einträgen abgeleitet. */
	kind: FeedKind;
	links: OpdsLink[];
	entries: OpdsEntry[];
	totalResults: number | null;
	itemsPerPage: number | null;
	startIndex: number | null;
}

// ---- Links --------------------------------------------------------------------------------------

export function linkKindOf(rel: string): LinkKind {
	const value = rel.trim();
	switch (value) {
		case 'self':
			return 'self';
		case 'start':
			return 'start';
		case 'next':
			return 'next';
		case 'prev':
		case 'previous':
			return 'prev';
		case 'search':
			return 'search';
		case 'subsection':
		case 'http://opds-spec.org/sort/new':
		case 'http://opds-spec.org/sort/popular':
		case 'http://opds-spec.org/featured':
		case 'http://opds-spec.org/recommended':
			return 'subsection';
		case REL_IMAGE:
			return 'image';
		case REL_THUMBNAIL:
			return 'thumbnail';
		case REL_STREAM:
			return 'stream';
		case REL_PROGRESSION:
			return 'progression';
		default:
			// "…/acquisition" und Unterarten ("…/acquisition/open-access", "…/acquisition/buy", …).
			return value === REL_ACQUISITION || value.startsWith(`${REL_ACQUISITION}/`)
				? 'acquisition'
				: 'other';
	}
}

/** Ganzzahl aus einem Attribut; null bei fehlendem oder unlesbarem Wert. */
function intAttr(element: XmlElement, name: string, ns: string): number | null {
	const raw = attr(element, name, ns);
	if (raw === undefined || !/^-?\d+$/.test(raw.trim())) return null;
	return Number(raw.trim());
}

/**
 * Adressen aus Feeds können einen Rest an Entitäten tragen: Kavita setzt in Paginierungs-Links ein
 * wörtliches "&amp;" ein, das der XML-Serialisierer ein zweites Mal maskiert; nach dem Lesen bleibt "&amp;".
 */
export function decodeHref(href: string): string {
	return href.trim().replace(/&amp;/gi, '&');
}

function parseLink(element: XmlElement): OpdsLink | null {
	const rel = attr(element, 'rel') ?? '';
	const href = attr(element, 'href');
	// Ohne Adresse ist ein Link nutzlos; ohne rel gilt "alternate" (RFC 4287), das wir nicht brauchen.
	if (href === undefined || href.trim() === '') return null;
	const kind = linkKindOf(rel);
	const count = intAttr(element, 'count', PSE_NS);
	const lastRead = intAttr(element, 'lastRead', PSE_NS);
	const lastReadDate = attr(element, 'lastReadDate', PSE_NS) ?? null;
	const hasPse = count !== null || lastRead !== null || lastReadDate !== null;
	return {
		rel,
		kind,
		type: attr(element, 'type') ?? '',
		href: decodeHref(href),
		title: attr(element, 'title') ?? '',
		pse: hasPse
			? {
					count: Math.max(0, count ?? 0),
					// Negative Werte ("-1 = unbekannt") gelten als fehlend.
					lastRead: lastRead !== null && lastRead >= 0 ? lastRead : null,
					lastReadDate
				}
			: null
	};
}

function parseLinks(parent: XmlElement): OpdsLink[] {
	const links: OpdsLink[] = [];
	for (const element of childrenNamed(parent, 'link', ATOM_NS)) {
		const link = parseLink(element);
		if (link) links.push(link);
	}
	return links;
}

/** Der erste Link dieser Art. */
export function findLink(links: readonly OpdsLink[], kind: LinkKind): OpdsLink | undefined {
	return links.find((l) => l.kind === kind);
}

/** Der Page-Streaming-Link mit Seitenzahl (ohne Seitenzahl ist er nicht lesbar). */
export function streamLink(links: readonly OpdsLink[]): OpdsLink | undefined {
	return links.find((l) => l.kind === 'stream' && l.pse !== null && l.pse.count > 0);
}

// ---- Einträge und Feeds -------------------------------------------------------------------------

const text = (parent: XmlElement, name: string, ns: string = ATOM_NS): string =>
	childNamed(parent, name, ns)?.text ?? '';

export function classifyEntry(links: readonly OpdsLink[]): EntryKind {
	if (streamLink(links)) return 'readable';
	if (links.some((l) => l.kind === 'subsection')) return 'navigation';
	if (links.some((l) => l.kind === 'acquisition')) return 'file-only';
	return 'info';
}

function parseEntry(element: XmlElement): OpdsEntry {
	const links = parseLinks(element);
	return {
		id: text(element, 'id'),
		title: text(element, 'title'),
		// <summary> bevorzugt, sonst <content> (Text); beides bleibt Text.
		summary: text(element, 'summary') || text(element, 'content'),
		authors: childrenNamed(element, 'author', ATOM_NS)
			.map((a) => text(a, 'name'))
			.filter((name) => name !== ''),
		categories: childrenNamed(element, 'category', ATOM_NS)
			.map((c) => attr(c, 'label') ?? attr(c, 'term') ?? '')
			.filter((label) => label !== ''),
		updated: text(element, 'updated'),
		// Kavita schreibt dcterms:format in einen Namensraum ".../terms/format"; beide Formen gelten.
		format:
			element.children.find((c) => c.name === 'format' && c.ns.startsWith(DC_TERMS_NS))?.text ?? '',
		extent: text(element, 'extent', DC_TERMS_NS),
		links,
		kind: classifyEntry(links)
	};
}

function intText(parent: XmlElement, name: string): number | null {
	const raw = childNamed(parent, name, OPENSEARCH_NS)?.text ?? '';
	return /^\d+$/.test(raw) ? Number(raw) : null;
}

function feedKindOf(links: readonly OpdsLink[], entries: readonly OpdsEntry[]): FeedKind {
	const self = findLink(links, 'self');
	if (self && /kind=acquisition/i.test(self.type)) return 'acquisition';
	if (self && /kind=navigation/i.test(self.type)) return 'navigation';
	return entries.some((e) => e.kind === 'readable' || e.kind === 'file-only')
		? 'acquisition'
		: 'navigation';
}

/** Liest einen OPDS-1.2-Feed. Wirft OpdsParseError, wenn der Text kein Atom-Feed ist. */
export function parseFeed(xml: string): OpdsFeed {
	let root: XmlElement;
	try {
		root = parseXml(xml);
	} catch (error) {
		if (error instanceof XmlParseError) throw new OpdsParseError(error.message);
		throw error;
	}
	if (root.name !== 'feed' || root.ns !== ATOM_NS) {
		throw new OpdsParseError('Kein Atom-Feed (Wurzelelement ist nicht atom:feed)');
	}
	const links = parseLinks(root);
	const entries = childrenNamed(root, 'entry', ATOM_NS).map(parseEntry);
	return {
		id: text(root, 'id'),
		title: text(root, 'title'),
		updated: text(root, 'updated'),
		kind: feedKindOf(links, entries),
		links,
		entries,
		totalResults: intText(root, 'totalResults'),
		itemsPerPage: intText(root, 'itemsPerPage'),
		startIndex: intText(root, 'startIndex')
	};
}

// ---- OpenSearch ---------------------------------------------------------------------------------

export interface SearchDescription {
	/** Adressvorlage mit {searchTerms}, unverändert (relativ oder absolut). */
	template: string;
	/** Typ des Ergebnis-Feeds laut Beschreibung. */
	type: string;
}

/**
 * Liest eine OpenSearch-Beschreibung und nimmt die Vorlage für Atom-Ergebnisse. Gibt null zurück, wenn
 * keine brauchbare Vorlage (mit {searchTerms}) darin steht.
 */
export function parseSearchDescription(xml: string): SearchDescription | null {
	let root: XmlElement;
	try {
		root = parseXml(xml);
	} catch (error) {
		if (error instanceof XmlParseError) throw new OpdsParseError(error.message);
		throw error;
	}
	if (root.name !== 'OpenSearchDescription') {
		throw new OpdsParseError('Keine OpenSearch-Beschreibung');
	}
	const urls = childrenNamed(root, 'Url').filter((url) =>
		(attr(url, 'template') ?? '').includes('{searchTerms}')
	);
	// Atom-Ergebnisse bevorzugen (Typ enthält "atom+xml"), sonst die erste Vorlage mit rel=results.
	const chosen =
		urls.find((url) => /atom\+xml/i.test(attr(url, 'type') ?? '')) ??
		urls.find((url) => (attr(url, 'rel') ?? 'results') === 'results');
	const template = chosen ? attr(chosen, 'template') : undefined;
	if (!chosen || !template) return null;
	return { template: decodeHref(template), type: attr(chosen, 'type') ?? '' };
}
