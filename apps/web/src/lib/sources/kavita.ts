// Kavita als erste Implementierung von ContentSource (D-20, T-113).
// Einzige Stelle der App (neben registry.ts und den Tests), die kavita-api importieren darf.
//
// Kavita markiert fast alle DTO-Felder als optional; die Abbildung füllt fehlende Felder mit
// neutralen Werten, statt zu werfen. Kennungen werden zu Schlüsseln "<Quelle>:<Zahl>".

import {
	createKavitaApi,
	type BookChapterItem,
	type ChapterDto,
	type KavitaApi,
	type KavitaClientOptions,
	type LibraryDto,
	type ProgressDto,
	type ReadingListDto,
	type ReadingListItemDto,
	type SeriesDto,
	type VolumeDto
} from '@pagefliqqer/kavita-api';
import type { SourceRecord } from '../storage/schema.ts';
import { localIdOf, makeKey, sourceOf, type ContentKey } from './keys.ts';
import {
	type BookmarkRef,
	type BookTocItem,
	type CallOptions,
	type ChapterInfo,
	type CollectionInfo,
	type ContentFormat,
	type ContentSource,
	type CoverRef,
	type LibraryInfo,
	type LibraryKind,
	type MarkReadRequest,
	type PageDimension,
	type PageRequest,
	type ReadableUnit,
	type ReadingListEntry,
	type ReadingListInfo,
	type ResultPage,
	type SearchHit,
	type SeriesDetail,
	type SeriesInfo,
	type SizeScope,
	type SourceCapabilities,
	type SourceProgress,
	type SourceStatus,
	type VolumeInfo
} from './types.ts';

export const KAVITA_SOURCE_ID = 'kavita';

export const KAVITA_CAPABILITIES: SourceCapabilities = {
	progressSync: true,
	pageDimensions: true,
	search: true,
	pageStreaming: true,
	// Die Schnittstelle kennt noch keinen Dateidownload; die Download-Engine (P3) arbeitet seitenweise.
	fileDownload: false,
	readingLists: true,
	epub: true,
	thumbnails: true,
	bookmarks: true,
	markRead: true,
	collections: true
};

/** Quellen-Datensatz einer Kavita-Quelle, wie ihn die Einrichtung speichert (T-106). */
export function kavitaSourceRecord(
	now: number,
	id: string = KAVITA_SOURCE_ID,
	name = 'Kavita'
): SourceRecord {
	return {
		id,
		kind: 'kavita',
		name,
		proxyPrefix: '/api',
		catalogPath: '/api/',
		authKind: 'authkey',
		// Der Auth Key liegt in der Tabelle auth, nicht hier.
		credential: null,
		capabilities: KAVITA_CAPABILITIES,
		addedAt: now
	};
}

export interface KavitaSourceOptions extends KavitaClientOptions {
	/** Quellenkennung für die Schlüssel. Standard: "kavita". */
	id?: string;
	name?: string;
}

// ---- Abbildung der DTOs ---------------------------------------------------------------------

/** MangaFormat: 0 Image, 1 Archive, 2 Unknown, 3 Epub, 4 Pdf (plan.yaml: api_contract.enums). */
export function formatOf(format: number | undefined): ContentFormat {
	if (format === 3) return 'epub';
	if (format === 4) return 'pdf';
	return 'image';
}

/** LibraryType: 0 Manga, 1 Comic, 2 Book, 3 Image, 4 LightNovel, 5 ComicVine. */
const LIBRARY_KINDS: LibraryKind[] = ['manga', 'comic', 'book', 'image', 'lightNovel', 'comicVine'];

export function libraryKindOf(type: number | undefined): LibraryKind {
	return LIBRARY_KINDS[type ?? -1] ?? 'other';
}

/** Kavita nummeriert Sammelbände "ohne Band" und Sonderbände mit stark negativen Werten. */
function volumeNumber(volume: VolumeDto): number | null {
	const n = volume.minNumber ?? volume.number;
	return typeof n === 'number' && n >= 0 ? n : null;
}

export function createKavitaSource(
	options: KavitaSourceOptions
): ContentSource & { api: KavitaApi } {
	const id = options.id ?? KAVITA_SOURCE_ID;
	const api = createKavitaApi(options);

	const key = (localId: number | string | undefined): ContentKey => makeKey(id, localId ?? 0);

	/** Zahl hinter dem Schlüssel; wirft, wenn der Schlüssel zu einer anderen Quelle gehört. */
	function numeric(contentKey: ContentKey): number {
		if (sourceOf(contentKey) !== id) {
			throw new Error(`Schlüssel "${contentKey}" gehört nicht zur Quelle "${id}"`);
		}
		const n = Number(localIdOf(contentKey));
		if (!Number.isInteger(n)) throw new Error(`Kennung in "${contentKey}" ist keine Ganzzahl`);
		return n;
	}

	const library = (dto: LibraryDto): LibraryInfo => ({
		key: key(dto.id),
		name: dto.name ?? '',
		kind: libraryKindOf(dto.type)
	});

	const series = (dto: SeriesDto): SeriesInfo => ({
		key: key(dto.id),
		libraryKey: key(dto.libraryId),
		name: dto.name ?? dto.localizedName ?? '',
		sortName: dto.sortName ?? undefined,
		format: formatOf(dto.format),
		pages: dto.pages ?? 0,
		pagesRead: dto.pagesRead ?? 0
	});

	const chapter = (
		dto: ChapterDto,
		ctx: { seriesKey: ContentKey; libraryKey: ContentKey; volumeId?: number; index: number }
	): ChapterInfo => ({
		key: key(dto.id),
		volumeKey: key(dto.volumeId ?? ctx.volumeId),
		seriesKey: ctx.seriesKey,
		libraryKey: ctx.libraryKey,
		number: dto.range ?? dto.number ?? '',
		title: dto.titleName || dto.title || '',
		pages: dto.pages ?? 0,
		pagesRead: dto.pagesRead ?? 0,
		format: formatOf(dto.format ?? dto.files?.[0]?.format),
		isSpecial: dto.isSpecial ?? false,
		sortOrder: dto.sortOrder ?? ctx.index
	});

	const readingList = (dto: ReadingListDto): ReadingListInfo => ({
		key: key(dto.id),
		title: dto.title ?? '',
		summary: dto.summary ?? '',
		itemCount: dto.itemCount ?? 0,
		promoted: dto.promoted ?? false
	});

	const readingListEntry = (
		dto: ReadingListItemDto,
		listKey: ContentKey,
		index: number
	): ReadingListEntry => ({
		readingListKey: listKey,
		order: dto.order ?? index,
		itemId: String(dto.id ?? ''),
		chapterKey: key(dto.chapterId),
		volumeKey: key(dto.volumeId),
		seriesKey: key(dto.seriesId),
		libraryKey: key(dto.libraryId),
		seriesName: dto.seriesName ?? '',
		title: dto.title ?? dto.chapterTitleName ?? '',
		pagesTotal: dto.pagesTotal ?? 0,
		pagesRead: dto.pagesRead ?? 0
	});

	const page = <A, B>(result: ResultPage<A>, map: (item: A) => B): ResultPage<B> => ({
		...result,
		items: result.items.map(map)
	});

	const optionalLibraryId = (libraryKey: ContentKey | undefined) =>
		libraryKey === undefined ? undefined : numeric(libraryKey);

	/** Inhaltsverzeichnis: fehlende Felder werden neutral gefüllt, Kinder rekursiv abgebildet. */
	const tocItem = (dto: BookChapterItem): BookTocItem => ({
		title: dto.title ?? '',
		part: dto.part ? dto.part : null,
		page: dto.page ?? 0,
		children: (dto.children ?? []).map(tocItem)
	});

	function describePages(
		dtoPages: NonNullable<Awaited<ReturnType<KavitaApi['chapterInfo']>>['pageDimensions']>
	) {
		return dtoPages.map((d, index): PageDimension => ({
			page: d.pageNumber ?? index,
			width: d.width ?? 0,
			height: d.height ?? 0,
			isWide: d.isWide ?? false
		}));
	}

	const source: ContentSource & { api: KavitaApi } = {
		api,
		id,
		kind: 'kavita',
		name: options.name ?? 'Kavita',
		capabilities: KAVITA_CAPABILITIES,

		async status(o: CallOptions = {}): Promise<SourceStatus> {
			// Zuerst der Key (A-02): Scheitert er, ist alles Weitere sinnlos.
			const expires = await api.authKeyExpires(o);
			const [info, account] = await Promise.all([api.serverInfo(o), api.account(o)]);
			return {
				version: info.kavitaVersion ?? null,
				username: account.username ?? null,
				keyExpiresAt: expires.expiresAt ?? null
			};
		},

		async libraries(o) {
			return (await api.libraries(o)).map(library);
		},

		async series(req) {
			const { libraryKey, ...rest } = req;
			return page(
				await api.seriesPage({ ...rest, libraryId: optionalLibraryId(libraryKey) }),
				series
			);
		},

		async onDeck(req) {
			const { libraryKey, ...rest } = req;
			return page(await api.onDeck({ ...rest, libraryId: optionalLibraryId(libraryKey) }), series);
		},

		async recentlyAdded(req) {
			return page(await api.recentlyAdded(req), series);
		},

		async seriesDetail(seriesKey, o): Promise<SeriesDetail> {
			const seriesId = numeric(seriesKey);
			const [dto, detail] = await Promise.all([
				api.series(seriesId, o),
				api.seriesDetail(seriesId, o)
			]);
			const info = series(dto);

			const volumes = [...(detail.volumes ?? [])]
				.sort((a, b) => (a.minNumber ?? 0) - (b.minNumber ?? 0))
				.map((v): VolumeInfo => {
					const chapters = [...(v.chapters ?? [])].map((c, index) =>
						chapter(c, { seriesKey, libraryKey: info.libraryKey, volumeId: v.id, index })
					);
					chapters.sort((a, b) => a.sortOrder - b.sortOrder);
					return {
						key: key(v.id),
						seriesKey,
						number: volumeNumber(v),
						name: v.name ?? '',
						chapters
					};
				});

			// Kapitel ohne Band und Sonderkapitel; ein Kapitel kann in beiden Listen auftauchen.
			const seen = new Set<number | undefined>();
			const looseChapters: ChapterInfo[] = [];
			for (const dto of [...(detail.chapters ?? []), ...(detail.specials ?? [])]) {
				if (seen.has(dto.id)) continue;
				seen.add(dto.id);
				looseChapters.push(
					chapter(dto, { seriesKey, libraryKey: info.libraryKey, index: looseChapters.length })
				);
			}
			looseChapters.sort((a, b) => a.sortOrder - b.sortOrder);
			return { series: info, volumes, looseChapters };
		},

		async search(query, o): Promise<SearchHit[]> {
			const result = await api.search(query, o);
			return (result.series ?? []).map((s) => ({
				seriesKey: key(s.seriesId),
				libraryKey: key(s.libraryId),
				name: s.name ?? s.localizedName ?? '',
				libraryName: s.libraryName ?? '',
				format: formatOf(s.format)
			}));
		},

		async cover(ref: CoverRef, o) {
			return api.cover(ref.art, numeric(ref.key), o);
		},

		async describeUnit(chapterKey, o = {}): Promise<ReadableUnit> {
			const info = await api.chapterInfo(numeric(chapterKey), {
				signal: o.signal,
				includeDimensions: o.includeDimensions ?? false,
				extractPdf: o.extractPdf ?? false
			});
			return {
				key: chapterKey,
				seriesKey: key(info.seriesId),
				volumeKey: key(info.volumeId),
				libraryKey: key(info.libraryId),
				format: formatOf(info.seriesFormat),
				pages: info.pages ?? 0,
				title: info.chapterTitle || info.title || '',
				dimensions:
					o.includeDimensions && info.pageDimensions
						? describePages(info.pageDimensions)
						: undefined
			};
		},

		async fetchPage(chapterKey, pageIndex, o = {}) {
			return api.pageImage(numeric(chapterKey), pageIndex, {
				signal: o.signal,
				extractPdf: o.extractPdf ?? false
			});
		},

		async bookInfo(chapterKey, o) {
			const dto = await api.bookInfo(numeric(chapterKey), o);
			return {
				key: chapterKey,
				seriesKey: key(dto.seriesId),
				volumeKey: key(dto.volumeId),
				libraryKey: key(dto.libraryId),
				title: dto.chapterTitle || dto.bookTitle || '',
				pages: dto.pages ?? 0
			};
		},

		async bookChapters(chapterKey, o) {
			return (await api.bookChapters(numeric(chapterKey), o)).map(tocItem);
		},

		fetchBookPage(chapterKey, pageIndex, o) {
			return api.bookPage(numeric(chapterKey), pageIndex, o);
		},

		fetchBookResource(chapterKey, file, o) {
			return api.bookResource(numeric(chapterKey), file, o);
		},

		async estimateSize(scope: SizeScope, sizeKey, o): Promise<number | null> {
			const n = numeric(sizeKey);
			const bytes = await (scope === 'chapter'
				? api.chapterSize(n, o)
				: scope === 'volume'
					? api.volumeSize(n, o)
					: scope === 'series'
						? api.seriesSize(n, o)
						: api.readingListSize(n, o));
			return Number.isFinite(bytes) && bytes >= 0 ? bytes : null;
		},

		async getProgress(chapterKey, o): Promise<SourceProgress> {
			const dto = await api.getProgress(numeric(chapterKey), o);
			return {
				chapterKey,
				seriesKey: key(dto.seriesId),
				volumeKey: key(dto.volumeId),
				libraryKey: key(dto.libraryId),
				pageNum: dto.pageNum ?? 0,
				bookScrollId: dto.bookScrollId ?? null,
				lastModifiedUtc: dto.lastModifiedUtc ?? null
			};
		},

		async saveProgress(progress, o) {
			const dto: ProgressDto = {
				libraryId: numeric(progress.libraryKey),
				seriesId: numeric(progress.seriesKey),
				volumeId: numeric(progress.volumeKey),
				chapterId: numeric(progress.chapterKey),
				pageNum: progress.pageNum,
				bookScrollId: progress.bookScrollId ?? null
			};
			await api.saveProgress(dto, o);
		},

		async continuePoint(seriesKey, o) {
			const dto = await api.continuePoint(numeric(seriesKey), o);
			return dto.id !== undefined && dto.id > 0 ? key(dto.id) : null;
		},

		async adjacentChapter(req) {
			const step = {
				seriesId: numeric(req.seriesKey),
				volumeId: numeric(req.volumeKey),
				currentChapterId: numeric(req.chapterKey),
				signal: req.signal
			};
			const id = await (req.direction === 'next' ? api.nextChapter(step) : api.prevChapter(step));
			return id > 0 ? key(id) : null;
		},

		async adjacentReadingListChapter(req) {
			const step = {
				readingListId: numeric(req.readingListKey),
				currentChapterId: numeric(req.chapterKey),
				signal: req.signal
			};
			const id = await (req.direction === 'next'
				? api.readingListNextChapter(step)
				: api.readingListPrevChapter(step));
			return id > 0 ? key(id) : null;
		},

		async readingLists(req: PageRequest & CallOptions) {
			return page(await api.readingLists(req), readingList);
		},

		async readingList(readingListKey, o) {
			return readingList(await api.readingList(numeric(readingListKey), o));
		},

		async readingListItems(readingListKey, o) {
			const items = await api.readingListItems(numeric(readingListKey), o);
			return items
				.map((item, index) => readingListEntry(item, readingListKey, index))
				.sort((a, b) => a.order - b.order);
		},

		thumbnail(chapterKey, pageIndex, o) {
			return api.thumbnail(numeric(chapterKey), pageIndex, o);
		},

		async markRead(request: MarkReadRequest, o: CallOptions = {}) {
			const seriesId = numeric(request.seriesKey);
			const target = numeric(request.key);
			const { signal } = o;
			if (request.scope === 'series') {
				await (request.read
					? api.markSeriesRead(target, { signal })
					: api.markSeriesUnread(target, { signal }));
			} else if (request.scope === 'volume') {
				await (request.read
					? api.markVolumeRead({ seriesId, volumeId: target, signal })
					: api.markVolumeUnread({ seriesId, volumeId: target, signal }));
			} else {
				await (request.read
					? api.markChapterRead({ seriesId, chapterId: target, signal })
					: api.markChaptersUnread({ seriesId, chapterIds: [target], signal }));
			}
		},

		async bookmark(ref: BookmarkRef, o: CallOptions = {}) {
			await api.bookmark({
				seriesId: numeric(ref.seriesKey),
				volumeId: numeric(ref.volumeKey),
				chapterId: numeric(ref.chapterKey),
				page: ref.page,
				signal: o.signal
			});
		},

		async unbookmark(ref: BookmarkRef, o: CallOptions = {}) {
			await api.unbookmark({
				seriesId: numeric(ref.seriesKey),
				volumeId: numeric(ref.volumeKey),
				chapterId: numeric(ref.chapterKey),
				page: ref.page,
				signal: o.signal
			});
		},

		async chapterBookmarks(chapterKey, o): Promise<BookmarkRef[]> {
			const list = await api.chapterBookmarks(numeric(chapterKey), o);
			return list.map((dto) => ({
				chapterKey,
				seriesKey: key(dto.seriesId),
				volumeKey: key(dto.volumeId),
				page: dto.page ?? 0
			}));
		},

		async collections(o): Promise<CollectionInfo[]> {
			return (await api.collections(o)).map((dto) => ({
				key: key(dto.id),
				title: dto.title ?? '',
				summary: dto.summary ?? '',
				itemCount: dto.itemCount ?? 0,
				promoted: dto.promoted ?? false
			}));
		},

		async collectionSeries(collectionKey, req) {
			return page(
				await api.seriesByCollection({ ...req, collectionId: numeric(collectionKey) }),
				series
			);
		},

		async wantToRead(req) {
			return page(await api.wantToRead(req), series);
		}
	};
	return source;
}
