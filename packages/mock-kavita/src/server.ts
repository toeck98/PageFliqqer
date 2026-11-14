// Mock-Kavita-Server (T-010): beantwortet die Endpunkte aus plan.yaml (architecture.api_contract)
// mit synthetischen Daten. Verhalten, das aus dem Kavita-Quelltext belegt ist, ist nachgebildet
// (siehe docs/spikes/T-008-kavita-api.md); Abweichungen sind dort als "nicht bestätigt" markiert.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import {
	EPUB_RESOURCES,
	LIBRARIES,
	LIBRARY_TYPE,
	MANGA_FORMAT,
	MOCK_COLLECTIONS,
	MOCK_WANT_TO_READ,
	READING_LISTS,
	SERIES,
	epubPageBody,
	findChapter,
	seriesPages,
	type ChapterRef,
	type MockChapter,
	type MockSeries
} from './data.ts';
import { renderPage } from './png.ts';

export interface MockOptions {
	/** Auth Key, den der Server akzeptiert. */
	apiKey?: string;
	/** Schlüssel, den das Buch-HTML in Ressourcen-URLs einbettet (Kavita: "image-only"-Schlüssel). */
	imageOnlyKey?: string;
	/** Künstliche Verzögerung je Antwort in Millisekunden. */
	latencyMs?: number;
	/** Anteil (0..1) der Antworten, die mit failStatus fehlschlagen. */
	failRate?: number;
	failStatus?: number;
	/** Bildet die Vermutung nach, dass image/thumbnail den Query-Parameter apiKey als Pflicht behandeln. */
	requireApiKeyQuery?: boolean;
	/** Pfade unter Beachtung der Groß-/Kleinschreibung vergleichen (Kavita selbst tut das nicht). */
	strictCase?: boolean;
	/** Seitengröße der erzeugten Bilder. */
	pageWidth?: number;
	pageHeight?: number;
	now?: () => Date;
	/** Zufallsquelle für failRate (Tests setzen eine feste). */
	random?: () => number;
}

interface Progress {
	pageNum: number;
	bookScrollId: string | null;
	lastModifiedUtc: string;
}

interface ListItem {
	itemId: number;
	chapterId: number;
}

interface ListState {
	id: number;
	title: string;
	summary: string;
	items: ListItem[];
}

interface Result {
	status?: number;
	json?: unknown;
	text?: string;
	body?: Uint8Array;
	type?: string;
	headers?: Record<string, string>;
}

interface Ctx {
	method: string;
	path: string;
	query: URLSearchParams;
	/** Parameter ohne Beachtung der Groß-/Kleinschreibung (wie ASP.NET). */
	q(name: string): string | undefined;
	body: unknown;
	host: string;
	key: string | null;
}

const EPOCH = '0001-01-01T00:00:00';
export const DEFAULT_KEY = 'mock-auth-key-0000000000000000';
export const DEFAULT_IMAGE_ONLY_KEY = 'mock-image-only-key-1111111111';

export function createMockKavita(options: MockOptions = {}) {
	const o = {
		apiKey: DEFAULT_KEY,
		imageOnlyKey: DEFAULT_IMAGE_ONLY_KEY,
		latencyMs: 0,
		failRate: 0,
		failStatus: 500,
		requireApiKeyQuery: false,
		strictCase: false,
		pageWidth: 600,
		pageHeight: 900,
		now: () => new Date(),
		random: Math.random,
		// Ausdrücklich übergebenes undefined (z. B. aus nicht gesetzten Umgebungsvariablen) überschreibt keinen Standardwert.
		...(Object.fromEntries(
			Object.entries(options).filter(([, v]) => v !== undefined)
		) as MockOptions)
	};

	let progress = new Map<number, Progress>();
	let bookmarks: { seriesId: number; volumeId: number; chapterId: number; page: number }[] = [];
	let annotations: Record<string, unknown>[] = [];
	let nextAnnotationId = 1;
	let nextListId = 100;
	let lists: ListState[] = [];
	const imageCache = new Map<string, Buffer>();

	const reset = () => {
		progress = new Map();
		bookmarks = [];
		annotations = [];
		nextAnnotationId = 1;
		nextListId = 100;
		lists = READING_LISTS.map((l) => ({
			id: l.id,
			title: l.title,
			summary: l.summary,
			items: l.chapterIds.map((chapterId, i) => ({ itemId: l.id * 1000 + i + 1, chapterId }))
		}));
	};
	reset();

	const iso = () => o.now().toISOString();
	const pagesRead = (chapterId: number) => progress.get(chapterId)?.pageNum ?? 0;
	const seriesRead = (s: MockSeries) =>
		s.volumes.flatMap((v) => v.chapters).reduce((n, c) => n + pagesRead(c.id), 0);

	// ---- DTO-Bauer (Form nach openapi.json) -------------------------------------------------

	const chapterDto = (r: ChapterRef) => ({
		id: r.chapter.id,
		range: r.chapter.number,
		number: r.chapter.number,
		minNumber: Number(r.chapter.number),
		maxNumber: Number(r.chapter.number),
		sortOrder: Number(r.chapter.number),
		pages: r.chapter.pages,
		isSpecial: false,
		title: r.chapter.title,
		files: [
			{
				id: r.chapter.id,
				filePath: `/mock/${r.series.id}/${r.chapter.id}`,
				pages: r.chapter.pages,
				bytes: r.chapter.pages * 100_000,
				format: r.series.format,
				extension:
					r.series.format === MANGA_FORMAT.Epub
						? '.epub'
						: r.series.format === MANGA_FORMAT.Pdf
							? '.pdf'
							: '.cbz'
			}
		],
		pagesRead: pagesRead(r.chapter.id),
		totalReads: 0,
		volumeId: r.volume.id,
		lastModifiedUtc: iso(),
		titleName: r.chapter.title,
		format: r.series.format
	});

	const volumeDto = (s: MockSeries, v: MockSeries['volumes'][number]) => {
		const refs = v.chapters.map((c) => findChapter(c.id) as ChapterRef);
		return {
			id: v.id,
			minNumber: v.number,
			maxNumber: v.number,
			name: v.name,
			number: v.number,
			pages: v.chapters.reduce((n, c) => n + c.pages, 0),
			pagesRead: v.chapters.reduce((n, c) => n + pagesRead(c.id), 0),
			lastModifiedUtc: iso(),
			seriesId: s.id,
			chapters: refs.map(chapterDto)
		};
	};

	const seriesDto = (s: MockSeries) => ({
		id: s.id,
		name: s.name,
		originalName: s.name,
		localizedName: s.name,
		sortName: s.name,
		pages: seriesPages(s),
		pagesRead: seriesRead(s),
		format: s.format,
		libraryId: s.libraryId,
		libraryName: LIBRARIES.find((l) => l.id === s.libraryId)?.name ?? '',
		created: iso(),
		lastChapterAddedUtc: iso()
	});

	const libraryDto = (l: (typeof LIBRARIES)[number]) => ({
		id: l.id,
		name: l.name,
		type: l.type,
		folders: [],
		includeInDashboard: true,
		includeInSearch: true,
		manageReadingLists: true
	});

	const listDto = (l: ListState) => ({
		id: l.id,
		title: l.title,
		summary: l.summary,
		promoted: false,
		itemCount: l.items.length,
		ageRating: 0,
		ownerUserName: 'mock',
		tags: [],
		canSync: false
	});

	const itemDto = (l: ListState, item: ListItem, order: number) => {
		const r = findChapter(item.chapterId) as ChapterRef;
		return {
			id: item.itemId,
			order,
			chapterId: r.chapter.id,
			seriesId: r.series.id,
			seriesName: r.series.name,
			seriesSortName: r.series.name,
			seriesFormat: r.series.format,
			pagesRead: pagesRead(r.chapter.id),
			pagesTotal: r.chapter.pages,
			chapterNumber: r.chapter.number,
			volumeNumber: String(r.volume.number),
			chapterTitleName: r.chapter.title,
			volumeId: r.volume.id,
			libraryId: r.library.id,
			title: r.chapter.title,
			libraryType: r.library.type,
			libraryName: r.library.name,
			readingListId: l.id,
			fileSize: r.chapter.pages * 100_000,
			isSpecial: false
		};
	};

	// ---- Hilfen ----------------------------------------------------------------------------

	const bad = (status: number, message: string): Result => ({
		status,
		json: { status, title: message }
	});
	const num = (ctx: Ctx, name: string): number | undefined => {
		const v = ctx.q(name);
		return v === undefined || v === '' || Number.isNaN(Number(v)) ? undefined : Number(v);
	};
	const paged = <T>(ctx: Ctx, items: T[]): Result => {
		const page = num(ctx, 'PageNumber') ?? 0;
		const size = num(ctx, 'PageSize') ?? 0;
		const total = items.length;
		if (page <= 0 || size <= 0) return { json: items };
		const totalPages = Math.max(1, Math.ceil(total / size));
		return {
			json: items.slice((page - 1) * size, page * size),
			headers: {
				Pagination: JSON.stringify({
					currentPage: page,
					itemsPerPage: size,
					totalItems: total,
					totalPages
				}),
				'Access-Control-Expose-Headers': 'Pagination'
			}
		};
	};
	const bodyOf = (ctx: Ctx) => (ctx.body ?? {}) as Record<string, unknown>;

	const image = (ref: ChapterRef, page: number, scale = 1): Buffer => {
		const wide = ref.chapter.widePages.includes(page);
		const w = Math.round((wide ? o.pageWidth * 2 : o.pageWidth) * scale);
		const h = Math.round(o.pageHeight * scale);
		const k = `${ref.chapter.id}:${page}:${w}x${h}`;
		let png = imageCache.get(k);
		if (!png) {
			png = renderPage({ width: w, height: h, label: page + 1, hue: ref.chapter.hue });
			imageCache.set(k, png);
		}
		return png;
	};

	const nextInSeries = (r: ChapterRef, step: 1 | -1): number => {
		const flat = r.series.volumes.flatMap((v) => v.chapters);
		const i = flat.findIndex((c) => c.id === r.chapter.id) + step;
		return flat[i]?.id ?? -1;
	};

	/** Paarbildung für das Feld doublePairs: breite Seiten stehen allein, die übrigen paarweise. */
	const doublePairs = (c: MockChapter): Record<string, number> => {
		const out: Record<string, number> = {};
		let spread = 0;
		let open = false;
		for (let i = 0; i < c.pages; i++) {
			if (c.widePages.includes(i)) {
				if (open) spread++;
				open = false;
				out[String(i)] = spread++;
			} else if (open) {
				out[String(i)] = spread++;
				open = false;
			} else {
				out[String(i)] = spread;
				open = true;
			}
		}
		return out;
	};

	const bookPage = (r: ChapterRef, page: number, ctx: Ctx): string => {
		const base = `//${ctx.host}/api/book/${r.chapter.id}/book-resources?apiKey=${o.imageOnlyKey}&file=`;
		const body = epubPageBody(r.chapter, page).replace(
			/RESOURCE:([^"]+)/g,
			(_m, f: string) => base + encodeURIComponent(f)
		);
		const style = `<style>.reading-section p { margin: 0 0 1em; }</style>`;
		return `<div class="book-content"><div class="reading-section">${style}${body}</div></div>`;
	};

	// ---- Routen ----------------------------------------------------------------------------

	type Handler = (ctx: Ctx, m: RegExpMatchArray) => Result | Promise<Result>;
	const routes: { method: string; re: RegExp; handler: Handler }[] = [];
	const route = (method: string, path: string, handler: Handler) => {
		const re = new RegExp(
			`^${path.replace(/\{(\w+)\}/g, '(?<$1>[^/]+)')}$`,
			o.strictCase ? '' : 'i'
		);
		routes.push({ method, re, handler });
	};

	route('GET', '/api/Health', () => ({ text: 'Ok' }));
	route('GET', '/api/Plugin/authkey-expires', () => ({
		json: { expiresAt: new Date(Date.UTC(2099, 0, 1)).toISOString() }
	}));
	route('GET', '/api/Server/server-info-slim', () => ({
		json: {
			installId: 'mock-install',
			isDocker: false,
			kavitaVersion: '0.9.1.22',
			firstInstallVersion: '0.9.1.22'
		}
	}));
	route('GET', '/api/Account/refresh-account', () => ({
		json: { id: 1, username: 'mock', roles: ['Pleb'], kavitaVersion: '0.9.1.22', preferences: {} }
	}));
	route('GET', '/api/Library/libraries', () => ({ json: LIBRARIES.map(libraryDto) }));

	route('POST', '/api/Series/v2', (ctx) => {
		const statements = (bodyOf(ctx).statements ?? []) as { field: number; value?: string }[];
		const libs = statements.filter((s) => s.field === 19).map((s) => Number(s.value));
		const list = SERIES.filter((s) => libs.length === 0 || libs.includes(s.libraryId));
		return paged(ctx, list.map(seriesDto));
	});
	route('POST', '/api/Series/on-deck', (ctx) => {
		const lib = num(ctx, 'libraryId');
		const list = SERIES.filter(
			(s) => (!lib || s.libraryId === lib) && seriesRead(s) > 0 && seriesRead(s) < seriesPages(s)
		);
		return paged(ctx, list.map(seriesDto));
	});
	route('POST', '/api/Series/recently-added-v2', (ctx) =>
		paged(ctx, [...SERIES].sort((a, b) => b.id - a.id).map(seriesDto))
	);
	route('GET', '/api/Series/series-detail', (ctx) => {
		const s = SERIES.find((x) => x.id === num(ctx, 'seriesId'));
		if (!s) return bad(404, 'Series not found');
		const lib = LIBRARIES.find((l) => l.id === s.libraryId);
		return {
			json: {
				specials: [],
				chapters: [],
				volumes: s.volumes.map((v) => volumeDto(s, v)),
				storylineChapters: [],
				libraryType: lib?.type ?? LIBRARY_TYPE.Manga,
				unreadCount: s.volumes.flatMap((v) => v.chapters).filter((c) => pagesRead(c.id) < c.pages)
					.length,
				totalCount: s.volumes.flatMap((v) => v.chapters).length
			}
		};
	});
	route('GET', '/api/Series/volumes', (ctx) => {
		const s = SERIES.find((x) => x.id === num(ctx, 'seriesId'));
		return s ? { json: s.volumes.map((v) => volumeDto(s, v)) } : bad(404, 'Series not found');
	});
	// Vor "/api/Series/{seriesId}" eintragen: Der Router nimmt die erste passende Route.
	route('GET', '/api/Series/series-by-collection', (ctx) => {
		const c = MOCK_COLLECTIONS.find((x) => x.id === num(ctx, 'collectionId'));
		if (!c) return bad(404, 'Collection not found');
		return paged(ctx, SERIES.filter((s) => c.seriesIds.includes(s.id)).map(seriesDto));
	});
	route('GET', '/api/Series/{seriesId}', (_ctx, m) => {
		const s = SERIES.find((x) => x.id === Number(m.groups?.seriesId));
		return s ? { json: seriesDto(s) } : bad(404, 'Series not found');
	});
	route('GET', '/api/Search/search', (ctx) => {
		const needle = (ctx.q('queryString') ?? '').toLowerCase();
		return {
			json: {
				libraries: [],
				series: needle
					? SERIES.filter((s) => s.name.toLowerCase().includes(needle)).map((s) => ({
							...seriesDto(s),
							seriesId: s.id
						}))
					: [],
				collections: [],
				readingLists: lists
					.filter((l) => needle && l.title.toLowerCase().includes(needle))
					.map(listDto),
				persons: [],
				genres: [],
				tags: [],
				files: [],
				chapters: [],
				bookmarks: [],
				annotations: []
			}
		};
	});

	// Cover: kleine erzeugte Bilder
	const cover = (hue: number): Result => ({
		body: renderPage({ width: 200, height: 300, label: hue % 100, hue }),
		type: 'image/png'
	});
	route('GET', '/api/Image/series-cover', (ctx) => cover((num(ctx, 'seriesId') ?? 0) * 50));
	route('GET', '/api/Image/volume-cover', (ctx) => cover((num(ctx, 'volumeId') ?? 0) * 50));
	route('GET', '/api/Image/chapter-cover', (ctx) => cover((num(ctx, 'chapterId') ?? 0) * 7));
	route('GET', '/api/Image/readinglist-cover', (ctx) =>
		cover((num(ctx, 'readingListId') ?? 0) * 90)
	);

	route('GET', '/api/Reader/chapter-info', (ctx) => {
		const r = findChapter(num(ctx, 'chapterId') ?? -1);
		if (!r) return bad(404, 'Chapter not found');
		const dims = ctx.q('includeDimensions') === 'true';
		return {
			json: {
				chapterNumber: r.chapter.number,
				volumeNumber: String(r.volume.number),
				volumeId: r.volume.id,
				seriesName: r.series.name,
				seriesFormat: r.series.format,
				seriesId: r.series.id,
				libraryId: r.library.id,
				libraryType: r.library.type,
				chapterTitle: r.chapter.title,
				pages: r.chapter.pages,
				fileName: `${r.chapter.id}`,
				isSpecial: false,
				subtitle: '',
				title: r.series.name,
				seriesTotalPages: seriesPages(r.series),
				seriesTotalPagesRead: seriesRead(r.series),
				seriesPublicationStatus: 0,
				pageDimensions: dims
					? Array.from({ length: r.chapter.pages }, (_, i) => {
							const wide = r.chapter.widePages.includes(i);
							return {
								width: wide ? o.pageWidth * 2 : o.pageWidth,
								height: o.pageHeight,
								pageNumber: i,
								fileName: `${i}.png`,
								isWide: wide
							};
						})
					: [],
				// Gemessen (T-008): ein Objekt {"0": Zahl, …}, kein Array. Der Wert ist hier die laufende Nummer
				// der Doppelseite (Annahme; die Bedeutung des Werts ist am echten Server nicht belegt).
				doublePairs: dims ? doublePairs(r.chapter) : {}
			}
		};
	});
	route('GET', '/api/Reader/image', (ctx) => {
		const r = findChapter(num(ctx, 'chapterId') ?? -1);
		if (!r) return bad(404, 'Chapter not found');
		if (o.requireApiKeyQuery && !ctx.query.has('apiKey') && !ctx.query.has('apikey')) {
			return {
				status: 400,
				json: { errors: { apiKey: ['The apiKey field is required.'] }, status: 400 }
			};
		}
		const page = Math.max(0, num(ctx, 'page') ?? 0);
		if (page >= r.chapter.pages) return bad(404, 'Page not found');
		return {
			body: image(r, page),
			type: 'image/png',
			headers: { 'Cache-Control': 'private, max-age=3' }
		};
	});
	route('GET', '/api/Reader/thumbnail', (ctx) => {
		const r = findChapter(num(ctx, 'chapterId') ?? -1);
		if (!r) return bad(404, 'Chapter not found');
		if (o.requireApiKeyQuery && !ctx.query.has('apiKey') && !ctx.query.has('apikey')) {
			return {
				status: 400,
				json: { errors: { apiKey: ['The apiKey field is required.'] }, status: 400 }
			};
		}
		const page = Math.max(0, Math.min(num(ctx, 'pageNum') ?? 0, r.chapter.pages - 1));
		return { body: image(r, page, 0.2), type: 'image/png' };
	});

	// Fortschritt: Semantik aus ReaderService.SaveReadingProgress (Kavita-Quelltext)
	route('GET', '/api/Reader/get-progress', (ctx) => {
		const r = findChapter(num(ctx, 'chapterId') ?? -1);
		if (!r) return bad(404, 'Chapter not found');
		const p = progress.get(r.chapter.id);
		return {
			json: {
				volumeId: r.volume.id,
				chapterId: r.chapter.id,
				pageNum: p?.pageNum ?? 0,
				seriesId: r.series.id,
				libraryId: r.library.id,
				bookScrollId: p?.bookScrollId ?? null,
				lastModifiedUtc: p?.lastModifiedUtc ?? EPOCH
			}
		};
	});
	route('POST', '/api/Reader/progress', (ctx) => {
		const b = bodyOf(ctx);
		const r = findChapter(Number(b.chapterId));
		if (!r) return bad(400, 'Chapter not found');
		const total = r.chapter.pages;
		const pageNum = Math.min(Math.max(Number(b.pageNum) || 0, 0), total); // auf 0..Seitenzahl begrenzen
		const scroll = typeof b.bookScrollId === 'string' ? b.bookScrollId : null;
		const old = progress.get(r.chapter.id);
		if (!old && pageNum === 0) return { json: true }; // kein leerer Eintrag
		if (old && old.pageNum === pageNum && old.bookScrollId === scroll) return { json: true }; // unverändert: Zeitstempel bleibt
		// lastModifiedUtc aus dem Body wird ignoriert; der Server setzt den Zeitpunkt selbst.
		progress.set(r.chapter.id, { pageNum, bookScrollId: scroll, lastModifiedUtc: iso() });
		return { json: true };
	});
	route('GET', '/api/Reader/continue-point', (ctx) => {
		const s = SERIES.find((x) => x.id === num(ctx, 'seriesId'));
		if (!s) return bad(404, 'Series not found');
		const flat = s.volumes.flatMap((v) => v.chapters.map((c) => findChapter(c.id) as ChapterRef));
		const next = flat.find((r) => pagesRead(r.chapter.id) < r.chapter.pages) ?? flat[0];
		return next ? { json: chapterDto(next) } : bad(404, 'No chapter');
	});
	route('GET', '/api/Reader/next-chapter', (ctx) => {
		const r = findChapter(num(ctx, 'currentChapterId') ?? -1);
		return { json: r ? nextInSeries(r, 1) : -1 };
	});
	route('GET', '/api/Reader/prev-chapter', (ctx) => {
		const r = findChapter(num(ctx, 'currentChapterId') ?? -1);
		return { json: r ? nextInSeries(r, -1) : -1 };
	});
	route('POST', '/api/Reader/mark-chapter-read', (ctx) => {
		const r = findChapter(Number(bodyOf(ctx).chapterId));
		if (!r) return bad(400, 'Chapter not found');
		progress.set(r.chapter.id, {
			pageNum: r.chapter.pages,
			bookScrollId: null,
			lastModifiedUtc: iso()
		});
		return { text: '' };
	});
	// Gelesen-Status (T-606): "gelesen" setzt den Stand auf die Seitenzahl, "ungelesen" löscht ihn.
	const markChapters = (chapterIds: number[], read: boolean) => {
		for (const id of chapterIds) {
			const r = findChapter(id);
			if (!r) continue;
			if (read) {
				progress.set(id, { pageNum: r.chapter.pages, bookScrollId: null, lastModifiedUtc: iso() });
			} else {
				progress.delete(id);
			}
		}
	};
	const chaptersOfSeries = (seriesId: number) =>
		(SERIES.find((x) => x.id === seriesId)?.volumes ?? []).flatMap((v) =>
			v.chapters.map((c) => c.id)
		);
	const chaptersOfVolume = (volumeId: number) =>
		SERIES.flatMap((x) => x.volumes)
			.filter((v) => v.id === volumeId)
			.flatMap((v) => v.chapters.map((c) => c.id));
	route('POST', '/api/Reader/mark-read', (ctx) => {
		const id = Number(bodyOf(ctx).seriesId);
		if (!SERIES.some((x) => x.id === id)) return bad(400, 'Series not found');
		markChapters(chaptersOfSeries(id), true);
		return { text: '' };
	});
	route('POST', '/api/Reader/mark-unread', (ctx) => {
		const id = Number(bodyOf(ctx).seriesId);
		if (!SERIES.some((x) => x.id === id)) return bad(400, 'Series not found');
		markChapters(chaptersOfSeries(id), false);
		return { text: '' };
	});
	route('POST', '/api/Reader/mark-volume-read', (ctx) => {
		markChapters(chaptersOfVolume(Number(bodyOf(ctx).volumeId)), true);
		return { text: '' };
	});
	route('POST', '/api/Reader/mark-volume-unread', (ctx) => {
		markChapters(chaptersOfVolume(Number(bodyOf(ctx).volumeId)), false);
		return { text: '' };
	});
	route('POST', '/api/Reader/mark-multiple-unread', (ctx) => {
		const b = bodyOf(ctx);
		const chapterIds = Array.isArray(b.chapterIds) ? b.chapterIds.map(Number) : [];
		const volumeIds = Array.isArray(b.volumeIds) ? b.volumeIds.map(Number) : [];
		markChapters([...chapterIds, ...volumeIds.flatMap(chaptersOfVolume)], false);
		return { text: '' };
	});
	route('POST', '/api/Reader/bookmark', (ctx) => {
		const b = bodyOf(ctx) as {
			seriesId: number;
			volumeId: number;
			chapterId: number;
			page: number;
		};
		if (!bookmarks.some((x) => x.chapterId === b.chapterId && x.page === b.page))
			bookmarks.push({
				seriesId: b.seriesId,
				volumeId: b.volumeId,
				chapterId: b.chapterId,
				page: b.page
			});
		return { text: '' };
	});
	route('POST', '/api/Reader/unbookmark', (ctx) => {
		const b = bodyOf(ctx) as { chapterId: number; page: number };
		bookmarks = bookmarks.filter((x) => !(x.chapterId === b.chapterId && x.page === b.page));
		return { text: '' };
	});
	route('GET', '/api/Reader/chapter-bookmarks', (ctx) => ({
		json: bookmarks
			.filter((x) => x.chapterId === num(ctx, 'chapterId'))
			.map((x, i) => ({ id: i + 1, imageOffset: 0, ...x }))
	}));

	// EPUB (Form des Buch-HTML nach BookService: Ressourcen-URLs mit Image-only-Schlüssel, Pfad "book/")
	const epub = (m: RegExpMatchArray): ChapterRef | undefined => {
		const r = findChapter(Number(m.groups?.chapterId));
		return r && r.series.format === MANGA_FORMAT.Epub ? r : undefined;
	};
	route('GET', '/api/Book/{chapterId}/book-info', (_c, m) => {
		const r = epub(m);
		if (!r) return bad(404, 'Not an epub');
		return {
			json: {
				bookTitle: r.chapter.title,
				seriesId: r.series.id,
				volumeId: r.volume.id,
				seriesFormat: r.series.format,
				seriesName: r.series.name,
				chapterNumber: r.chapter.number,
				volumeNumber: String(r.volume.number),
				libraryId: r.library.id,
				pages: r.chapter.pages,
				isSpecial: false,
				chapterTitle: r.chapter.title,
				seriesPublicationStatus: 0
			}
		};
	});
	route('GET', '/api/Book/{chapterId}/chapters', (_c, m) => {
		const r = epub(m);
		if (!r) return bad(404, 'Not an epub');
		return {
			json: Array.from({ length: r.chapter.pages }, (_, i) => ({
				title: `Abschnitt ${i + 1}`,
				part: `kap-${i}`,
				page: i,
				children: []
			}))
		};
	});
	route('GET', '/api/Book/{chapterId}/book-page', (ctx, m) => {
		const r = epub(m);
		if (!r) return bad(404, 'Not an epub');
		const page = num(ctx, 'page') ?? 0;
		if (page < 0 || page >= r.chapter.pages) return bad(404, 'Page not found');
		// Gemessen (T-008): rohes HTML als Text, kein JSON-String.
		return { text: bookPage(r, page, ctx), type: 'text/html; charset=utf-8' };
	});
	route('GET', '/api/Book/{chapterId}/book-resources', (ctx, m) => {
		if (!epub(m)) return bad(404, 'Not an epub');
		const res = EPUB_RESOURCES[ctx.q('file') ?? ''];
		return res ? { text: res.body, type: res.type } : bad(404, 'Resource not found');
	});

	// Größenabschätzung (synthetisch: 100 kB je Seite)
	route('GET', '/api/Download/chapter-size', (ctx) => {
		const r = findChapter(num(ctx, 'chapterId') ?? -1);
		return r ? { json: r.chapter.pages * 100_000 } : bad(404, 'Chapter not found');
	});
	route('GET', '/api/Download/volume-size', (ctx) => {
		const v = SERIES.flatMap((s) => s.volumes).find((x) => x.id === num(ctx, 'volumeId'));
		return v
			? { json: v.chapters.reduce((n, c) => n + c.pages, 0) * 100_000 }
			: bad(404, 'Volume not found');
	});
	route('GET', '/api/Download/series-size', (ctx) => {
		const s = SERIES.find((x) => x.id === num(ctx, 'seriesId'));
		return s ? { json: seriesPages(s) * 100_000 } : bad(404, 'Series not found');
	});
	route('GET', '/api/Download/readinglist-size', (ctx) => {
		const l = lists.find((x) => x.id === num(ctx, 'readingListId'));
		return l
			? {
					json:
						l.items.reduce((n, i) => n + (findChapter(i.chapterId)?.chapter.pages ?? 0), 0) *
						100_000
				}
			: bad(404, 'List not found');
	});

	// Sammlungen und Merkliste (T-606): feste, frei erfundene Zuordnung zu den Mock-Serien
	route('GET', '/api/Collection', () => ({
		json: MOCK_COLLECTIONS.map((c) => ({
			id: c.id,
			title: c.title,
			summary: '',
			promoted: false,
			itemCount: c.seriesIds.length,
			owner: 'mock'
		}))
	}));
	route('POST', '/api/want-to-read/v2', (ctx) =>
		paged(ctx, SERIES.filter((s) => MOCK_WANT_TO_READ.includes(s.id)).map(seriesDto))
	);

	// Leselisten
	route('POST', '/api/ReadingList/lists', (ctx) => paged(ctx, lists.map(listDto)));
	route('GET', '/api/ReadingList/items', (ctx) => {
		const l = lists.find((x) => x.id === num(ctx, 'readingListId'));
		return l ? { json: l.items.map((it, i) => itemDto(l, it, i)) } : bad(404, 'List not found');
	});
	route('GET', '/api/ReadingList/next-chapter', (ctx) => stepInList(ctx, 1));
	route('GET', '/api/ReadingList/prev-chapter', (ctx) => stepInList(ctx, -1));
	route('GET', '/api/ReadingList', (ctx) => {
		const l = lists.find((x) => x.id === num(ctx, 'readingListId'));
		return l ? { json: listDto(l) } : bad(404, 'List not found');
	});
	function stepInList(ctx: Ctx, step: 1 | -1): Result {
		const l = lists.find((x) => x.id === num(ctx, 'readingListId'));
		if (!l) return bad(404, 'List not found');
		const i = l.items.findIndex((x) => x.chapterId === num(ctx, 'currentChapterId')) + step;
		return { json: l.items[i]?.chapterId ?? -1 };
	}
	route('POST', '/api/ReadingList/create', (ctx) => {
		const l: ListState = {
			id: nextListId++,
			title: String(bodyOf(ctx).title ?? ''),
			summary: '',
			items: []
		};
		lists.push(l);
		return { json: listDto(l) };
	});
	route('POST', '/api/ReadingList/update-by-chapter', (ctx) => {
		const b = bodyOf(ctx);
		const l = lists.find((x) => x.id === Number(b.readingListId));
		if (!l || !findChapter(Number(b.chapterId))) return bad(400, 'Unknown list or chapter');
		l.items.push({
			itemId: l.id * 1000 + l.items.length + 1 + 500,
			chapterId: Number(b.chapterId)
		});
		return { text: '' };
	});
	route('POST', '/api/ReadingList/update-position', (ctx) => {
		const b = bodyOf(ctx);
		const l = lists.find((x) => x.id === Number(b.readingListId));
		const from = l?.items.findIndex((x) => x.itemId === Number(b.readingListItemId)) ?? -1;
		if (!l || from < 0) return bad(400, 'Unknown list or item');
		const [item] = l.items.splice(from, 1);
		l.items.splice(
			Math.min(Math.max(Number(b.toPosition) || 0, 0), l.items.length),
			0,
			item as ListItem
		);
		return { text: '' };
	});
	route('POST', '/api/ReadingList/delete-item', (ctx) => {
		const b = bodyOf(ctx);
		const l = lists.find((x) => x.id === Number(b.readingListId));
		if (!l) return bad(400, 'Unknown list');
		l.items = l.items.filter((x) => x.itemId !== Number(b.readingListItemId));
		return { text: '' };
	});

	route('POST', '/api/Rating/series', () => ({ text: '' }));
	route('POST', '/api/Rating/chapter', () => ({ text: '' }));

	// Markierungen (EPUB, optional)
	route('GET', '/api/Annotation/all', (ctx) => ({
		json: annotations.filter((a) => a.chapterId === num(ctx, 'chapterId'))
	}));
	route('POST', '/api/Annotation/create', (ctx) => {
		const a = { ...bodyOf(ctx), id: nextAnnotationId++, createdUtc: iso(), lastModifiedUtc: iso() };
		annotations.push(a);
		return { json: a };
	});
	route('POST', '/api/Annotation/update', (ctx) => {
		const b = bodyOf(ctx);
		const i = annotations.findIndex((a) => a.id === b.id);
		if (i < 0) return bad(404, 'Annotation not found');
		annotations[i] = { ...b, lastModifiedUtc: iso() };
		return { json: annotations[i] };
	});
	route('DELETE', '/api/Annotation', (ctx) => {
		annotations = annotations.filter((a) => a.id !== num(ctx, 'annotationId'));
		return { text: '' };
	});

	// ---- Steuerung (nur Tests und Entwicklung) ---------------------------------------------

	const control = (ctx: Ctx): Result | undefined => {
		if (!ctx.path.startsWith('/__mock/')) return undefined;
		const b = bodyOf(ctx);
		if (ctx.path === '/__mock/reset' && ctx.method === 'POST') {
			reset();
			return { json: { ok: true } };
		}
		if (ctx.path === '/__mock/config' && ctx.method === 'POST') {
			for (const k of ['latencyMs', 'failRate', 'failStatus', 'requireApiKeyQuery'] as const) {
				if (k in b) (o as Record<string, unknown>)[k] = b[k];
			}
			return {
				json: {
					latencyMs: o.latencyMs,
					failRate: o.failRate,
					failStatus: o.failStatus,
					requireApiKeyQuery: o.requireApiKeyQuery
				}
			};
		}
		if (ctx.path === '/__mock/state' && ctx.method === 'GET') {
			return {
				json: { progress: Object.fromEntries(progress), bookmarks, lists: lists.map(listDto) }
			};
		}
		return bad(404, 'Unknown control endpoint');
	};

	// ---- HTTP ------------------------------------------------------------------------------

	const authorized = (ctx: Ctx): boolean => {
		const key = ctx.key;
		if (!key) return false;
		if (key === o.apiKey) return true;
		// Der Image-only-Schlüssel gilt nur für Bilder und Buch-Ressourcen.
		return (
			key === o.imageOnlyKey &&
			/\/(book-resources|Reader\/image|Reader\/thumbnail)$/i.test(ctx.path)
		);
	};

	async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
		const url = new URL(req.url ?? '/', 'http://mock.invalid');
		const lowered = new Map<string, string>();
		for (const [k, v] of url.searchParams)
			if (!lowered.has(k.toLowerCase())) lowered.set(k.toLowerCase(), v);

		let body: unknown;
		if (req.method === 'POST' || req.method === 'PUT' || req.method === 'DELETE') {
			const chunks: Buffer[] = [];
			for await (const c of req) chunks.push(c as Buffer);
			const raw = Buffer.concat(chunks).toString('utf8');
			if (raw) {
				try {
					body = JSON.parse(raw);
				} catch {
					return send(res, bad(400, 'Invalid JSON body'));
				}
			}
		}
		// Schlüssel: Query vor Header vor Route, wie AuthKeyAuthenticationHandler.ExtractAuthKey
		const headerKey = req.headers['x-api-key'];
		const key = url.searchParams.has('apiKey')
			? (url.searchParams.get('apiKey') ?? '')
			: typeof headerKey === 'string'
				? headerKey
				: null;
		const ctx: Ctx = {
			method: req.method ?? 'GET',
			path: url.pathname,
			query: url.searchParams,
			q: (n) => lowered.get(n.toLowerCase()),
			body,
			host: req.headers.host ?? 'localhost',
			key: key === '' ? null : key
		};

		// Einzelfall-Fehler per Header: x-mock-delay (ms), x-mock-status (Statuscode)
		const delay = Number(req.headers['x-mock-delay'] ?? o.latencyMs);
		if (delay > 0) await new Promise((r) => setTimeout(r, delay));
		const forced = Number(req.headers['x-mock-status']);
		if (forced) return send(res, bad(forced, 'Injected failure'));
		if (o.failRate > 0 && !ctx.path.startsWith('/__mock/') && o.random() < o.failRate)
			return send(res, bad(o.failStatus, 'Injected failure'));

		const ctl = control(ctx);
		if (ctl) return send(res, ctl);

		const hit = routes
			.map((r) => ({ r, m: ctx.path.match(r.re) }))
			.find((x) => x.m && x.r.method === ctx.method);
		if (!hit || !hit.m) {
			const known = routes.some((r) => r.re.test(ctx.path));
			return send(res, bad(known ? 405 : 404, known ? 'Method not allowed' : 'Not found'));
		}
		if (ctx.path.toLowerCase() !== '/api/health' && !authorized(ctx))
			return send(res, bad(401, 'Unauthorized'));
		try {
			send(res, await hit.r.handler(ctx, hit.m));
		} catch (e) {
			send(res, bad(500, e instanceof Error ? e.message : 'Internal error'));
		}
	}

	function send(res: ServerResponse, r: Result): void {
		const status = r.status ?? 200;
		const headers: Record<string, string> = { ...r.headers };
		let payload: Uint8Array | string;
		if (r.body) {
			headers['Content-Type'] = r.type ?? 'application/octet-stream';
			payload = r.body;
		} else if (r.text !== undefined) {
			headers['Content-Type'] = r.type ?? 'text/plain; charset=utf-8';
			payload = r.text;
		} else {
			headers['Content-Type'] = 'application/json; charset=utf-8';
			payload = JSON.stringify(r.json ?? null);
		}
		res.writeHead(status, headers);
		res.end(payload);
	}

	const server: Server = createServer((req, res) => {
		handle(req, res).catch((e) =>
			send(res, bad(500, e instanceof Error ? e.message : 'Internal error'))
		);
	});

	return {
		server,
		options: o,
		reset,
		listen(port = 0, host = '127.0.0.1'): Promise<number> {
			return new Promise((resolve) =>
				server.listen(port, host, () => resolve((server.address() as { port: number }).port))
			);
		},
		close(): Promise<void> {
			return new Promise((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
		}
	};
}
