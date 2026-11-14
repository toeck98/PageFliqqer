// Künstliche zweite Quelle für Tests (T-113): beweist, dass nichts im Kern an Kavita-Kennungen hängt.
// Nur von Tests importiert.

import { makeKey, localIdOf, type ContentKey } from './keys.ts';
import {
	NO_CAPABILITIES,
	type ChapterInfo,
	type ContentSource,
	type SeriesInfo,
	type SourceCapabilities,
	UnsupportedError
} from './types.ts';

export interface FakeSourceOptions {
	id: string;
	/** Zahl der Serien; jede Serie hat einen Band mit einem Kapitel. Kennungen sind 1 bis n, wie bei Kavita. */
	seriesCount?: number;
	capabilities?: Partial<SourceCapabilities>;
}

export function createFakeSource({
	id,
	seriesCount = 2,
	capabilities = {}
}: FakeSourceOptions): ContentSource {
	const library = makeKey(id, 1);
	const series = (n: number): SeriesInfo => ({
		key: makeKey(id, n),
		libraryKey: library,
		name: `${id}-Serie ${n}`,
		format: 'image',
		pages: 10,
		pagesRead: 0
	});
	const chapter = (n: number): ChapterInfo => ({
		key: makeKey(id, n),
		volumeKey: makeKey(id, n),
		seriesKey: makeKey(id, n),
		libraryKey: library,
		number: String(n),
		title: `Kapitel ${n}`,
		pages: 10,
		pagesRead: 0,
		format: 'image',
		isSpecial: false,
		sortOrder: 0
	});
	const all = Array.from({ length: seriesCount }, (_, i) => series(i + 1));
	const page = <T>(items: T[]) => ({
		items,
		pageNumber: 1,
		pageSize: items.length,
		totalItems: items.length,
		totalPages: 1
	});
	const n = (key: ContentKey) => Number(localIdOf(key));

	return {
		id,
		kind: 'opds',
		name: `Fake ${id}`,
		capabilities: { ...NO_CAPABILITIES, pageStreaming: true, ...capabilities },
		status: async () => ({ version: '1.0', username: null, keyExpiresAt: null }),
		libraries: async () => [{ key: library, name: 'Alles', kind: 'comic' }],
		series: async () => page(all),
		onDeck: async () => page([]),
		recentlyAdded: async () => page(all),
		seriesDetail: async (key) => ({
			series: series(n(key)),
			volumes: [{ key, seriesKey: key, number: 1, name: '1', chapters: [chapter(n(key))] }],
			looseChapters: []
		}),
		search: async () => [],
		cover: async () => new Blob([id]),
		describeUnit: async (key) => ({
			key,
			seriesKey: key,
			volumeKey: key,
			libraryKey: library,
			format: 'image',
			pages: 10,
			title: `Kapitel ${n(key)}`
		}),
		bookInfo: async () => {
			throw new UnsupportedError('epub', id);
		},
		bookChapters: async () => {
			throw new UnsupportedError('epub', id);
		},
		fetchBookPage: async () => {
			throw new UnsupportedError('epub', id);
		},
		fetchBookResource: async () => {
			throw new UnsupportedError('epub', id);
		},
		estimateSize: async () => null,
		fetchPage: async (key, pageIndex) => new Blob([`${key}#${pageIndex}`]),
		getProgress: async (key) => ({
			chapterKey: key,
			seriesKey: key,
			volumeKey: key,
			libraryKey: library,
			pageNum: 0,
			lastModifiedUtc: null
		}),
		saveProgress: async () => undefined,
		continuePoint: async (key) => key,
		adjacentChapter: async () => null,
		adjacentReadingListChapter: async () => null,
		readingLists: async () => page([]),
		readingList: async (key) => ({ key, title: '', summary: '', itemCount: 0, promoted: false }),
		readingListItems: async () => []
	};
}
