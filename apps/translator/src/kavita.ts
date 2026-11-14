// Zugriff auf Kavita mit dem Auth Key des Aufrufers (T-702; plan.yaml: F-04, A-02, A-17).
//
// Der Schlüssel geht an Kavita als Header x-api-key und, für Reader/image, zusätzlich als Query-Parameter
// apiKey (Kavita 0.9.1.4 verlangt ihn, T-008). Er steht deshalb in der URL einer ausgehenden Anfrage, aber
// nirgends sonst: Fehler werden in feste Fehler mit fester Meldung übersetzt, nie weitergereicht.

import { errors } from './errors.ts';

export interface PageImage {
	bytes: Buffer;
	mime: string;
}

export interface KavitaClient {
	/** Prüft den Schlüssel (A-02). false: ungültig. Wirft HttpError 503, wenn Kavita nicht antwortet. */
	verifyKey(authKey: string): Promise<boolean>;
	/** Holt das Seitenbild (A-17). Wirft HttpError 401, 404, 422 (zu groß) oder 503. */
	fetchPage(
		authKey: string,
		chapterId: number,
		page: number,
		extractPdf: boolean
	): Promise<PageImage>;
}

export interface KavitaOptions {
	baseUrl: string;
	maxImageBytes: number;
	fetch?: typeof fetch;
	timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 60_000;
/** Beim ersten Öffnen eines PDFs zerlegt Kavita es serverseitig; das dauert (gemessen: > 60 s, T-008). */
const PDF_TIMEOUT_MS = 180_000;

async function readLimited(response: Response, limit: number): Promise<Buffer> {
	const declared = Number(response.headers.get('content-length'));
	if (Number.isFinite(declared) && declared > limit) {
		await response.body?.cancel().catch(() => undefined);
		throw errors.imageTooLarge();
	}
	const reader = response.body?.getReader();
	if (!reader) return Buffer.alloc(0);
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > limit) {
			await reader.cancel().catch(() => undefined);
			throw errors.imageTooLarge();
		}
		chunks.push(value);
	}
	return Buffer.concat(chunks);
}

export function createKavitaClient(options: KavitaOptions): KavitaClient {
	const doFetch = options.fetch ?? globalThis.fetch;
	const base = options.baseUrl.replace(/\/+$/, '');

	/** Eine Anfrage an Kavita; jeder Fehler vor einer Antwort wird zu 503 ohne Einzelheiten. */
	async function call(url: string, authKey: string, timeoutMs: number): Promise<Response> {
		try {
			return await doFetch(url, {
				headers: { 'x-api-key': authKey, accept: '*/*' },
				signal: AbortSignal.timeout(timeoutMs),
				redirect: 'error'
			});
		} catch {
			throw errors.kavitaUnavailable();
		}
	}

	return {
		async verifyKey(authKey) {
			const response = await call(
				`${base}/api/Plugin/authkey-expires`,
				authKey,
				options.timeoutMs ?? DEFAULT_TIMEOUT_MS
			);
			await response.body?.cancel().catch(() => undefined);
			if (response.ok) return true;
			if (response.status === 401 || response.status === 403) return false;
			throw errors.kavitaUnavailable();
		},

		async fetchPage(authKey, chapterId, page, extractPdf) {
			const query = new URLSearchParams({
				chapterId: String(chapterId),
				page: String(page),
				apiKey: authKey
			});
			if (extractPdf) query.set('extractPdf', 'true');
			const response = await call(
				`${base}/api/Reader/image?${query}`,
				authKey,
				options.timeoutMs ?? (extractPdf ? PDF_TIMEOUT_MS : DEFAULT_TIMEOUT_MS)
			);
			if (response.status === 401 || response.status === 403) {
				await response.body?.cancel().catch(() => undefined);
				throw errors.unauthorized();
			}
			if (response.status === 404) {
				await response.body?.cancel().catch(() => undefined);
				throw errors.notFound();
			}
			if (!response.ok) {
				await response.body?.cancel().catch(() => undefined);
				throw errors.kavitaUnavailable();
			}
			let bytes: Buffer;
			try {
				bytes = await readLimited(response, options.maxImageBytes);
			} catch (error) {
				if (error instanceof Error && error.name === 'HttpError') throw error;
				throw errors.kavitaUnavailable();
			}
			if (bytes.length === 0) throw errors.notFound();
			return { bytes, mime: response.headers.get('content-type') ?? 'application/octet-stream' };
		}
	};
}
