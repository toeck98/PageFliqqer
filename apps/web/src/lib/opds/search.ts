// Suche über OpenSearch (T-905, FR-903). Reine Funktionen.
//
// Der Feed verweist mit rel="search" auf eine OpenSearch-Beschreibung; sie nennt eine Adressvorlage mit
// {searchTerms}. Ohne diesen Link gibt es für die Quelle keine Suche, das Suchfeld bleibt ausgeblendet.
// Die ausgefüllte Adresse wird wie jede Feed-Adresse aufgelöst und auf die Proxy-Route umgeschrieben (kein
// fremder Host, kein Schlüssel).

import { resolveLink, type SourceRoute } from './links.ts';
import { parseSearchDescription, type SearchDescription } from './parse.ts';

/** Darf die Quelle durchsucht werden? Nur mit einem erreichbaren Beschreibungs-Link. */
export function hasSearch(feed: { searchUrl: string | null }): boolean {
	return feed.searchUrl !== null;
}

/**
 * Setzt den Suchbegriff in die Vorlage ein: kodiert mit encodeURIComponent, Leerzeichen als %20. Weitere
 * OpenSearch-Parameter ({startPage?} u. ä.) werden entfernt; "?" hinter dem Namen markiert sie als optional.
 */
export function fillSearchTemplate(template: string, query: string): string {
	const terms = encodeURIComponent(query.trim());
	return template
		.replaceAll('{searchTerms}', terms)
		.replace(/[?&][^=&?{}]+=\{[^}]+\?\}/g, '')
		.replace(/\{[^}]+\?\}/g, '')
		.replace(/\?&/, '?')
		.replace(/[?&]$/, '');
}

export type SearchTarget =
	{ ok: true; url: string } | { ok: false; reason: 'empty' | 'unreachable' | 'no-template' };

/**
 * Adresse der Ergebnisliste für `query`. `descriptionUrl` ist die Adresse, von der die Beschreibung geladen
 * wurde; relative Vorlagen gelten relativ dazu.
 */
export function searchTarget(
	route: SourceRoute,
	descriptionUrl: string,
	description: SearchDescription | null,
	query: string
): SearchTarget {
	if (query.trim() === '') return { ok: false, reason: 'empty' };
	if (!description) return { ok: false, reason: 'no-template' };
	const filled = fillSearchTemplate(description.template, query);
	const resolved = resolveLink(route, descriptionUrl, filled);
	return resolved.ok ? { ok: true, url: resolved.url } : { ok: false, reason: 'unreachable' };
}

/** Liest die Beschreibung; null, wenn keine brauchbare Vorlage darin steht oder der Text kein OpenSearch ist. */
export function readSearchDescription(xml: string): SearchDescription | null {
	try {
		return parseSearchDescription(xml);
	} catch {
		return null;
	}
}
