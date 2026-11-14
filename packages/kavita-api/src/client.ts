// Typisierter Kavita-Client auf Basis von openapi-fetch (D-14, T-104).
//
// Regeln:
//  - Der Auth Key geht ausschließlich im Header x-api-key hinaus, nie in der URL (D-06). Den
//    Query-Parameter apiKey, den Kavita bei Reader/image und Reader/thumbnail verlangt, setzt
//    der Reverse Proxy ein (T-008, T-103); der Client sendet ihn nicht.
//  - Jede Anfrage hat ein Zeitlimit und kann über ein AbortSignal abgebrochen werden.
//  - Fehler erscheinen als Klassen aus errors.ts, nie als rohe Antwort.

import createClient, { type Client } from 'openapi-fetch';
import {
	KavitaApiError,
	OfflineError,
	RequestTimeoutError,
	UnauthorizedError,
	errorForStatus,
	isAbortError
} from './errors.ts';
import type { paths } from './generated/schema';

export type KavitaClient = Client<paths>;

export interface KavitaClientOptions {
	/** Liefert den Auth Key. Fehlt er, scheitert die Anfrage ohne Netzzugriff mit UnauthorizedError. */
	getAuthKey: () => string | undefined | Promise<string | undefined>;
	/** Basisadresse. Standard: gleiche Origin (die App spricht über den Proxy unter /api/). */
	baseUrl?: string;
	/** Eigene fetch-Funktion (Tests). Standard: globales fetch. */
	fetch?: typeof fetch;
	/** Zeitlimit für gewöhnliche Anfragen in ms (Standard 30 s). */
	timeoutMs?: number;
	/**
	 * Zeitlimit für Seitenbilder, Kapitelinfo und Buchseiten in ms (Standard 180 s). Kavita entpackt
	 * ein PDF beim ersten Abruf serverseitig; das dauerte gemessen über 60 s (T-008).
	 */
	slowTimeoutMs?: number;
	/** Wird bei UnauthorizedError aufgerufen, bevor der Fehler weitergegeben wird (z. B. Sync stoppen). */
	onUnauthorized?: (error: UnauthorizedError) => void;
}

export const DEFAULT_TIMEOUT_MS = 30_000;
export const DEFAULT_SLOW_TIMEOUT_MS = 180_000;

/** Pfade, bei denen der Server lange rechnen darf. */
const SLOW_PATH = /^\/api\/(Reader\/(image|chapter-info)|Book\/)/i;

/** Verbindet Aufrufer-Signal und Zeitlimit zu einem Signal (ohne AbortSignal.any: erst Safari 17.4). */
function withTimeout(
	caller: AbortSignal | null | undefined,
	ms: number
): { signal: AbortSignal; timedOut: () => boolean; dispose: () => void } {
	const controller = new AbortController();
	let timedOut = false;
	const onAbort = () => controller.abort(caller?.reason);
	if (caller?.aborted) onAbort();
	else caller?.addEventListener('abort', onAbort, { once: true });
	const timer = setTimeout(() => {
		timedOut = true;
		controller.abort(new DOMException('Zeitlimit überschritten', 'TimeoutError'));
	}, ms);
	return {
		signal: controller.signal,
		timedOut: () => timedOut,
		dispose: () => {
			clearTimeout(timer);
			caller?.removeEventListener('abort', onAbort);
		}
	};
}

/**
 * Baut die fetch-Funktion, die openapi-fetch aufruft: Key setzen, Zeitlimit, Fehler abbilden.
 * Nicht erfolgreiche Antworten werden hier zu Ausnahmen; openapi-fetch reicht sie unverändert weiter.
 */
export function createKavitaFetch(options: KavitaClientOptions): typeof fetch {
	const doFetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const slowTimeoutMs = options.slowTimeoutMs ?? DEFAULT_SLOW_TIMEOUT_MS;

	return async (input, init) => {
		const request = input instanceof Request ? input : new Request(input, init);
		const url = new URL(request.url, 'http://localhost');
		const where = `${request.method} ${url.pathname}`;

		const key = await options.getAuthKey();
		if (!key) {
			const error = new UnauthorizedError(`${where}: kein Auth Key vorhanden`);
			options.onUnauthorized?.(error);
			throw error;
		}
		if (typeof navigator !== 'undefined' && navigator.onLine === false) {
			throw new OfflineError(`${where}: Gerät ist offline`);
		}
		request.headers.set('x-api-key', key);

		const limit = withTimeout(
			request.signal,
			SLOW_PATH.test(url.pathname) ? slowTimeoutMs : timeoutMs
		);
		try {
			const response = await doFetch(request, { signal: limit.signal });
			if (!response.ok) {
				const error = errorForStatus(response.status, where);
				if (error instanceof UnauthorizedError) options.onUnauthorized?.(error);
				// Der Rumpf wird nicht gelesen oder weitergegeben; ungenutzte Verbindungen freigeben.
				void response.body?.cancel().catch(() => undefined);
				throw error;
			}
			return response;
		} catch (error) {
			if (error instanceof KavitaApiError) throw error;
			if (limit.timedOut()) {
				throw new RequestTimeoutError(`${where}: Zeitlimit überschritten`, undefined, {
					cause: error
				});
			}
			if (isAbortError(error)) throw error; // vom Aufrufer abgebrochen
			// fetch meldet Netzfehler (kein Netz, DNS, TLS, CORS) als TypeError ohne Details.
			throw new OfflineError(`${where}: Server nicht erreichbar`, undefined, { cause: error });
		} finally {
			limit.dispose();
		}
	};
}

/** Erzeugt den typisierten openapi-fetch-Client. */
export function createKavitaClient(options: KavitaClientOptions): KavitaClient {
	return createClient<paths>({
		baseUrl: options.baseUrl ?? defaultBaseUrl(),
		fetch: createKavitaFetch(options)
	});
}

function defaultBaseUrl(): string {
	// openapi-fetch baut daraus absolute Request-Objekte; relative Adressen brauchen eine Basis.
	return typeof location !== 'undefined' ? location.origin : 'http://localhost';
}
