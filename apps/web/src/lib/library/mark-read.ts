// Gelesen-Status ändern (T-606, FR-611): Kapitel, Bände und Serien als gelesen oder ungelesen markieren.
//
// Die Markierung wirkt sofort lokal (Anzeige, Lesestand, Leselisten) und geht als Eintrag 'mark-read' in
// die Outbox; die Sync-Engine sendet sie an die Quelle (A-24, A-53 bis A-57), auch erst später ohne Netz.
// Ein neuer Eintrag ersetzt ältere, die nur Kapitel betreffen, die er selbst abdeckt.

import type { ContentKey } from '#lib/sources/keys.ts';
import type { MarkReadRequest } from '#lib/sources/types.ts';
import type { Repos } from '#lib/storage/repos/index.ts';
import type { ChapterRecord, ProgressRecord } from '#lib/storage/schema.ts';
import { isMarkReadPayload, type MarkReadPayload } from '#lib/sync/actions.ts';

export type MarkReadRepos = Pick<
	Repos,
	'chapters' | 'volumes' | 'series' | 'progress' | 'outbox' | 'readingLists'
>;

/** Die lokal bekannten Kapitel, die eine Markierung betrifft. */
export async function chaptersFor(
	repos: Pick<Repos, 'chapters'>,
	request: Pick<MarkReadRequest, 'scope' | 'key'>
): Promise<ChapterRecord[]> {
	switch (request.scope) {
		case 'chapter': {
			const chapter = await repos.chapters.get(request.key);
			return chapter ? [chapter] : [];
		}
		case 'volume':
			return repos.chapters.byVolume(request.key);
		case 'series':
			return repos.chapters.bySeries(request.key);
	}
}

/**
 * Schreibt die Markierung in den lokalen Spiegel: gelesene Seiten der Kapitel, Lesestand (nicht als
 * "offen" markiert, die Quelle erfährt es über den Eintrag), Summe der Serie und Listeneinträge. Ein noch
 * wartender Lesestand der Kapitel entfällt, damit er die Markierung nicht überholt.
 */
export async function applyLocalReadState(
	repos: MarkReadRepos,
	chapters: readonly ChapterRecord[],
	read: boolean,
	now: number
): Promise<void> {
	if (chapters.length === 0) return;
	const updated = chapters.map((c) => ({ ...c, pagesRead: read ? c.pages : 0 }));
	await repos.chapters.putMany(updated);

	const previous = await repos.progress.getMany(chapters.map((c) => c.id));
	for (const [index, chapter] of chapters.entries()) {
		const before = previous[index];
		const record: ProgressRecord = {
			chapterId: chapter.id,
			seriesId: chapter.seriesId,
			volumeId: chapter.volumeId,
			libraryId: chapter.libraryId,
			pageNum: read ? chapter.pages : 0,
			bookScrollId: null,
			updatedAtLocal: now,
			serverLastModifiedUtc: before?.serverLastModifiedUtc ?? null,
			dirty: false
		};
		await repos.progress.put(record);
		await repos.readingLists.setPagesRead(chapter.id, record.pageNum);
		// Ein wartender Lesestand des Kapitels wäre jetzt veraltet.
		for (const entry of await repos.outbox.byChapter(chapter.id)) {
			if (entry.kind === 'progress' && entry.id !== undefined) await repos.outbox.remove(entry.id);
		}
	}

	for (const seriesId of new Set(chapters.map((c) => c.seriesId))) {
		const all = await repos.chapters.bySeries(seriesId);
		await repos.series.update(seriesId, {
			pagesRead: all.reduce((sum, c) => sum + (c.pagesRead ?? 0), 0)
		});
	}
}

export interface MarkReadResult {
	/** Zahl der lokal geänderten Kapitel. */
	chapters: number;
}

/**
 * Markiert Kapitel, Band oder Serie. Wirkt lokal sofort und reiht einen Eintrag für die Quelle ein.
 * Dieselbe Funktion dient online und offline; gesendet wird beim nächsten Abgleich.
 */
export async function markRead(
	repos: MarkReadRepos,
	request: MarkReadRequest,
	now: number = Date.now()
): Promise<MarkReadResult> {
	const chapters = await chaptersFor(repos, request);
	await applyLocalReadState(repos, chapters, request.read, now);

	const chapterKeys = chapters.map((c) => c.id);
	const covered = new Set<ContentKey>(chapterKeys);
	// Ältere Markierungen, die nur Kapitel betreffen, die diese Markierung abdeckt, sind überholt.
	if (covered.size > 0) {
		for (const entry of await repos.outbox.byKind('mark-read')) {
			if (
				entry.id !== undefined &&
				isMarkReadPayload(entry.payload) &&
				entry.payload.chapterKeys.length > 0 &&
				entry.payload.chapterKeys.every((key) => covered.has(key))
			) {
				await repos.outbox.remove(entry.id);
			}
		}
	}

	const payload: MarkReadPayload = { ...request, chapterKeys };
	await repos.outbox.add(
		{ kind: 'mark-read', chapterId: chapterKeys[0] ?? request.key, payload },
		now
	);
	return { chapters: chapters.length };
}

/** Ist ein Kapitel, Band oder eine Serie vollständig gelesen? (für die Beschriftung des Menüs). */
export function isFullyRead(
	chapters: readonly Pick<ChapterRecord, 'pages' | 'pagesRead'>[]
): boolean {
	return chapters.length > 0 && chapters.every((c) => c.pages > 0 && (c.pagesRead ?? 0) >= c.pages);
}
