// Katalogmodell der Oberfläche (T-903, T-905): ein geparster Feed, dessen Adressen aufgelöst und auf die
// Proxy-Route umgeschrieben sind.
//
// Dieses Modell wird zwischengespeichert (catalogCache) und angezeigt. Es enthält nie einen Auth Key: Alle
// Adressen laufen durch resolveLink (links.ts), das Schlüssel-Segmente und apiKey-Parameter entfernt. Der Roh-
// Feed dagegen trägt bei Kavita den Schlüssel in jedem Link und wird deshalb nicht gespeichert.
//
// Reine Funktionen.

import {
	isInsideSource,
	resolveLink,
	sourceStartUrl,
	type SourceRoute,
	type UnreachableReason
} from './links.ts';
import { findLink, type EntryKind, type FeedKind, type OpdsEntry, type OpdsFeed } from './parse.ts';
import { kavitaStreamIds, resolveStream, type KavitaStreamIds, type PseStream } from './pse.ts';

export interface CatalogStream extends PseStream {
	/** Nur bei Kavita: Kennungen aus dem Link (für den Lesestand). */
	kavitaIds: KavitaStreamIds | null;
}

export interface CatalogEntry {
	id: string;
	title: string;
	summary: string;
	authors: string[];
	categories: string[];
	updated: string;
	format: string;
	extent: string;
	kind: EntryKind;
	/** Adresse des Feeds hinter einem Navigationseintrag; null, wenn es keinen gibt oder er nicht erreichbar ist. */
	navUrl: string | null;
	/** Der Eintrag führt zu einem Link, der nicht geladen wird (fremder Host, falsches Schema …). */
	unreachable: UnreachableReason | null;
	coverUrl: string | null;
	stream: CatalogStream | null;
	/** Es gibt mindestens einen Link auf eine ganze Datei (FR-908, noch nicht lesbar). */
	hasFile: boolean;
}

export interface CatalogFeed {
	/** Adresse, unter der der Feed geladen wurde (Proxy-Pfad mit Query, ohne Schlüssel). */
	url: string;
	id: string;
	title: string;
	kind: FeedKind;
	entries: CatalogEntry[];
	nextUrl: string | null;
	prevUrl: string | null;
	/** Adresse der Startseite oder null. */
	startUrl: string | null;
	/** Adresse der OpenSearch-Beschreibung oder null: ohne sie gibt es keine Suche (FR-903). */
	searchUrl: string | null;
	totalResults: number | null;
}

function resolvedOrNull(route: SourceRoute, feedUrl: string, href: string | undefined) {
	if (href === undefined) return { url: null, reason: null } as const;
	const result = resolveLink(route, feedUrl, href);
	return result.ok
		? ({ url: result.url, reason: null } as const)
		: { url: null, reason: result.reason };
}

function toEntry(route: SourceRoute, feedUrl: string, entry: OpdsEntry): CatalogEntry {
	const subsection = findLink(entry.links, 'subsection');
	const nav = resolvedOrNull(route, feedUrl, subsection?.href);
	const image = findLink(entry.links, 'thumbnail') ?? findLink(entry.links, 'image');
	const cover = resolvedOrNull(route, feedUrl, image?.href);

	let stream: CatalogStream | null = null;
	const streamLink = entry.links.find(
		(l) => l.kind === 'stream' && l.pse !== null && l.pse.count > 0
	);
	if (streamLink) {
		const resolved = resolveStream(route, feedUrl, streamLink);
		if (resolved) {
			stream = {
				...resolved,
				kavitaIds: route.flavor === 'kavita' ? kavitaStreamIds(resolved.template) : null
			};
		}
	}
	// Ein Eintrag, dessen Page-Streaming-Link nicht erreichbar ist, gilt nicht als lesbar.
	const kind: EntryKind =
		entry.kind === 'readable' && stream === null
			? entry.links.some((l) => l.kind === 'acquisition')
				? 'file-only'
				: 'info'
			: entry.kind;

	return {
		id: entry.id,
		title: entry.title,
		summary: entry.summary,
		authors: entry.authors,
		categories: entry.categories,
		updated: entry.updated,
		format: entry.format,
		extent: entry.extent,
		kind,
		navUrl: nav.url,
		unreachable: nav.reason ?? (entry.kind === 'readable' && stream === null ? 'invalid' : null),
		coverUrl: cover.url,
		stream,
		hasFile: entry.links.some((l) => l.kind === 'acquisition')
	};
}

/**
 * Einträge mit demselben Page-Streaming-Link erscheinen nur einmal. Kavita setzt vor die Liste einen Eintrag
 * "Continue from …" auf dasselbe Kapitel; der gewöhnliche Eintrag steht danach und gewinnt.
 */
export function dedupeEntries(entries: readonly CatalogEntry[]): CatalogEntry[] {
	const lastIndex = new Map<string, number>();
	entries.forEach((entry, index) => {
		if (entry.stream) lastIndex.set(entry.stream.template, index);
	});
	return entries.filter(
		(entry, index) => !entry.stream || lastIndex.get(entry.stream.template) === index
	);
}

/** Baut das Katalogmodell aus einem geparsten Feed; `feedUrl` ist die Adresse, unter der er geladen wurde. */
export function buildCatalogFeed(route: SourceRoute, feedUrl: string, feed: OpdsFeed): CatalogFeed {
	const url = (kind: 'next' | 'prev' | 'start' | 'search') =>
		resolvedOrNull(route, feedUrl, findLink(feed.links, kind)?.href).url;
	return {
		url: feedUrl,
		id: feed.id,
		title: feed.title,
		kind: feed.kind,
		entries: dedupeEntries(feed.entries.map((entry) => toEntry(route, feedUrl, entry))),
		nextUrl: url('next'),
		prevUrl: url('prev'),
		startUrl: url('start'),
		searchUrl: url('search'),
		totalResults: feed.totalResults
	};
}

/**
 * Feed-Adresse aus der Adresszeile der App (?u=…): nur Pfade unter der Proxy-Route der Quelle, sonst die
 * Startadresse. So lässt sich über die Katalogseite keine andere Adresse der App abrufen.
 */
export function safeFeedUrl(proxyPrefix: string, candidate: string | null): string {
	const start = sourceStartUrl(proxyPrefix);
	if (!candidate || !candidate.startsWith('/') || candidate.startsWith('//')) return start;
	if (candidate.includes('\\') || [...candidate].some((c) => c.charCodeAt(0) < 32)) return start;
	return isInsideSource(proxyPrefix, candidate) ? candidate : start;
}

/** Fügt die nachgeladene Seite an (rel=next): Einträge doppelter Streaming-Links entfallen. */
export function appendFeed(base: CatalogFeed, more: CatalogFeed): CatalogFeed {
	return {
		...base,
		entries: dedupeEntries([...base.entries, ...more.entries]),
		nextUrl: more.nextUrl,
		totalResults: more.totalResults ?? base.totalResults
	};
}

/** Wird die Zwischenspeicherung gelesen: ein beschädigter Eintrag ergibt undefined statt eines Fehlers. */
export function parseCachedFeed(json: string): CatalogFeed | undefined {
	try {
		const value: unknown = JSON.parse(json);
		if (typeof value !== 'object' || value === null) return undefined;
		const feed = value as Partial<CatalogFeed>;
		if (typeof feed.url !== 'string' || !Array.isArray(feed.entries)) return undefined;
		return feed as CatalogFeed;
	} catch {
		return undefined;
	}
}
