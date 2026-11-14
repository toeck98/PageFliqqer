// Client des Übersetzungsdienstes (T-704, plan.yaml: architecture.translator_api).
//
// Spricht nur den eigenen Ursprung an: /translate/v1/ liegt hinter demselben Caddy wie die App. Der Auth Key
// geht ausschließlich im Header x-api-key mit, nie in der Adresse, im Text einer Fehlermeldung oder im Protokoll.
// Fetch und Schlüssel werden eingespeist; so ist der Client ohne Netz testbar.

import * as v from 'valibot';
import { parseKey } from '#lib/sources/keys.ts';
import {
	CapabilitiesSchema,
	NO_SERVICE,
	PageResponseSchema,
	TranslateError,
	type Capabilities,
	type PageResponse,
	type TranslateErrorKind,
	type TranslateRequest
} from './types.ts';

export const TRANSLATE_BASE = '/translate/v1';

export interface TranslateClientDeps {
	fetch: typeof fetch;
	/** Der Auth Key für den Header; undefined = nicht angemeldet. */
	getKey: () => string | undefined;
	baseUrl?: string;
}

export interface TranslateClient {
	/** Fragt den Dienst; jeder Fehler (404 = Funktion aus, Netz, Antwortform) ergibt "nicht verfügbar". */
	capabilities(signal?: AbortSignal): Promise<Capabilities>;
	translate(request: TranslateRequest, signal?: AbortSignal): Promise<PageResponse>;
}

/**
 * Kennung des Kapitels beim Dienst: nur Kavita-Kapitel mit Ganzzahl können übersetzt werden
 * (der Dienst holt das Seitenbild selbst von Kavita). Andere Quellen: undefined.
 */
export function chapterIdOf(chapterKey: string): number | undefined {
	try {
		const { sourceId, localId } = parseKey(chapterKey);
		const id = Number(localId);
		return sourceId === 'kavita' && Number.isSafeInteger(id) && id > 0 ? id : undefined;
	} catch {
		return undefined;
	}
}

/** Fehlerart zu einem HTTP-Status der Fehlertabelle in plan.yaml. */
export function errorKindForStatus(status: number): TranslateErrorKind {
	switch (status) {
		case 400:
			return 'invalid';
		case 401:
		case 403:
			return 'unauthorized';
		case 404:
			return 'not-found';
		case 422:
			return 'unusable';
		case 429:
			return 'limit';
		default:
			return 'unavailable';
	}
}

async function isDisabled(response: Response): Promise<boolean> {
	try {
		// Fehlerform des Dienstes: { error: { code, message } }; 503 translation_disabled = kein Anbieter eingerichtet.
		const body = (await response.clone().json()) as { error?: { code?: unknown } } | null;
		return body?.error?.code === 'translation_disabled';
	} catch {
		return false;
	}
}

export function createTranslateClient(deps: TranslateClientDeps): TranslateClient {
	const base = deps.baseUrl ?? TRANSLATE_BASE;

	function headers(json: boolean): Record<string, string> {
		const key = deps.getKey();
		if (!key) throw new TranslateError('unauthorized');
		return json ? { 'x-api-key': key, 'content-type': 'application/json' } : { 'x-api-key': key };
	}

	return {
		async capabilities(signal) {
			try {
				const response = await deps.fetch(`${base}/capabilities`, {
					headers: headers(false),
					signal,
					cache: 'no-store'
				});
				if (!response.ok) return NO_SERVICE;
				const parsed = v.safeParse(CapabilitiesSchema, await response.json());
				return parsed.success ? parsed.output : NO_SERVICE;
			} catch {
				return NO_SERVICE;
			}
		},

		async translate(request, signal) {
			let response: Response;
			try {
				response = await deps.fetch(`${base}/page`, {
					method: 'POST',
					headers: headers(true),
					body: JSON.stringify(request),
					signal
				});
			} catch (error) {
				if (error instanceof TranslateError) throw error;
				if (signal?.aborted) throw new TranslateError('aborted');
				throw new TranslateError('offline');
			}
			if (!response.ok) {
				// 503 mit "disabled": der Dienst läuft, hat aber keinen Anbieter konfiguriert.
				if (response.status === 503 && (await isDisabled(response))) {
					throw new TranslateError('disabled', 503);
				}
				throw new TranslateError(errorKindForStatus(response.status), response.status);
			}
			let body: unknown;
			try {
				body = await response.json();
			} catch {
				if (signal?.aborted) throw new TranslateError('aborted');
				throw new TranslateError('unusable', response.status);
			}
			const parsed = v.safeParse(PageResponseSchema, body);
			if (!parsed.success) throw new TranslateError('unusable', response.status);
			return parsed.output;
		}
	};
}
