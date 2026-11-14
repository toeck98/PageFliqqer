// OPDS als zweite Implementierung von ContentSource (D-20, D-21, T-904).
//
// Der Browser spricht nur die festen Proxy-Routen /opds/{name}/ an (plan.yaml: architecture.proxy). Kavitas OPDS-
// Server bekommt den Auth Key im Header x-api-key (Caddy setzt ihn in den Pfad ein); weitere Server bekommen
// optional Authorization (Basic). Kein Schlüssel steht je in einer Adresse; das Katalogmodell (lib/opds/catalog.ts)
// enthält nur umgeschriebene Adressen.
//
// Die Quelle hat keine feste Gliederung in Bibliothek, Serie und Band: Der Katalog wird entlang der Feeds
// durchsucht (catalog.load). Lesbar sind Einträge mit Page-Streaming-Link (FR-904); alles andere ist gekennzeichnet,
// aber nicht lesbar (FR-908 ist eine Ausbaustufe).
//
// Lesestand: siehe opds-progress.ts. saveProgress wird nie an den Bildabruf gehängt; der Lesestand läuft nur über
// die Outbox (D-21).

import {
	buildCatalogFeed,
	parseCachedFeed,
	type CatalogEntry,
	type CatalogFeed
} from '#lib/opds/catalog.ts';
import { sourceStartUrl, type OpdsFlavor, type SourceRoute } from '#lib/opds/links.ts';
import { OpdsParseError, parseFeed } from '#lib/opds/parse.ts';
import { readSearchDescription, searchTarget } from '#lib/opds/search.ts';
import type { Repos } from '#lib/storage/repos/index.ts';
import type { ChapterRecord, SourceRecord } from '#lib/storage/schema.ts';
import {
	ClientError,
	NotFoundError,
	OfflineError,
	RequestTimeoutError,
	ServerError,
	UnauthorizedError,
	UnsupportedError,
	isAbortError
} from './errors.ts';
import { makeKey, type ContentKey } from './keys.ts';
import { buildUnit, pageUrl, unitToReadable, type UnitRecord } from './opds-pages.ts';
import { toNativeKey } from './opds-progress.ts';
import {
	NO_CAPABILITIES,
	type CallOptions,
	type ContentSource,
	type ResultPage,
	type SourceCapabilities,
	type SourceProgress,
	type SourceStatus
} from './types.ts';

/** Der Name der Quellenkennung ist "opds-<Name der Route>" (Kleinbuchstaben, Ziffern, Bindestrich). */
export const OPDS_ID_PREFIX = 'opds-';

export const sourceIdForRoute = (name: string): string => `${OPDS_ID_PREFIX}${name}`;

export const OPDS_TIMEOUT_MS = 30_000;

/** Fähigkeiten einer OPDS-Quelle (D-20). */
export function opdsCapabilities(flavor: OpdsFlavor, search: boolean): SourceCapabilities {
	return {
		...NO_CAPABILITIES,
		pageStreaming: true,
		search,
		// Nur Kavitas Quelle meldet den Stand über die native Schnittstelle zurück (D-21).
		progressSync: flavor === 'kavita'
	};
}

// ---- Speicher ----------------------------------------------------------------------------------

/** Was die Quelle lokal ablegt: lesbare Einheiten und zwischengespeicherte Feeds. */
export interface OpdsStore {
	getUnit(key: ContentKey): Promise<UnitRecord | undefined>;
	/** Speichert Einheiten (und ihre Kapitel-Datensätze für Reihenfolge und Offline-Navigation). */
	putUnits(units: readonly UnitRecord[], now: number): Promise<void>;
	/** Einheiten einer Serie in Lesereihenfolge. */
	siblings(seriesKey: ContentKey): Promise<{ key: ContentKey; order: number }[]>;
	getFeed(sourceId: string, url: string): Promise<string | undefined>;
	putFeed(sourceId: string, url: string, json: string, now: number): Promise<void>;
}

const unitSettingKey = (key: ContentKey): string => `opds-unit:${key}`;

/** Speicher auf den Repositories der App: Einheiten in settings, Kapitel in chapters, Feeds in catalogCache. */
export function createRepoStore(
	repos: Pick<Repos, 'settings' | 'chapters' | 'catalogCache'>
): OpdsStore {
	return {
		getUnit: (key) => repos.settings.get<UnitRecord>(unitSettingKey(key)),
		async putUnits(units, now) {
			const chapters: ChapterRecord[] = units.map((u) => ({
				id: u.key,
				volumeId: u.volumeKey,
				seriesId: u.seriesKey,
				libraryId: u.libraryKey,
				number: '',
				title: u.title,
				pages: u.pages,
				format: 'image',
				fetchedAt: now,
				sortOrder: u.order,
				isSpecial: false,
				pagesRead: u.lastReadPage ?? undefined
			}));
			// Bereits bekannte Kapitel behalten ihre Zusatzfelder (z. B. gelesene Seiten).
			const known = await repos.chapters.getMany(chapters.map((c) => c.id));
			await repos.chapters.putMany(chapters.map((c, i) => ({ ...known[i], ...c })));
			for (const unit of units) await repos.settings.set(unitSettingKey(unit.key), unit);
		},
		async siblings(seriesKey) {
			const chapters = await repos.chapters.bySeries(seriesKey);
			return chapters
				.map((c) => ({ key: c.id, order: c.sortOrder ?? 0 }))
				.sort(
					(a, b) => a.order - b.order || a.key.localeCompare(b.key, undefined, { numeric: true })
				);
		},
		async getFeed(sourceId, url) {
			return (await repos.catalogCache.get(sourceId, url))?.feed;
		},
		async putFeed(sourceId, url, json, now) {
			await repos.catalogCache.put({ sourceId, url, feed: json, fetchedAt: now });
		}
	};
}

// ---- Quelle ------------------------------------------------------------------------------------

export interface OpdsSourceOptions {
	/** Quellenkennung, z. B. "opds-kavita". */
	id: string;
	name: string;
	flavor: OpdsFlavor;
	/** Proxy-Präfix, z. B. "/opds/kavita". */
	proxyPrefix: string;
	/** Header für jeden Abruf (x-api-key oder Authorization); darf leer sein. Wird nie protokolliert. */
	authHeaders(): Record<string, string> | Promise<Record<string, string>>;
	store: OpdsStore;
	fetch?: typeof fetch;
	/** Herkunft der App; absolute Adressen dorthin gelten als eigene. */
	ownOrigin?: string;
	now?: () => number;
	/** Breite für {maxWidth} (Bildschirm und Zoomstufe); undefined: volle Größe. */
	maxWidth?: () => number | undefined;
	/** Die native Kavita-Quelle für den Lesestand (nur Flavor 'kavita'). */
	nativeSource?: () => ContentSource | undefined;
	/** Ob der Server eine Suche anbietet (aus dem Startkatalog; gespeichert im Quellen-Datensatz). */
	search?: boolean;
	onUnauthorized?: () => void;
	timeoutMs?: number;
}

export interface LoadedFeed {
	feed: CatalogFeed;
	/** Der Feed stammt aus dem Zwischenspeicher, weil der Server nicht erreichbar war. */
	fromCache: boolean;
}

export interface OpdsCatalog {
	/** Startadresse der Quelle. */
	start(): string;
	/** Lädt einen Feed (Netz zuerst, bei fehlendem Netz der Zwischenspeicher) und merkt sich die lesbaren Einträge. */
	load(url: string, options?: CallOptions & { orderBase?: number }): Promise<LoadedFeed>;
	/** Lädt ein Bild (Cover) mit den Zugangsdaten der Quelle. */
	image(url: string, options?: CallOptions): Promise<Blob>;
	/** Sucht über die OpenSearch-Beschreibung, auf die `descriptionUrl` zeigt. */
	search(descriptionUrl: string, query: string, options?: CallOptions): Promise<LoadedFeed>;
}

export type OpdsSource = ContentSource & {
	readonly flavor: OpdsFlavor;
	readonly proxyPrefix: string;
	readonly catalog: OpdsCatalog;
};

function statusError(status: number, where: string): Error {
	const text = `${where} lieferte Status ${status}`;
	if (status === 401 || status === 403) return new UnauthorizedError(text, status);
	if (status === 404) return new NotFoundError(text, status);
	if (status >= 500) return new ServerError(text, status);
	return new ClientError(text, status);
}

/** Nur Pfade auf dem eigenen Host: aus Feeds stammen sie von resolveLink, hier bleibt es eine zweite Sperre. */
function assertOwnPath(url: string): void {
	if (!url.startsWith('/') || url.startsWith('//')) {
		throw new ClientError('Adresse liegt nicht auf dem eigenen Host', 400);
	}
}

export function createOpdsSource(options: OpdsSourceOptions): OpdsSource {
	const { id, flavor, store } = options;
	const fetchFn = options.fetch ?? ((input, init) => fetch(input, init));
	const now = options.now ?? (() => Date.now());
	const timeoutMs = options.timeoutMs ?? OPDS_TIMEOUT_MS;
	const route: SourceRoute = {
		flavor,
		proxyPrefix: options.proxyPrefix,
		ownOrigin: options.ownOrigin
	};
	const capabilities = opdsCapabilities(flavor, options.search ?? false);

	async function request(
		url: string,
		accept: string,
		o: CallOptions,
		where: string
	): Promise<Response> {
		assertOwnPath(url);
		const timeout = AbortSignal.timeout(timeoutMs);
		const signal = o.signal ? AbortSignal.any([o.signal, timeout]) : timeout;
		let response: Response;
		try {
			response = await fetchFn(url, {
				headers: { ...(await options.authHeaders()), accept },
				signal
			});
		} catch (error) {
			if (o.signal?.aborted) throw error;
			if (timeout.aborted || isAbortError(error)) {
				throw new RequestTimeoutError(`${where}: Zeitlimit überschritten`);
			}
			throw new OfflineError(`${where}: keine Verbindung`, undefined, { cause: error });
		}
		if (!response.ok) {
			if (response.status === 401) options.onUnauthorized?.();
			throw statusError(response.status, where);
		}
		return response;
	}

	async function text(url: string, accept: string, o: CallOptions, where: string): Promise<string> {
		return (await request(url, accept, o, where)).text();
	}

	async function remember(feed: CatalogFeed, orderBase: number): Promise<void> {
		const units: UnitRecord[] = [];
		feed.entries.forEach((entry, index) => {
			const unit = buildUnit(id, flavor, feed.url, entry, orderBase + index);
			if (unit) units.push(unit);
		});
		if (units.length > 0) await store.putUnits(units, now());
	}

	async function loadFeed(
		url: string,
		o: CallOptions & { orderBase?: number } = {}
	): Promise<LoadedFeed> {
		try {
			const body = await text(
				url,
				'application/atom+xml, application/xml;q=0.9, */*;q=0.1',
				o,
				'OPDS-Feed'
			);
			let feed: CatalogFeed;
			try {
				feed = buildCatalogFeed(route, url, parseFeed(body));
			} catch (error) {
				if (error instanceof OpdsParseError) throw new ServerError('OPDS-Feed nicht lesbar', 200);
				throw error;
			}
			// Gespeichert wird das umgeschriebene Modell, nie der Roh-Feed (er trägt bei Kavita den Schlüssel).
			await store.putFeed(id, url, JSON.stringify(feed), now());
			await remember(feed, o.orderBase ?? 0);
			return { feed, fromCache: false };
		} catch (error) {
			if (!(error instanceof OfflineError)) throw error;
			const cached = parseCachedFeed((await store.getFeed(id, url)) ?? '');
			if (!cached) throw error;
			return { feed: cached, fromCache: true };
		}
	}

	const emptyPage = <T>(request: { pageNumber: number; pageSize: number }): ResultPage<T> => ({
		items: [],
		pageNumber: request.pageNumber,
		pageSize: request.pageSize,
		totalItems: 0,
		totalPages: 0
	});

	const unsupported = (capability: keyof SourceCapabilities): never => {
		throw new UnsupportedError(capability, id);
	};

	async function unitOf(key: ContentKey): Promise<UnitRecord> {
		const unit = await store.getUnit(key);
		if (!unit) throw new NotFoundError(`Einheit ${key} ist in der Quelle nicht bekannt`, 404);
		return unit;
	}

	const nativeFor = (): ContentSource => {
		const native = options.nativeSource?.();
		if (!native) throw new UnsupportedError('progressSync', id);
		return native;
	};
	const fromNative = (key: ContentKey): ContentKey => makeKey(id, key.slice(key.indexOf(':') + 1));

	const catalog: OpdsCatalog = {
		start: () => sourceStartUrl(options.proxyPrefix),
		load: loadFeed,
		async image(url, o = {}) {
			return (await request(url, 'image/*,*/*;q=0.5', o, 'Bild')).blob();
		},
		async search(descriptionUrl, query, o = {}) {
			const description = readSearchDescription(
				await text(
					descriptionUrl,
					'application/opensearchdescription+xml, */*;q=0.5',
					o,
					'OpenSearch'
				)
			);
			const target = searchTarget(route, descriptionUrl, description, query);
			if (!target.ok) {
				throw new ClientError(`Suche nicht möglich (${target.reason})`, 400);
			}
			return loadFeed(target.url, o);
		}
	};

	const source: OpdsSource = {
		id,
		kind: 'opds',
		name: options.name,
		capabilities,
		flavor,
		proxyPrefix: options.proxyPrefix,
		catalog,

		async status(o = {}): Promise<SourceStatus> {
			await loadFeed(catalog.start(), o);
			// OPDS meldet weder Version noch Benutzer noch Ablauf des Schlüssels.
			return { version: null, username: null, keyExpiresAt: null };
		},

		libraries: () => Promise.resolve([]),
		series: (req) => Promise.resolve(emptyPage(req)),
		onDeck: (req) => Promise.resolve(emptyPage(req)),
		recentlyAdded: (req) => Promise.resolve(emptyPage(req)),
		seriesDetail: (seriesKey) =>
			Promise.reject(new NotFoundError(`OPDS kennt keine Serien (${seriesKey})`, 404)),

		async search(query, o = {}) {
			const start = (await loadFeed(catalog.start(), o)).feed;
			if (!start.searchUrl) return [];
			const { feed } = await catalog.search(start.searchUrl, query, o);
			return feed.entries
				.filter((entry) => entry.kind === 'readable' || entry.kind === 'navigation')
				.map((entry: CatalogEntry) => ({
					seriesKey: makeKey(id, entry.id || 'x'),
					libraryKey: makeKey(id, 'root'),
					name: entry.title,
					libraryName: options.name,
					format: 'image' as const
				}));
		},

		async cover(ref, o) {
			const unit = await unitOf(ref.key);
			if (!unit.coverUrl) throw new NotFoundError('Kein Cover', 404);
			return catalog.image(unit.coverUrl, o);
		},

		async describeUnit(chapterKey) {
			return unitToReadable(await unitOf(chapterKey));
		},

		async fetchPage(chapterKey, page, o = {}) {
			const unit = await unitOf(chapterKey);
			// Nie saveProgress: der Lesestand läuft allein über die Outbox (D-21, FR-906).
			const url = pageUrl(unit, page, options.maxWidth?.());
			const response = await request(url, 'image/*,*/*;q=0.5', o, `Seite ${page}`);
			const blob = await response.blob();
			if (blob.type && !blob.type.startsWith('image/')) {
				throw new ServerError(`Seite ${page} ist kein Bild`, response.status);
			}
			return blob;
		},

		bookInfo: () => Promise.resolve(unsupported('epub')),
		bookChapters: () => Promise.resolve(unsupported('epub')),
		fetchBookPage: () => Promise.resolve(unsupported('epub')),
		fetchBookResource: () => Promise.resolve(unsupported('epub')),

		// OPDS nennt keine Größen; die Schätzung entfällt (FR-308 ist eine Orientierung).
		estimateSize: () => Promise.resolve(null),

		async getProgress(chapterKey, o): Promise<SourceProgress> {
			const native = nativeFor();
			const p = await native.getProgress(toNativeKey(chapterKey, native.id), o);
			return {
				...p,
				chapterKey,
				seriesKey: fromNative(p.seriesKey),
				volumeKey: fromNative(p.volumeKey),
				libraryKey: fromNative(p.libraryKey)
			};
		},

		async saveProgress(progress, o) {
			const native = nativeFor();
			await native.saveProgress(
				{
					...progress,
					chapterKey: toNativeKey(progress.chapterKey, native.id),
					seriesKey: toNativeKey(progress.seriesKey, native.id),
					volumeKey: toNativeKey(progress.volumeKey, native.id),
					libraryKey: toNativeKey(progress.libraryKey, native.id)
				},
				o
			);
		},

		continuePoint: () => Promise.resolve(null),

		async adjacentChapter(req) {
			const list = await store.siblings(req.seriesKey);
			const index = list.findIndex((item) => item.key === req.chapterKey);
			if (index < 0) return null;
			return list[index + (req.direction === 'next' ? 1 : -1)]?.key ?? null;
		},

		readingLists: (req) => Promise.resolve(emptyPage(req)),
		adjacentReadingListChapter: () => Promise.resolve(null),
		readingList: (key) => Promise.reject(new NotFoundError(`Leseliste ${key} unbekannt`, 404)),
		readingListItems: () => Promise.resolve([])
	};
	return source;
}

// ---- Quellen-Datensatz -------------------------------------------------------------------------

export type OpdsAuth =
	{ kind: 'authkey' } | { kind: 'none' } | { kind: 'basic'; username: string; password: string };

/** Basic-Zugangsdaten als Base64 ("Benutzer:Kennwort"), wie sie im Header Authorization stehen. */
export function encodeBasic(username: string, password: string): string {
	const bytes = new TextEncoder().encode(`${username}:${password}`);
	let binary = '';
	for (const b of bytes) binary += String.fromCharCode(b);
	return btoa(binary);
}

/** Header für Abrufe nach Art der Anmeldung. Der Auth Key kommt aus der Sitzung, nie aus dem Datensatz. */
export function authHeadersFor(
	record: Pick<SourceRecord, 'authKind' | 'credential'>,
	getAuthKey: () => string | undefined | Promise<string | undefined>
): () => Promise<Record<string, string>> {
	return async (): Promise<Record<string, string>> => {
		if (record.authKind === 'authkey') {
			const key = await getAuthKey();
			return key ? { 'x-api-key': key } : {};
		}
		if (record.authKind === 'basic' && record.credential) {
			return { authorization: `Basic ${record.credential}` };
		}
		return {};
	};
}

export const flavorOfRecord = (record: Pick<SourceRecord, 'authKind'>): OpdsFlavor =>
	record.authKind === 'authkey' ? 'kavita' : 'generic';

/** Datensatz einer OPDS-Quelle aus einem Eintrag von /opds/index.json. */
export function opdsSourceRecord(input: {
	name: string;
	displayName: string;
	kind: 'kavita' | 'opds';
	auth: OpdsAuth;
	search: boolean;
	now: number;
}): SourceRecord {
	const flavor: OpdsFlavor = input.kind === 'kavita' ? 'kavita' : 'generic';
	const authKind = flavor === 'kavita' ? 'authkey' : input.auth.kind === 'basic' ? 'basic' : 'none';
	return {
		id: sourceIdForRoute(input.name),
		kind: 'opds',
		name: input.displayName,
		proxyPrefix: `/opds/${input.name}`,
		catalogPath: `/opds/${input.name}/`,
		authKind,
		credential:
			input.auth.kind === 'basic' && flavor === 'generic'
				? encodeBasic(input.auth.username, input.auth.password)
				: null,
		capabilities: opdsCapabilities(flavor, input.search),
		addedAt: input.now
	};
}
