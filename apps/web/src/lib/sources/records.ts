// Abbildung der Quellen-Typen auf die Datensätze der Datenbank (und zurück, soweit nötig).
// Reine Funktionen; der Zeitpunkt wird eingespeist (NFR-07).

import type {
	ChapterRecord,
	LibraryRecord,
	ReadingListItemRecord,
	ReadingListRecord,
	SeriesRecord,
	VolumeRecord
} from '../storage/schema.ts';
import {
	coverKey,
	type ChapterInfo,
	type LibraryInfo,
	type ReadingListEntry,
	type ReadingListInfo,
	type SeriesInfo,
	type VolumeInfo
} from './types.ts';

export const libraryToRecord = (l: LibraryInfo, now: number): LibraryRecord => ({
	id: l.key,
	name: l.name,
	type: l.kind,
	fetchedAt: now
});

export const seriesToRecord = (s: SeriesInfo, now: number): SeriesRecord => ({
	id: s.key,
	libraryId: s.libraryKey,
	name: s.name,
	format: s.format,
	pages: s.pages,
	pagesRead: s.pagesRead,
	coverKey: coverKey({ art: 'series', key: s.key }),
	fetchedAt: now,
	...(s.sortName === undefined ? {} : { sortName: s.sortName })
});

export const volumeToRecord = (v: VolumeInfo, now: number): VolumeRecord => ({
	id: v.key,
	seriesId: v.seriesKey,
	number: v.number,
	name: v.name,
	fetchedAt: now
});

export const chapterToRecord = (c: ChapterInfo, now: number): ChapterRecord => ({
	id: c.key,
	volumeId: c.volumeKey,
	seriesId: c.seriesKey,
	libraryId: c.libraryKey,
	number: c.number,
	title: c.title,
	pages: c.pages,
	format: c.format,
	fetchedAt: now,
	pagesRead: c.pagesRead,
	sortOrder: c.sortOrder,
	isSpecial: c.isSpecial
});

export const readingListToRecord = (l: ReadingListInfo, now: number): ReadingListRecord => ({
	id: l.key,
	title: l.title,
	summary: l.summary,
	itemCount: l.itemCount,
	promoted: l.promoted,
	coverKey: coverKey({ art: 'readinglist', key: l.key }),
	fetchedAt: now
});

export const readingListEntryToRecord = (e: ReadingListEntry): ReadingListItemRecord => ({
	readingListId: e.readingListKey,
	order: e.order,
	itemId: e.itemId,
	chapterId: e.chapterKey,
	volumeId: e.volumeKey,
	seriesId: e.seriesKey,
	libraryId: e.libraryKey,
	seriesName: e.seriesName,
	title: e.title,
	pagesTotal: e.pagesTotal,
	pagesRead: e.pagesRead
});

/** Serie aus dem Spiegel zurück in die Anzeigeform (offline). */
export const recordToSeries = (r: SeriesRecord): SeriesInfo => ({
	key: r.id,
	libraryKey: r.libraryId,
	name: r.name,
	sortName: r.sortName,
	format: r.format,
	pages: r.pages,
	pagesRead: r.pagesRead
});

export const recordToChapter = (r: ChapterRecord): ChapterInfo => ({
	key: r.id,
	volumeKey: r.volumeId,
	seriesKey: r.seriesId,
	libraryKey: r.libraryId,
	number: r.number,
	title: r.title,
	pages: r.pages,
	pagesRead: r.pagesRead ?? 0,
	format: r.format,
	isSpecial: r.isSpecial ?? false,
	sortOrder: r.sortOrder ?? 0
});
