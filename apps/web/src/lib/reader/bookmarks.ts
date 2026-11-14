// Lesezeichen (T-603, FR-605): Seiten eines Kapitels als Lesezeichen in Kavita speichern.
//
// Lokal liegt je Kapitel eine Liste der Seiten (Tabelle settings, Schlüssel "bookmarks.<Kapitel>"); sie
// ist der Stand, den der Reader anzeigt, auch ohne Netz. Setzen und Entfernen reiht einen Eintrag
// 'bookmark' beziehungsweise 'unbookmark' in die Outbox ein; die Sync-Engine sendet ihn (A-25, A-26).
// Setzt jemand ein Lesezeichen und nimmt es vor dem Abgleich wieder weg, heben sich beide Einträge auf.

import { isAbortError } from '#lib/sources/errors.ts';
import type { ContentKey } from '#lib/sources/keys.ts';
import type { BookmarkRef, ContentSource } from '#lib/sources/types.ts';
import type { Repos } from '#lib/storage/repos/index.ts';
import type { OutboxRecord } from '#lib/storage/schema.ts';
import { isBookmarkPayload } from '#lib/sync/actions.ts';

export const BOOKMARK_KEY_PREFIX = 'bookmarks.';

export const bookmarksKey = (chapterKey: ContentKey): string =>
	`${BOOKMARK_KEY_PREFIX}${chapterKey}`;

type BookmarkRepos = Pick<Repos, 'settings' | 'outbox'>;

const toPages = (raw: unknown): number[] =>
	Array.isArray(raw)
		? [...new Set(raw.filter((v): v is number => Number.isInteger(v) && v >= 0))].sort(
				(a, b) => a - b
			)
		: [];

/** Lesezeichen eines Kapitels aus dem lokalen Stand (aufsteigend). */
export async function localBookmarks(
	repos: Pick<Repos, 'settings'>,
	chapterKey: ContentKey
): Promise<number[]> {
	return toPages(await repos.settings.get(bookmarksKey(chapterKey)));
}

async function writeLocal(
	repos: Pick<Repos, 'settings'>,
	chapterKey: ContentKey,
	pages: number[]
): Promise<void> {
	if (pages.length === 0) await repos.settings.remove(bookmarksKey(chapterKey));
	else await repos.settings.set(bookmarksKey(chapterKey), toPages(pages));
}

/** Offene Lesezeichen-Einträge einer Seite eines Kapitels. */
async function pendingFor(
	repos: Pick<Repos, 'outbox'>,
	chapterKey: ContentKey,
	page: number
): Promise<OutboxRecord[]> {
	return (await repos.outbox.byChapter(chapterKey)).filter(
		(entry) =>
			(entry.kind === 'bookmark' || entry.kind === 'unbookmark') &&
			isBookmarkPayload(entry.payload) &&
			entry.payload.page === page
	);
}

export type BookmarkChange = 'added' | 'removed' | 'unchanged';

/**
 * Setzt oder entfernt ein Lesezeichen. Der lokale Stand ändert sich sofort. Für die Quelle entsteht ein
 * Eintrag in der Outbox; nur wenn dort noch das Gegenteil wartet, wird dieser stattdessen entfernt.
 */
export async function setBookmark(
	repos: BookmarkRepos,
	ref: BookmarkRef,
	on: boolean,
	now: number = Date.now()
): Promise<BookmarkChange> {
	const pages = await localBookmarks(repos, ref.chapterKey);
	if (pages.includes(ref.page) === on) return 'unchanged';
	await writeLocal(
		repos,
		ref.chapterKey,
		on ? [...pages, ref.page] : pages.filter((p) => p !== ref.page)
	);

	const opposite = (await pendingFor(repos, ref.chapterKey, ref.page)).filter(
		(entry) => entry.kind === (on ? 'unbookmark' : 'bookmark')
	);
	if (opposite.length > 0) {
		for (const entry of opposite) if (entry.id !== undefined) await repos.outbox.remove(entry.id);
	} else {
		await repos.outbox.add(
			{ kind: on ? 'bookmark' : 'unbookmark', chapterId: ref.chapterKey, payload: { ...ref } },
			now
		);
	}
	return on ? 'added' : 'removed';
}

/** Schaltet das Lesezeichen der Seite um; gibt zurück, ob es danach gesetzt ist. */
export async function toggleBookmark(
	repos: BookmarkRepos,
	ref: BookmarkRef,
	now: number = Date.now()
): Promise<boolean> {
	const isSet = (await localBookmarks(repos, ref.chapterKey)).includes(ref.page);
	await setBookmark(repos, ref, !isSet, now);
	return !isSet;
}

/**
 * Stand der Quelle mit den noch nicht gesendeten Änderungen verrechnen (reine Funktion): Offene
 * 'bookmark'-Einträge zählen als gesetzt, offene 'unbookmark'-Einträge als entfernt.
 */
export function mergeBookmarks(
	serverPages: readonly number[],
	pending: readonly { kind: 'bookmark' | 'unbookmark'; page: number }[]
): number[] {
	const pages = new Set(serverPages);
	for (const entry of pending) {
		if (entry.kind === 'bookmark') pages.add(entry.page);
		else pages.delete(entry.page);
	}
	return [...pages].sort((a, b) => a - b);
}

export interface RefreshDeps {
	repos: BookmarkRepos;
	source: Pick<ContentSource, 'capabilities' | 'chapterBookmarks'> | undefined;
	isOnline(): boolean;
}

/**
 * Holt die Lesezeichen des Kapitels von der Quelle (A-27) und gleicht den lokalen Stand ab. Ohne Netz oder
 * bei einem Fehler bleibt der lokale Stand. Gibt die gültige Liste zurück.
 */
export async function refreshBookmarks(
	deps: RefreshDeps,
	chapterKey: ContentKey,
	signal?: AbortSignal
): Promise<number[]> {
	const { repos, source } = deps;
	if (!source?.capabilities.bookmarks || !source.chapterBookmarks || !deps.isOnline()) {
		return localBookmarks(repos, chapterKey);
	}
	try {
		const remote = await source.chapterBookmarks(chapterKey, { signal });
		const pending = (await repos.outbox.byChapter(chapterKey)).flatMap((entry) =>
			(entry.kind === 'bookmark' || entry.kind === 'unbookmark') && isBookmarkPayload(entry.payload)
				? [{ kind: entry.kind, page: entry.payload.page }]
				: []
		);
		const merged = mergeBookmarks(
			remote.map((b) => b.page),
			pending
		);
		await writeLocal(repos, chapterKey, merged);
		return merged;
	} catch (error) {
		if (isAbortError(error)) throw error;
		return localBookmarks(repos, chapterKey);
	}
}

/** "Seite 12" für die Liste; die Seite ist nullbasiert gespeichert. */
export const displayPage = (page: number): number => page + 1;
