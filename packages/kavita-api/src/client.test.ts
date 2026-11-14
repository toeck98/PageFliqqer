import { describe, expect, it, vi } from 'vitest';
import { createKavitaApi, parsePagination } from './api.ts';
import {
	ClientError,
	KavitaApiError,
	NotFoundError,
	OfflineError,
	RequestTimeoutError,
	ServerError,
	UnauthorizedError
} from './errors.ts';

const KEY = 'test-auth-key-should-never-leak';
const BASE = 'https://reader.example.test';

type Handler = (request: Request) => Response | Promise<Response>;

/** Baut eine API, deren fetch nur aufzeichnet und die Antwort des Handlers liefert. */
function setup(handler: Handler, extra: Partial<Parameters<typeof createKavitaApi>[0]> = {}) {
	const seen: Request[] = [];
	const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = input instanceof Request ? input : new Request(input, init);
		seen.push(request);
		return handler(request);
	}) as unknown as typeof fetch;
	const api = createKavitaApi({
		baseUrl: BASE,
		getAuthKey: () => KEY,
		fetch: fetchImpl,
		...extra
	});
	return { api, seen, fetchImpl };
}

const json = (body: unknown, init: ResponseInit = {}) =>
	new Response(JSON.stringify(body), {
		headers: { 'content-type': 'application/json' },
		...init
	});

describe('Auth Key', () => {
	it('sendet den Key ausschließlich im Header x-api-key, nie in der URL', async () => {
		const { api, seen } = setup(() => json({ expiresAt: null }));
		await api.authKeyExpires();
		await api.pageImage(7, 3).catch(() => undefined);
		expect(seen).toHaveLength(2);
		for (const request of seen) {
			expect(request.headers.get('x-api-key')).toBe(KEY);
			expect(request.url).not.toContain(KEY);
			expect(new URL(request.url).searchParams.has('apiKey')).toBe(false);
		}
	});

	it('scheitert ohne Key mit UnauthorizedError und ohne Netzzugriff', async () => {
		const onUnauthorized = vi.fn();
		const { api, fetchImpl } = setup(() => json({}), {
			getAuthKey: () => undefined,
			onUnauthorized
		});
		await expect(api.libraries()).rejects.toBeInstanceOf(UnauthorizedError);
		expect(fetchImpl).not.toHaveBeenCalled();
		expect(onUnauthorized).toHaveBeenCalledOnce();
	});

	it('unterstützt einen asynchron gelieferten Key (IndexedDB)', async () => {
		const { api, seen } = setup(() => json([]), { getAuthKey: async () => KEY });
		await api.libraries();
		expect(seen[0]?.headers.get('x-api-key')).toBe(KEY);
	});
});

describe('Fehlerklassen', () => {
	const cases: [number, new (...args: never[]) => KavitaApiError][] = [
		[401, UnauthorizedError],
		[403, UnauthorizedError],
		[404, NotFoundError],
		[500, ServerError],
		[504, ServerError],
		[400, ClientError],
		[429, ClientError]
	];
	it.each(cases)('bildet Status %i auf die passende Klasse ab', async (status, Cls) => {
		const { api } = setup(() => json({ title: 'x' }, { status }));
		const error = await api.libraries().catch((e: unknown) => e);
		expect(error).toBeInstanceOf(Cls);
		expect((error as KavitaApiError).status).toBe(status);
	});

	it('ruft onUnauthorized bei 401 auf', async () => {
		const onUnauthorized = vi.fn();
		const { api } = setup(() => new Response('', { status: 401 }), { onUnauthorized });
		await api.libraries().catch(() => undefined);
		expect(onUnauthorized).toHaveBeenCalledOnce();
	});

	it('meldet Netzfehler als OfflineError', async () => {
		const { api } = setup(() => {
			throw new TypeError('Failed to fetch');
		});
		await expect(api.libraries()).rejects.toBeInstanceOf(OfflineError);
	});

	it('enthält in keiner Fehlermeldung den Key oder Query-Parameter', async () => {
		const { api } = setup(() => new Response('geheim: ' + KEY, { status: 500 }));
		const error = (await api.pageImage(1, 2).catch((e: unknown) => e)) as KavitaApiError;
		expect(error.message).not.toContain(KEY);
		expect(error.message).not.toContain('chapterId');
		expect(error.message).toContain('/api/Reader/image');
	});

	it('meldet einen Netzfehler ohne Key in Meldung und Ursache-Text', async () => {
		const { api } = setup(() => {
			throw new TypeError('Failed to fetch');
		});
		const error = (await api.libraries().catch((e: unknown) => e)) as KavitaApiError;
		expect(String(error.message)).not.toContain(KEY);
	});
});

describe('Zeitlimit und Abbruch', () => {
	/** fetch, der nie antwortet, aber auf das Signal reagiert. */
	const hang: Handler = (request) =>
		new Promise((_resolve, reject) => {
			// Das Signal kann schon abgebrochen sein, bevor fetch läuft (der Key wird asynchron geholt).
			if (request.signal.aborted) return reject(request.signal.reason);
			request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true });
		});

	it('liefert nach Ablauf des Zeitlimits RequestTimeoutError (zählt als Offline)', async () => {
		const fetchImpl = vi.fn(
			(_input: RequestInfo | URL, init?: RequestInit) =>
				new Promise<Response>((_resolve, reject) => {
					init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
				})
		) as unknown as typeof fetch;
		const api = createKavitaApi({
			baseUrl: BASE,
			getAuthKey: () => KEY,
			fetch: fetchImpl,
			timeoutMs: 20
		});
		const error = await api.libraries().catch((e: unknown) => e);
		expect(error).toBeInstanceOf(RequestTimeoutError);
		expect(error).toBeInstanceOf(OfflineError);
	});

	it('gibt Seitenbildern das längere Zeitlimit', async () => {
		const { api } = setup(
			async () => {
				await new Promise((r) => setTimeout(r, 60));
				return new Response(new Uint8Array([1, 2, 3]), {
					headers: { 'content-type': 'image/png' }
				});
			},
			{ timeoutMs: 10, slowTimeoutMs: 1000 }
		);
		const blob = await api.pageImage(1, 0);
		expect(blob.size).toBe(3);
	});

	it('reicht den Abbruch des Aufrufers als AbortError durch', async () => {
		const controller = new AbortController();
		const { api } = setup(hang);
		const promise = api.libraries({ signal: controller.signal }).catch((e: unknown) => e);
		controller.abort();
		const error = await promise;
		expect(error).toBeInstanceOf(DOMException);
		expect((error as DOMException).name).toBe('AbortError');
		expect(error).not.toBeInstanceOf(KavitaApiError);
	});

	it('bricht sofort ab, wenn das Signal schon abgebrochen ist', async () => {
		const { api, fetchImpl } = setup(hang);
		const error = await api.libraries({ signal: AbortSignal.abort() }).catch((e: unknown) => e);
		expect((error as DOMException).name).toBe('AbortError');
		void fetchImpl;
	});
});

describe('Seitenweise Listen', () => {
	it('liest den Header Pagination', () => {
		const response = new Response('[]', {
			headers: {
				Pagination: JSON.stringify({
					currentPage: 2,
					itemsPerPage: 50,
					totalItems: 120,
					totalPages: 3
				})
			}
		});
		expect(parsePagination(response, 50, { pageNumber: 2, pageSize: 50 })).toEqual({
			pageNumber: 2,
			pageSize: 50,
			totalItems: 120,
			totalPages: 3
		});
	});

	it('fällt ohne lesbaren Header auf die gelieferte Anzahl zurück', () => {
		const response = new Response('[]', { headers: { Pagination: 'kaputt' } });
		expect(parsePagination(response, 7, { pageNumber: 1, pageSize: 5 })).toEqual({
			pageNumber: 1,
			pageSize: 5,
			totalItems: 7,
			totalPages: 2
		});
	});

	it('sendet den Bibliotheksfilter im Rumpf von Series/v2', async () => {
		const { api, seen } = setup(() => json([]));
		await api.seriesPage({ libraryId: 2, pageNumber: 1, pageSize: 40 });
		const request = seen[0] as Request;
		const url = new URL(request.url);
		expect(url.pathname).toBe('/api/Series/v2');
		expect(url.searchParams.get('PageNumber')).toBe('1');
		expect(url.searchParams.get('PageSize')).toBe('40');
		const body = (await request.json()) as { statements: { field: number; value: string }[] };
		expect(body.statements).toEqual([{ field: 19, comparison: 0, value: '2' }]);
	});
});

describe('Book-API (A-28 bis A-31, D-08)', () => {
	const html = (body: string) =>
		new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } });

	it('liest book-page als Text, nicht als JSON, mit Seite im Query und Key im Header', async () => {
		const page = '<div class=" calibre"><style>.a{}</style><p>Hallo</p></div>';
		const { api, seen } = setup(() => html(page));
		expect(await api.bookPage(401, 3)).toBe(page);
		const url = new URL(seen[0]?.url ?? '');
		expect(url.pathname).toBe('/api/Book/401/book-page');
		expect(url.searchParams.get('page')).toBe('3');
		expect(url.searchParams.has('apiKey')).toBe(false);
		expect(seen[0]?.headers.get('x-api-key')).toBe(KEY);
	});

	it('entpackt als Rückfall einen JSON-String (Quelltext von develop)', async () => {
		const { api } = setup(() => json('<p>Hallo "Welt"</p>'));
		expect(await api.bookPage(401, 0)).toBe('<p>Hallo "Welt"</p>');
	});

	it('lässt HTML, das nicht mit einem Anführungszeichen beginnt, unverändert', async () => {
		const { api } = setup(() => html('  <p>"zitiert"</p>'));
		expect(await api.bookPage(401, 0)).toBe('  <p>"zitiert"</p>');
	});

	it('holt book-info und das Inhaltsverzeichnis', async () => {
		const { api, seen } = setup((request) =>
			request.url.includes('book-info')
				? json({ bookTitle: 'Testbuch', pages: 5 })
				: json([{ title: 'Kap', part: 'k0', page: 0, children: [] }])
		);
		expect((await api.bookInfo(401)).pages).toBe(5);
		expect((await api.bookChapters(401))[0]?.title).toBe('Kap');
		expect(seen.map((r) => new URL(r.url).pathname)).toEqual([
			'/api/Book/401/book-info',
			'/api/Book/401/chapters'
		]);
	});

	it('holt eine Ressource als Blob, mit kodiertem Dateinamen und ohne apiKey', async () => {
		const { api, seen } = setup(
			() => new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } })
		);
		const blob = await api.bookResource(401, 'OEBPS/Bilder/a b.svg');
		expect(blob.type).toBe('image/svg+xml');
		const url = new URL(seen[0]?.url ?? '');
		expect(url.pathname).toBe('/api/Book/401/book-resources');
		expect(url.searchParams.get('file')).toBe('OEBPS/Bilder/a b.svg');
		expect(url.searchParams.has('apiKey')).toBe(false);
		expect(seen[0]?.headers.get('x-api-key')).toBe(KEY);
	});

	it('bildet 404 auf NotFoundError ab', async () => {
		const { api } = setup(() => new Response('', { status: 404 }));
		await expect(api.bookResource(401, 'fehlt.png')).rejects.toBeInstanceOf(NotFoundError);
		await expect(api.bookPage(401, 99)).rejects.toBeInstanceOf(NotFoundError);
	});
});
