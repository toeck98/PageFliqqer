// Schmale, typisierte Funktionen für die Endpunkte aus architecture.api_contract (T-104).
// Nur die Endpunkte, die die App tatsächlich aufruft. Rückgabewerte sind die DTOs der
// openapi.json; die Abbildung auf das interne Modell geschieht in apps/web/src/lib/sources/.
//
// Hinweis zu den Typen: Kavita markiert fast alle Felder als nicht erforderlich. Aufrufer
// behandeln deshalb jedes Feld als möglicherweise fehlend (siehe sources/kavita.ts).

import { KavitaApiError, ServerError } from './errors.ts';
import { createKavitaClient, type KavitaClient, type KavitaClientOptions } from './client.ts';
import type { components } from './generated/schema';

type Schemas = components['schemas'];
export type SeriesDto = Schemas['SeriesDto'];
export type SeriesDetailDto = Schemas['SeriesDetailDto'];
export type VolumeDto = Schemas['VolumeDto'];
export type ChapterDto = Schemas['ChapterDto'];
export type LibraryDto = Schemas['LibraryDto'];
export type ReadingListDto = Schemas['ReadingListDto'];
export type ReadingListItemDto = Schemas['ReadingListItemDto'];
export type ProgressDto = Schemas['ProgressDto'];
export type ChapterInfoDto = Schemas['ChapterInfoDto'];
export type SearchResultGroupDto = Schemas['SearchResultGroupDto'];
export type ServerInfoSlimDto = Schemas['ServerInfoSlimDto'];
export type AuthKeyExpiresAtDto = Schemas['AuthKeyExpiresAtDto'];
export type UserDto = Schemas['UserDto'];
export type BookInfoDto = Schemas['BookInfoDto'];
export type BookChapterItem = Schemas['BookChapterItem'];
export type BookmarkDto = Schemas['BookmarkDto'];
export type AppUserCollectionDto = Schemas['AppUserCollectionDto'];

export interface CallOptions {
	signal?: AbortSignal;
}

export interface PageRequest extends CallOptions {
	/** Seitennummer ab 1 (Kavita zählt Seiten ab 1; 0 liefert alles). */
	pageNumber: number;
	pageSize: number;
}

export interface Page<T> {
	items: T[];
	pageNumber: number;
	pageSize: number;
	/** Gesamtzahl laut Header Pagination; fehlt der Header, ist es die Zahl der gelieferten Einträge. */
	totalItems: number;
	totalPages: number;
}

/** Werte aus den Enums der openapi.json, die die App für Filter braucht. */
export const FILTER = {
	field: { Libraries: 19 },
	comparison: { Equal: 0 },
	combination: { And: 1 },
	sortField: { SortName: 1 }
} as const;

/** Liest den Antwort-Header Pagination (JSON), den Kavita bei seitenweisen Listen setzt. */
export function parsePagination(
	response: Response,
	fallbackCount: number,
	req: { pageNumber: number; pageSize: number }
): Omit<Page<never>, 'items'> {
	const raw = response.headers.get('Pagination');
	if (raw) {
		try {
			const p = JSON.parse(raw) as Record<string, unknown>;
			const totalItems = Number(p.totalItems);
			const totalPages = Number(p.totalPages);
			if (Number.isFinite(totalItems) && Number.isFinite(totalPages)) {
				return { pageNumber: req.pageNumber, pageSize: req.pageSize, totalItems, totalPages };
			}
		} catch {
			// unlesbarer Header: auf die Näherung ausweichen
		}
	}
	return {
		pageNumber: req.pageNumber,
		pageSize: req.pageSize,
		totalItems: fallbackCount,
		totalPages: fallbackCount > 0 ? Math.ceil(fallbackCount / Math.max(1, req.pageSize)) : 1
	};
}

function need<T>(data: T | undefined, where: string): T {
	if (data === undefined || data === null) throw new ServerError(`${where}: leere Antwort`);
	return data;
}

/**
 * Antwort von book-page als HTML-Text. Gemessen ist rohes HTML; beginnt der Text mit einem Anführungszeichen,
 * ist es (laut Quelltext von develop) ein JSON-String und wird entpackt. HTML beginnt nie mit `"`.
 */
export function parseBookPage(text: string): string {
	const trimmed = text.trimStart();
	if (trimmed.startsWith('"')) {
		try {
			const parsed: unknown = JSON.parse(trimmed);
			if (typeof parsed === 'string') return parsed;
		} catch {
			// kein JSON: unverändert zurückgeben
		}
	}
	return text;
}

export type CoverKind = 'series' | 'volume' | 'chapter' | 'readinglist';

export function createKavitaApi(options: KavitaClientOptions) {
	const client: KavitaClient = createKavitaClient(options);

	async function pagedSeries(
		call: () => Promise<{ data?: SeriesDto[]; response: Response }>,
		req: PageRequest
	): Promise<Page<SeriesDto>> {
		const { data, response } = await call();
		const items = need(data, 'Serienliste');
		return { items, ...parsePagination(response, items.length, req) };
	}

	return {
		/** Der rohe openapi-fetch-Client für Aufrufe, die hier noch keine Funktion haben. */
		client,

		/** A-01. Antwort ist Text ("Ok"), kein JSON. */
		async health(o: CallOptions = {}): Promise<void> {
			await client.GET('/api/Health', { parseAs: 'text', signal: o.signal });
		},
		/** A-02 */
		async authKeyExpires(o: CallOptions = {}): Promise<AuthKeyExpiresAtDto> {
			const { data } = await client.GET('/api/Plugin/authkey-expires', { signal: o.signal });
			return need(data, 'authkey-expires');
		},
		/** A-03 */
		async serverInfo(o: CallOptions = {}): Promise<ServerInfoSlimDto> {
			const { data } = await client.GET('/api/Server/server-info-slim', { signal: o.signal });
			return need(data, 'server-info-slim');
		},
		/** A-04 */
		async account(o: CallOptions = {}): Promise<UserDto> {
			const { data } = await client.GET('/api/Account/refresh-account', { signal: o.signal });
			return need(data, 'refresh-account');
		},
		/** A-05 */
		async libraries(o: CallOptions = {}): Promise<LibraryDto[]> {
			const { data } = await client.GET('/api/Library/libraries', { signal: o.signal });
			return need(data, 'libraries');
		},
		/** A-06: Serien einer Bibliothek (ohne libraryId: aller Bibliotheken), seitenweise. */
		seriesPage(req: PageRequest & { libraryId?: number }): Promise<Page<SeriesDto>> {
			const statements =
				req.libraryId === undefined
					? []
					: [
							{
								field: FILTER.field.Libraries,
								comparison: FILTER.comparison.Equal,
								value: String(req.libraryId)
							}
						];
			return pagedSeries(
				() =>
					client.POST('/api/Series/v2', {
						params: { query: { PageNumber: req.pageNumber, PageSize: req.pageSize } },
						body: {
							statements,
							combination: FILTER.combination.And,
							sortOptions: { sortField: FILTER.sortField.SortName, isAscending: true },
							limitTo: 0
						},
						signal: req.signal
					}),
				req
			);
		},
		/** A-07: Weiterlesen */
		onDeck(req: PageRequest & { libraryId?: number }): Promise<Page<SeriesDto>> {
			return pagedSeries(
				() =>
					client.POST('/api/Series/on-deck', {
						params: {
							query: {
								PageNumber: req.pageNumber,
								PageSize: req.pageSize,
								...(req.libraryId === undefined ? {} : { libraryId: req.libraryId })
							}
						},
						signal: req.signal
					}),
				req
			);
		},
		/** A-08: zuletzt hinzugefügt */
		recentlyAdded(req: PageRequest): Promise<Page<SeriesDto>> {
			return pagedSeries(
				() =>
					client.POST('/api/Series/recently-added-v2', {
						params: { query: { PageNumber: req.pageNumber, PageSize: req.pageSize } },
						body: {
							statements: [],
							combination: FILTER.combination.And,
							limitTo: 0
						},
						signal: req.signal
					}),
				req
			);
		},
		/** A-09 */
		async series(seriesId: number, o: CallOptions = {}): Promise<SeriesDto> {
			const { data } = await client.GET('/api/Series/{seriesId}', {
				params: { path: { seriesId } },
				signal: o.signal
			});
			return need(data, 'Series');
		},
		/** A-10 */
		async seriesDetail(seriesId: number, o: CallOptions = {}): Promise<SeriesDetailDto> {
			const { data } = await client.GET('/api/Series/series-detail', {
				params: { query: { seriesId } },
				signal: o.signal
			});
			return need(data, 'series-detail');
		},
		/** A-11: Bände mit Kapiteln und Fortschritt */
		async volumes(seriesId: number, o: CallOptions = {}): Promise<VolumeDto[]> {
			const { data } = await client.GET('/api/Series/volumes', {
				params: { query: { seriesId } },
				signal: o.signal
			});
			return need(data, 'volumes');
		},
		/** A-12 */
		async search(queryString: string, o: CallOptions = {}): Promise<SearchResultGroupDto> {
			const { data } = await client.GET('/api/Search/search', {
				params: { query: { queryString } },
				signal: o.signal
			});
			return need(data, 'search');
		},

		/** A-13 bis A-15 und A-41: Cover als Blob (Header genügt, kein apiKey nötig, T-008). */
		async cover(kind: CoverKind, id: number, o: CallOptions = {}): Promise<Blob> {
			const signal = o.signal;
			const result =
				kind === 'series'
					? await client.GET('/api/Image/series-cover', {
							params: { query: { seriesId: id } },
							parseAs: 'blob',
							signal
						})
					: kind === 'volume'
						? await client.GET('/api/Image/volume-cover', {
								params: { query: { volumeId: id } },
								parseAs: 'blob',
								signal
							})
						: kind === 'chapter'
							? await client.GET('/api/Image/chapter-cover', {
									params: { query: { chapterId: id } },
									parseAs: 'blob',
									signal
								})
							: await client.GET('/api/Image/readinglist-cover', {
									params: { query: { readingListId: id } },
									parseAs: 'blob',
									signal
								});
			return need(result.data as Blob | undefined, 'Cover');
		},

		/** A-16. includeDimensions liefert pageDimensions; doublePairs ist ein Objekt {"0": n, …} (T-008). */
		async chapterInfo(
			chapterId: number,
			o: CallOptions & { extractPdf?: boolean; includeDimensions?: boolean } = {}
		): Promise<ChapterInfoDto> {
			const { data } = await client.GET('/api/Reader/chapter-info', {
				params: {
					query: {
						chapterId,
						extractPdf: o.extractPdf ?? false,
						includeDimensions: o.includeDimensions ?? false
					}
				},
				signal: o.signal
			});
			return need(data, 'chapter-info');
		},
		/** A-17: Seitenbild (nullbasierte Seite). Den Parameter apiKey setzt der Proxy ein. */
		async pageImage(
			chapterId: number,
			page: number,
			o: CallOptions & { extractPdf?: boolean } = {}
		): Promise<Blob> {
			const { data } = await client.GET('/api/Reader/image', {
				params: { query: { chapterId, page, extractPdf: o.extractPdf ?? false } },
				parseAs: 'blob',
				signal: o.signal
			});
			return need(data as Blob | undefined, 'Seitenbild');
		},
		/** A-19 */
		async getProgress(chapterId: number, o: CallOptions = {}): Promise<ProgressDto> {
			const { data } = await client.GET('/api/Reader/get-progress', {
				params: { query: { chapterId } },
				signal: o.signal
			});
			return need(data, 'get-progress');
		},
		/** A-20 */
		async saveProgress(progress: ProgressDto, o: CallOptions = {}): Promise<void> {
			await client.POST('/api/Reader/progress', {
				body: progress,
				parseAs: 'text',
				signal: o.signal
			});
		},

		/** A-21: Kapitel, bei dem das Lesen einer Serie fortgesetzt wird. */
		async continuePoint(seriesId: number, o: CallOptions = {}): Promise<ChapterDto> {
			const { data } = await client.GET('/api/Reader/continue-point', {
				params: { query: { seriesId } },
				signal: o.signal
			});
			return need(data, 'continue-point');
		},
		/** A-22: Kennung des nächsten Kapitels der Serie; Werte kleiner oder gleich 0 heißen: keins. */
		async nextChapter(
			req: { seriesId: number; volumeId: number; currentChapterId: number } & CallOptions
		): Promise<number> {
			const { data } = await client.GET('/api/Reader/next-chapter', {
				params: {
					query: {
						seriesId: req.seriesId,
						volumeId: req.volumeId,
						currentChapterId: req.currentChapterId
					}
				},
				signal: req.signal
			});
			return need(data, 'next-chapter');
		},
		/** A-23: Kennung des vorherigen Kapitels der Serie; Werte kleiner oder gleich 0 heißen: keins. */
		async prevChapter(
			req: { seriesId: number; volumeId: number; currentChapterId: number } & CallOptions
		): Promise<number> {
			const { data } = await client.GET('/api/Reader/prev-chapter', {
				params: {
					query: {
						seriesId: req.seriesId,
						volumeId: req.volumeId,
						currentChapterId: req.currentChapterId
					}
				},
				signal: req.signal
			});
			return need(data, 'prev-chapter');
		},

		/**
		 * A-18: Vorschaubild einer Seite (nullbasiert) als Blob. Den Parameter apiKey setzt der Proxy ein
		 * (wie bei A-17, T-008).
		 */
		async thumbnail(chapterId: number, pageNum: number, o: CallOptions = {}): Promise<Blob> {
			const { data } = await client.GET('/api/Reader/thumbnail', {
				params: { query: { chapterId, pageNum } },
				parseAs: 'blob',
				signal: o.signal
			});
			return need(data as Blob | undefined, 'thumbnail');
		},

		/** A-24: ein Kapitel als gelesen markieren. */
		async markChapterRead(
			req: { seriesId: number; chapterId: number } & CallOptions
		): Promise<void> {
			await client.POST('/api/Reader/mark-chapter-read', {
				body: { seriesId: req.seriesId, chapterId: req.chapterId },
				parseAs: 'text',
				signal: req.signal
			});
		},
		/** A-53: alle Kapitel einer Serie als gelesen markieren. */
		async markSeriesRead(seriesId: number, o: CallOptions = {}): Promise<void> {
			await client.POST('/api/Reader/mark-read', {
				body: { seriesId },
				parseAs: 'text',
				signal: o.signal
			});
		},
		/** A-54: alle Kapitel einer Serie als ungelesen markieren. */
		async markSeriesUnread(seriesId: number, o: CallOptions = {}): Promise<void> {
			await client.POST('/api/Reader/mark-unread', {
				body: { seriesId },
				parseAs: 'text',
				signal: o.signal
			});
		},
		/** A-55: alle Kapitel eines Bandes als gelesen markieren. */
		async markVolumeRead(req: { seriesId: number; volumeId: number } & CallOptions): Promise<void> {
			await client.POST('/api/Reader/mark-volume-read', {
				body: { seriesId: req.seriesId, volumeId: req.volumeId },
				parseAs: 'text',
				signal: req.signal
			});
		},
		/** A-56: alle Kapitel eines Bandes als ungelesen markieren. */
		async markVolumeUnread(
			req: { seriesId: number; volumeId: number } & CallOptions
		): Promise<void> {
			await client.POST('/api/Reader/mark-volume-unread', {
				body: { seriesId: req.seriesId, volumeId: req.volumeId },
				parseAs: 'text',
				signal: req.signal
			});
		},
		/** A-57: einzelne Kapitel einer Serie als ungelesen markieren. */
		async markChaptersUnread(
			req: { seriesId: number; chapterIds: number[] } & CallOptions
		): Promise<void> {
			await client.POST('/api/Reader/mark-multiple-unread', {
				body: { seriesId: req.seriesId, chapterIds: req.chapterIds, volumeIds: [] },
				parseAs: 'text',
				signal: req.signal
			});
		},

		/** A-25: Lesezeichen auf einer Seite (nullbasiert) setzen. */
		async bookmark(
			req: { seriesId: number; volumeId: number; chapterId: number; page: number } & CallOptions
		): Promise<void> {
			const { signal, ...body } = req;
			await client.POST('/api/Reader/bookmark', { body, parseAs: 'text', signal });
		},
		/** A-26: Lesezeichen entfernen. */
		async unbookmark(
			req: { seriesId: number; volumeId: number; chapterId: number; page: number } & CallOptions
		): Promise<void> {
			const { signal, ...body } = req;
			await client.POST('/api/Reader/unbookmark', { body, parseAs: 'text', signal });
		},
		/** A-27: Lesezeichen eines Kapitels. */
		async chapterBookmarks(chapterId: number, o: CallOptions = {}): Promise<BookmarkDto[]> {
			const { data } = await client.GET('/api/Reader/chapter-bookmarks', {
				params: { query: { chapterId } },
				signal: o.signal
			});
			return need(data, 'chapter-bookmarks');
		},

		/** A-35: Sammlungen des Nutzers (einschließlich geförderter). */
		async collections(o: CallOptions = {}): Promise<AppUserCollectionDto[]> {
			const { data } = await client.GET('/api/Collection', {
				params: { query: { ownedOnly: false, sortByLastModified: false } },
				signal: o.signal
			});
			return need(data, 'Collection');
		},
		/** A-58: Serien einer Sammlung, seitenweise. */
		seriesByCollection(req: PageRequest & { collectionId: number }): Promise<Page<SeriesDto>> {
			return pagedSeries(
				() =>
					client.GET('/api/Series/series-by-collection', {
						params: {
							query: {
								collectionId: req.collectionId,
								PageNumber: req.pageNumber,
								PageSize: req.pageSize
							}
						},
						signal: req.signal
					}),
				req
			);
		},
		/** A-59: Serien der Merkliste ("Want to read"), seitenweise. */
		wantToRead(req: PageRequest): Promise<Page<SeriesDto>> {
			return pagedSeries(
				() =>
					client.POST('/api/want-to-read/v2', {
						params: { query: { PageNumber: req.pageNumber, PageSize: req.pageSize } },
						body: { statements: [], combination: FILTER.combination.And, limitTo: 0 },
						signal: req.signal
					}),
				req
			);
		},

		/** A-28: EPUB, Titel und Seitenzahl (Seiten sind Abschnitte des Buchs, nicht Druckseiten). */
		async bookInfo(chapterId: number, o: CallOptions = {}): Promise<BookInfoDto> {
			const { data } = await client.GET('/api/Book/{chapterId}/book-info', {
				params: { path: { chapterId } },
				signal: o.signal
			});
			return need(data, 'book-info');
		},
		/** A-29: EPUB, Inhaltsverzeichnis (verschachtelt; page ist nullbasiert). */
		async bookChapters(chapterId: number, o: CallOptions = {}): Promise<BookChapterItem[]> {
			const { data } = await client.GET('/api/Book/{chapterId}/chapters', {
				params: { path: { chapterId } },
				signal: o.signal
			});
			return need(data, 'book chapters');
		},
		/**
		 * A-30: aufbereitetes HTML einer Buchseite (nullbasiert) als Text. Gemessen (T-008, Kavita 0.9.1.4):
		 * rohes HTML, kein JSON. Der Quelltext von develop beschreibt einen JSON-String; diesen Rückfall
		 * erkennt parseBookPage. Das HTML enthält Ressourcen-URLs mit eingebettetem Image-only-Schlüssel
		 * (D-08) und ist unbereinigt: nie ungeprüft darstellen.
		 */
		async bookPage(chapterId: number, page: number, o: CallOptions = {}): Promise<string> {
			const { data } = await client.GET('/api/Book/{chapterId}/book-page', {
				params: { path: { chapterId }, query: { page } },
				parseAs: 'text',
				signal: o.signal
			});
			return parseBookPage(need(data as string | undefined, 'book-page'));
		},
		/**
		 * A-31: Ressource eines EPUBs (Bild, Schrift, Stylesheet) als Blob. Der Auth Key geht nur im Header
		 * hinaus; den apiKey aus den URLs im HTML verwendet der Client nie (T-008: Header genügt).
		 */
		async bookResource(chapterId: number, file: string, o: CallOptions = {}): Promise<Blob> {
			const { data } = await client.GET('/api/Book/{chapterId}/book-resources', {
				params: { path: { chapterId }, query: { file } },
				parseAs: 'blob',
				signal: o.signal
			});
			return need(data as Blob | undefined, 'book-resources');
		},

		/** A-32: geschätzte Größe eines Kapitels in Byte. */
		async chapterSize(chapterId: number, o: CallOptions = {}): Promise<number> {
			const { data } = await client.GET('/api/Download/chapter-size', {
				params: { query: { chapterId } },
				signal: o.signal
			});
			return need(data, 'chapter-size');
		},
		/** A-33: geschätzte Größe eines Bandes in Byte. */
		async volumeSize(volumeId: number, o: CallOptions = {}): Promise<number> {
			const { data } = await client.GET('/api/Download/volume-size', {
				params: { query: { volumeId } },
				signal: o.signal
			});
			return need(data, 'volume-size');
		},
		/** A-34: geschätzte Größe einer Serie in Byte. */
		async seriesSize(seriesId: number, o: CallOptions = {}): Promise<number> {
			const { data } = await client.GET('/api/Download/series-size', {
				params: { query: { seriesId } },
				signal: o.signal
			});
			return need(data, 'series-size');
		},
		/** A-42: geschätzte Größe einer Leseliste in Byte. */
		async readingListSize(readingListId: number, o: CallOptions = {}): Promise<number> {
			const { data } = await client.GET('/api/Download/readinglist-size', {
				params: { query: { readingListId } },
				signal: o.signal
			});
			return need(data, 'readinglist-size');
		},

		/** A-36: Leselisten des Nutzers, seitenweise */
		async readingLists(req: PageRequest): Promise<Page<ReadingListDto>> {
			const { data, response } = await client.POST('/api/ReadingList/lists', {
				params: {
					query: {
						PageNumber: req.pageNumber,
						PageSize: req.pageSize,
						includePromoted: true,
						sortByLastModified: false
					}
				},
				signal: req.signal
			});
			const items = need(data, 'ReadingList/lists');
			return { items, ...parsePagination(response, items.length, req) };
		},
		/** A-37 */
		async readingList(readingListId: number, o: CallOptions = {}): Promise<ReadingListDto> {
			const { data } = await client.GET('/api/ReadingList', {
				params: { query: { readingListId } },
				signal: o.signal
			});
			return need(data, 'ReadingList');
		},
		/** A-38: Einträge in Listenreihenfolge */
		async readingListItems(
			readingListId: number,
			o: CallOptions = {}
		): Promise<ReadingListItemDto[]> {
			const { data } = await client.GET('/api/ReadingList/items', {
				params: { query: { readingListId } },
				signal: o.signal
			});
			return need(data, 'ReadingList/items');
		},
		/** A-39: nächster Eintrag der Leseliste (Kapitelkennung); kleiner oder gleich 0: keiner. */
		async readingListNextChapter(
			req: { readingListId: number; currentChapterId: number } & CallOptions
		): Promise<number> {
			const { data } = await client.GET('/api/ReadingList/next-chapter', {
				params: {
					query: { readingListId: req.readingListId, currentChapterId: req.currentChapterId }
				},
				signal: req.signal
			});
			return need(data, 'ReadingList/next-chapter');
		},
		/** A-40: vorheriger Eintrag der Leseliste (Kapitelkennung); kleiner oder gleich 0: keiner. */
		async readingListPrevChapter(
			req: { readingListId: number; currentChapterId: number } & CallOptions
		): Promise<number> {
			const { data } = await client.GET('/api/ReadingList/prev-chapter', {
				params: {
					query: { readingListId: req.readingListId, currentChapterId: req.currentChapterId }
				},
				signal: req.signal
			});
			return need(data, 'ReadingList/prev-chapter');
		}
	};
}

export type KavitaApi = ReturnType<typeof createKavitaApi>;
export { KavitaApiError };
