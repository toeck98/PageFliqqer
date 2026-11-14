import { describe, expect, it } from 'vitest';
import {
	chapterIdOf,
	createTranslateClient,
	errorKindForStatus,
	type TranslateClientDeps
} from './client.ts';
import { TranslateError, type TranslateRequest } from './types.ts';

// Ein auffälliger Testwert ohne Bedeutung; er darf nie in Adresse, Fehlertext oder Rückgabe auftauchen.
const KEY = 'test-key-never-leak-123456';

const REQUEST: TranslateRequest = {
	chapterId: 101,
	page: 2,
	targetLang: 'de',
	mode: 'point',
	point: { x: 0.4, y: 0.3 }
};

const OK_BODY = {
	page: { width: 800, height: 1200 },
	blocks: [
		{
			id: 'b1',
			bbox: { x: 0.1, y: 0.1, w: 0.2, h: 0.1 },
			kind: 'speech',
			original: 'Beispiel',
			translated: 'Hallo'
		}
	],
	provider: 'fake',
	model: 'fake-1',
	cached: false
};

interface Call {
	url: string;
	init: RequestInit | undefined;
}

/** key = null: nicht angemeldet (ein Default-Parameter würde undefined ersetzen). */
function rig(respond: (call: Call) => Response | Promise<Response>, key: string | null = KEY) {
	const calls: Call[] = [];
	const deps: TranslateClientDeps = {
		fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
			const call = { url: String(input), init };
			calls.push(call);
			return respond(call);
		}) as typeof fetch,
		getKey: () => key ?? undefined
	};
	return { client: createTranslateClient(deps), calls };
}

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const failure = (promise: Promise<unknown>) => promise.catch((e: unknown) => e as TranslateError);

describe('capabilities', () => {
	it('liest die Fähigkeiten und sendet den Key nur im Header', async () => {
		const { client, calls } = rig(() =>
			json({
				enabled: true,
				provider: 'openai-compatible',
				model: 'm',
				targetLanguages: ['de'],
				remainingToday: 5
			})
		);
		const caps = await client.capabilities();
		expect(caps.enabled).toBe(true);
		expect(caps.remainingToday).toBe(5);
		expect(calls[0]?.url).toBe('/translate/v1/capabilities');
		expect(calls[0]?.url).not.toContain(KEY);
		expect((calls[0]?.init?.headers as Record<string, string>)['x-api-key']).toBe(KEY);
	});

	it('404 (Dienst nicht eingerichtet), Netzfehler und falsche Form ergeben "nicht verfügbar"', async () => {
		expect((await rig(() => new Response('', { status: 404 })).client.capabilities()).enabled).toBe(
			false
		);
		const throwing = rig(() => {
			throw new TypeError('offline');
		});
		expect((await throwing.client.capabilities()).enabled).toBe(false);
		expect((await rig(() => json({ enabled: 'ja' })).client.capabilities()).enabled).toBe(false);
		const html = rig(() => new Response('<html>', { status: 200 }));
		expect((await html.client.capabilities()).enabled).toBe(false);
	});

	it('ohne Key geht keine Anfrage hinaus', async () => {
		const { client, calls } = rig(() => json({ enabled: true }), null);
		expect((await client.capabilities()).enabled).toBe(false);
		expect(calls).toHaveLength(0);
	});
});

describe('translate', () => {
	it('sendet POST mit JSON-Body, Key im Header, und liefert geprüfte Blöcke', async () => {
		const { client, calls } = rig(() => json(OK_BODY));
		const response = await client.translate(REQUEST);
		expect(response.blocks).toHaveLength(1);
		const init = calls[0]?.init;
		expect(init?.method).toBe('POST');
		expect(calls[0]?.url).toBe('/translate/v1/page');
		expect(JSON.parse(String(init?.body))).toEqual(REQUEST);
		expect(String(init?.body)).not.toContain(KEY);
		expect((init?.headers as Record<string, string>)['x-api-key']).toBe(KEY);
	});

	it.each([
		[401, 'unauthorized'],
		[404, 'not-found'],
		[422, 'unusable'],
		[429, 'limit'],
		[503, 'unavailable'],
		[500, 'unavailable'],
		[400, 'invalid']
	] as const)('Status %i wird zu %s', async (status, kind) => {
		const { client } = rig(() => new Response('{}', { status }));
		const error = (await failure(client.translate(REQUEST))) as TranslateError;
		expect(error).toBeInstanceOf(TranslateError);
		expect(error.kind).toBe(kind);
		expect(error.status).toBe(status);
	});

	it('503 translation_disabled heißt: Dienst läuft, aber kein Anbieter', async () => {
		const { client } = rig(() =>
			json({ error: { code: 'translation_disabled', message: 'aus' } }, 503)
		);
		const error = (await failure(client.translate(REQUEST))) as TranslateError;
		expect(error.kind).toBe('disabled');
	});

	it('eine Antwort in falscher Form erreicht den Aufrufer nie (unusable)', async () => {
		const bad = {
			...OK_BODY,
			blocks: [{ ...OK_BODY.blocks[0], bbox: { x: 2, y: 0, w: 1, h: 1 } }]
		};
		const wrongShape = rig(() => json(bad)).client;
		expect(((await failure(wrongShape.translate(REQUEST))) as TranslateError).kind).toBe(
			'unusable'
		);
		const notJson = rig(() => new Response('kein json', { status: 200 })).client;
		expect(((await failure(notJson.translate(REQUEST))) as TranslateError).kind).toBe('unusable');
	});

	it('Netzfehler: offline; Abbruch: aborted', async () => {
		const offline = rig(() => {
			throw new TypeError('Failed to fetch');
		}).client;
		expect(((await failure(offline.translate(REQUEST))) as TranslateError).kind).toBe('offline');

		const controller = new AbortController();
		const aborting = rig(() => {
			controller.abort();
			throw new DOMException('aborted', 'AbortError');
		}).client;
		const error = (await failure(aborting.translate(REQUEST, controller.signal))) as TranslateError;
		expect(error.kind).toBe('aborted');
	});

	it('Fehlermeldungen enthalten nie den Key', async () => {
		const { client } = rig(() => new Response(KEY, { status: 500 }));
		const error = (await failure(client.translate(REQUEST))) as TranslateError;
		expect(error.message).not.toContain(KEY);
		expect(JSON.stringify(error)).not.toContain(KEY);
	});

	it('ohne Key: unauthorized, keine Anfrage', async () => {
		const { client, calls } = rig(() => json(OK_BODY), null);
		const error = (await failure(client.translate(REQUEST))) as TranslateError;
		expect(error.kind).toBe('unauthorized');
		expect(calls).toHaveLength(0);
	});
});

describe('Hilfsfunktionen', () => {
	it('chapterIdOf: nur Kavita-Kapitel mit Ganzzahl', () => {
		expect(chapterIdOf('kavita:101')).toBe(101);
		expect(chapterIdOf('kavita:abc')).toBeUndefined();
		expect(chapterIdOf('opds:101')).toBeUndefined();
		expect(chapterIdOf('kaputt')).toBeUndefined();
		expect(chapterIdOf('kavita:0')).toBeUndefined();
	});

	it('errorKindForStatus: unbekannter Status gilt als nicht erreichbar', () => {
		expect(errorKindForStatus(418)).toBe('unavailable');
	});
});
