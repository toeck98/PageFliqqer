// Tests des Dienstes mit Fake-Anbieter und einem kleinen Kavita (T-707): Authentifizierung, Schema, Cache,
// Tageslimit, Fehlerfälle, Datenschutz.

import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ModelOutputError, ProviderUnavailableError } from '../src/errors.ts';
import {
	OTHER_KEY,
	TEST_KEY,
	createHarness,
	makePage,
	pageRequest,
	startStubKavita,
	type Harness,
	type HarnessOptions,
	type StubKavita
} from './helpers.ts';

let page: Buffer;
beforeAll(async () => {
	page = await makePage(400, 600);
});

const open: { harness?: Harness; kavita?: StubKavita }[] = [];

async function setup(
	options: Partial<HarnessOptions> = {},
	kavita?: Parameters<typeof startStubKavita>[0]
): Promise<{ harness: Harness; kavita: StubKavita }> {
	const stub = await startStubKavita(kavita ?? { pages: [page, page, page] });
	const harness = await createHarness({ kavitaUrl: stub.url, ...options });
	open.push({ harness, kavita: stub });
	return { harness, kavita: stub };
}

afterEach(async () => {
	for (const entry of open.splice(0)) {
		await entry.harness?.cleanup();
		await entry.kavita?.close();
	}
});

// Testantworten sind absichtlich locker typisiert: Die Tests prüfen die Form selbst.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function json(response: Response): Promise<any> {
	return response.json();
}

describe('Gesundheitsprüfung und capabilities', () => {
	it('healthz braucht keinen Key', async () => {
		const { harness } = await setup();
		const response = await harness.get('/translate/healthz', null);
		expect(response.status).toBe(200);
	});

	it('capabilities ohne Key: 401', async () => {
		const { harness } = await setup();
		expect((await harness.get('/translate/v1/capabilities', null)).status).toBe(401);
	});

	it('capabilities mit ungültigem Key (Kavita lehnt ab): 401', async () => {
		const { harness } = await setup();
		expect((await harness.get('/translate/v1/capabilities', 'falsch')).status).toBe(401);
	});

	it('capabilities mit gültigem Key', async () => {
		const { harness } = await setup({ dailyLimit: 5 });
		const response = await harness.get('/translate/v1/capabilities');
		expect(response.status).toBe(200);
		const body = await json(response);
		expect(body).toMatchObject({
			enabled: true,
			provider: 'fake',
			model: 'fake-model',
			dailyLimit: 5,
			remainingToday: 5
		});
		expect(body.targetLanguages).toContain('de');
	});

	it('ohne Anbieter-Konfiguration meldet capabilities enabled=false', async () => {
		const { harness } = await setup({ disabled: true });
		const body = await json(await harness.get('/translate/v1/capabilities'));
		expect(body).toMatchObject({
			enabled: false,
			provider: null,
			model: null,
			targetLanguages: []
		});
	});

	it('Kavita nicht erreichbar: 503', async () => {
		const { harness } = await setup({}, { pages: [], authStatus: 500 });
		expect((await harness.get('/translate/v1/capabilities')).status).toBe(503);
	});
});

describe('POST /translate/v1/page: Authentifizierung und Eingabe', () => {
	it('ohne Key: 401', async () => {
		const { harness } = await setup();
		expect((await harness.post(pageRequest(), null)).status).toBe(401);
		expect(harness.provider.calls).toHaveLength(0);
	});

	it('Key ungültig (Kavita antwortet 401): 401 wird durchgereicht, Anbieter nicht gefragt', async () => {
		const { harness } = await setup();
		const response = await harness.post(pageRequest(), OTHER_KEY);
		expect(response.status).toBe(401);
		expect((await json(response)).error.code).toBe('unauthorized');
		expect(harness.provider.calls).toHaveLength(0);
	});

	it('Seite nicht gefunden: 404', async () => {
		const { harness } = await setup();
		expect((await harness.post(pageRequest({ page: 9 }))).status).toBe(404);
	});

	it('ungültiges JSON und ungültige Felder: 400, Meldung ohne Werte', async () => {
		const { harness } = await setup();
		const raw = await harness.app.request('/translate/v1/page', {
			method: 'POST',
			headers: { 'x-api-key': TEST_KEY, 'content-type': 'application/json' },
			body: '{kaputt'
		});
		expect(raw.status).toBe(400);

		for (const bad of [
			pageRequest({ mode: 'alles' }),
			pageRequest({ mode: 'point' }),
			pageRequest({ mode: 'region', region: { x: 0, y: 0, w: 0, h: 0.5 } }),
			pageRequest({ mode: 'point', point: { x: 1.5, y: 0.2 } }),
			pageRequest({ targetLang: 'ge rman <script>' }),
			pageRequest({ chapterId: -1 }),
			pageRequest({ glossary: [{ source: '', target: 'x' }] }),
			pageRequest({ glossary: Array.from({ length: 101 }, () => ({ source: 'a', target: 'b' })) })
		]) {
			const response = await harness.post(bad);
			expect(response.status).toBe(400);
			expect(JSON.stringify(await json(response))).not.toContain('script');
		}
		expect(harness.provider.calls).toHaveLength(0);
	});

	it('zu großer Body: 413', async () => {
		const { harness } = await setup();
		const response = await harness.post(pageRequest({ pad: 'x'.repeat(70 * 1024) }));
		expect(response.status).toBe(413);
	});

	it('unbekannter Pfad: 404 als JSON', async () => {
		const { harness } = await setup();
		const response = await harness.get('/translate/v1/nichts');
		expect(response.status).toBe(404);
		expect((await json(response)).error.code).toBe('not_found');
	});
});

describe('Betriebsarten', () => {
	it('page: alle Blöcke, normierte Koordinaten, stabile Kennungen', async () => {
		const { harness } = await setup();
		const response = await harness.post(pageRequest());
		expect(response.status).toBe(200);
		const body = await json(response);
		expect(body.page).toEqual({ width: 400, height: 600 });
		expect(body.provider).toBe('fake');
		expect(body.cached).toBe(false);
		expect(body.blocks).toHaveLength(3);
		for (const block of body.blocks) {
			expect(block.id).toMatch(/^[0-9a-f]{12}$/);
			expect(block.bbox.x).toBeGreaterThanOrEqual(0);
			expect(block.bbox.x + block.bbox.w).toBeLessThanOrEqual(1);
			expect(['speech', 'caption', 'sfx', 'other']).toContain(block.kind);
		}
		// Das Modell sah die ganze Seite.
		expect(harness.provider.calls[0]?.options.mode).toBe('page');
		expect(harness.provider.calls[0]?.image.mime).toBe('image/jpeg');

		const again = await json(await harness.post(pageRequest({ force: true })));
		expect(again.blocks.map((b: { id: string }) => b.id)).toEqual(
			body.blocks.map((b: { id: string }) => b.id)
		);
	});

	it('point: genau der Block am Tippunkt, Koordinaten auf der ganzen Seite', async () => {
		const { harness } = await setup();
		const point = { x: 0.25, y: 0.15 };
		const body = await json(await harness.post(pageRequest({ mode: 'point', point })));
		expect(body.blocks).toHaveLength(1);
		const box = body.blocks[0].bbox;
		expect(point.x).toBeGreaterThanOrEqual(box.x);
		expect(point.x).toBeLessThanOrEqual(box.x + box.w);
		expect(point.y).toBeGreaterThanOrEqual(box.y);
		expect(point.y).toBeLessThanOrEqual(box.y + box.h);
		// Das Modell sah nur einen Ausschnitt: 35 % der kürzeren Seite = 140 px.
		const call = harness.provider.calls[0];
		expect(call?.image.width).toBe(140);
		expect(call?.image.height).toBe(140);
		expect(call?.options.point?.x).toBeCloseTo(0.5, 1);
	});

	it('region: Blöcke im Bereich', async () => {
		const { harness } = await setup();
		const region = { x: 0, y: 0, w: 1, h: 0.5 };
		const body = await json(await harness.post(pageRequest({ mode: 'region', region })));
		expect(body.blocks.length).toBeGreaterThan(0);
		for (const block of body.blocks) {
			expect(block.bbox.y + block.bbox.h).toBeLessThanOrEqual(0.5 + 1e-9);
		}
		expect(harness.provider.calls[0]?.image.height).toBe(300);
	});

	it('Namensliste geht an den Anbieter und in den Cache-Schlüssel', async () => {
		const { harness } = await setup();
		const glossary = [{ source: 'Fake Seite Eins', target: 'Erste Blase' }];
		const first = await json(await harness.post(pageRequest({ glossary })));
		expect(
			first.blocks.some((b: { translated: string }) => b.translated.includes('Erste Blase'))
		).toBe(true);
		expect(harness.provider.calls[0]?.options.glossary).toEqual(glossary);
		// Gleiche Liste in anderer Reihenfolge und Schreibweise: Treffer. Andere Liste: kein Treffer.
		expect((await json(await harness.post(pageRequest({ glossary })))).cached).toBe(true);
		expect((await json(await harness.post(pageRequest()))).cached).toBe(false);
	});
});

describe('Cache', () => {
	it('zweite Anfrage wird aus dem Cache beantwortet (cached=true), force umgeht ihn', async () => {
		const { harness, kavita } = await setup();
		const first = await json(await harness.post(pageRequest()));
		const second = await json(await harness.post(pageRequest()));
		expect(first.cached).toBe(false);
		expect(second.cached).toBe(true);
		expect(second.blocks).toEqual(first.blocks);
		expect(harness.provider.calls).toHaveLength(1);
		// Das Seitenbild wird jedes Mal bei Kavita geholt: Das prüft die Berechtigung.
		expect(kavita.imageRequests()).toBe(2);

		const forced = await json(await harness.post(pageRequest({ force: true })));
		expect(forced.cached).toBe(false);
		expect(harness.provider.calls).toHaveLength(2);
	});

	it('der Cache gilt nicht für andere Nutzer ohne gültigen Key', async () => {
		const { harness } = await setup();
		await harness.post(pageRequest());
		const response = await harness.post(pageRequest(), OTHER_KEY);
		expect(response.status).toBe(401);
	});

	it('Zielsprache, Betriebsart und Punkt gehören zum Schlüssel', async () => {
		const { harness } = await setup();
		await harness.post(pageRequest());
		expect((await json(await harness.post(pageRequest({ targetLang: 'en' })))).cached).toBe(false);
		const point = { x: 0.25, y: 0.15 };
		expect((await json(await harness.post(pageRequest({ mode: 'point', point })))).cached).toBe(
			false
		);
		// Tipp 0,3 % daneben: gerundet derselbe Eintrag.
		const near = { x: 0.252, y: 0.152 };
		expect(
			(await json(await harness.post(pageRequest({ mode: 'point', point: near })))).cached
		).toBe(true);
		expect(
			(await json(await harness.post(pageRequest({ mode: 'point', point: { x: 0.6, y: 0.6 } }))))
				.cached
		).toBe(false);
	});

	it('anderes Seitenbild, anderer Schlüssel', async () => {
		const other = await makePage(401, 600);
		const { harness } = await setup({}, { pages: [page, other] });
		await harness.post(pageRequest());
		expect((await json(await harness.post(pageRequest({ page: 1 })))).cached).toBe(false);
	});
});

describe('Tageslimit', () => {
	it('nach Erreichen des Limits: 429; Cache-Treffer zählen nicht', async () => {
		const { harness } = await setup(
			{ dailyLimit: 2 },
			{ pages: [page], validKeys: [TEST_KEY, OTHER_KEY] }
		);
		expect((await harness.post(pageRequest({ targetLang: 'en' }))).status).toBe(200);
		expect((await harness.post(pageRequest({ targetLang: 'fr' }))).status).toBe(200);
		const blocked = await harness.post(pageRequest({ targetLang: 'es' }));
		expect(blocked.status).toBe(429);
		expect((await json(blocked)).error.code).toBe('daily_limit_reached');
		// Schon Übersetztes liefert der Cache weiter.
		expect((await json(await harness.post(pageRequest({ targetLang: 'en' })))).cached).toBe(true);
		expect((await json(await harness.get('/translate/v1/capabilities'))).remainingToday).toBe(0);
		// Jeder Key hat sein eigenes Limit.
		expect(
			(await json(await harness.get('/translate/v1/capabilities', OTHER_KEY))).remainingToday
		).toBe(2);
		expect((await harness.post(pageRequest({ targetLang: 'es' }), OTHER_KEY)).status).toBe(200);
		expect(harness.provider.calls).toHaveLength(3);
	});

	it('ein Fehlschlag verbraucht kein Kontingent', async () => {
		const { harness } = await setup({
			dailyLimit: 1,
			provider: {
				respond: (_call, index) => {
					if (index === 0) throw new ProviderUnavailableError();
					return { blocks: [] };
				}
			}
		});
		expect((await harness.post(pageRequest())).status).toBe(503);
		expect((await harness.post(pageRequest())).status).toBe(200);
	});
});

describe('Fehler des Anbieters', () => {
	const valid = {
		blocks: [
			{
				bbox: { x: 0.1, y: 0.1, w: 0.2, h: 0.1 },
				kind: 'speech',
				original: 'Hallo',
				translated: 'Hello'
			}
		]
	};

	it('ungültige Antwort, dann gültige: eine Wiederholung genügt', async () => {
		const { harness } = await setup({
			provider: { respond: (_c, index) => (index === 0 ? { unsinn: true } : valid) }
		});
		const response = await harness.post(pageRequest());
		expect(response.status).toBe(200);
		expect((await json(response)).blocks).toHaveLength(1);
		expect(harness.provider.calls).toHaveLength(2);
	});

	it('zweimal ungültig: 422, nichts davon erreicht den Client', async () => {
		const secret = 'GEHEIME-MODELLAUSGABE';
		const { harness } = await setup({
			provider: {
				respond: () => ({ blocks: [{ bbox: 'nirgends', original: secret, translated: secret }] })
			}
		});
		const response = await harness.post(pageRequest());
		expect(response.status).toBe(422);
		const text = JSON.stringify(await json(response));
		expect(text).not.toContain(secret);
		expect(text).toContain('model_response_invalid');
		expect(harness.provider.calls).toHaveLength(2);
		// Auch nicht im Cache.
		expect((await harness.post(pageRequest())).status).toBe(422);
	});

	it('kein JSON, zweimal: 422', async () => {
		const { harness } = await setup({
			provider: {
				respond: () => {
					throw new ModelOutputError();
				}
			}
		});
		expect((await harness.post(pageRequest())).status).toBe(422);
		expect(harness.provider.calls).toHaveLength(2);
	});

	it('einzelne unbrauchbare Blöcke entfallen, die brauchbaren bleiben', async () => {
		const { harness } = await setup({
			provider: {
				respond: () => ({
					blocks: [
						valid.blocks[0],
						{ bbox: { x: 0, y: 0, w: 0, h: 0 }, kind: 'speech', original: 'leer', translated: 'x' },
						{ bbox: { x: 'a' }, original: 'kaputt', translated: 'x' }
					]
				})
			}
		});
		const body = await json(await harness.post(pageRequest()));
		expect(body.blocks).toHaveLength(1);
		expect(body.blocks[0].original).toBe('Hallo');
	});

	it('leere Liste ist gültig (Seite ohne Text)', async () => {
		const { harness } = await setup({ provider: { respond: () => ({ blocks: [] }) } });
		const response = await harness.post(pageRequest());
		expect(response.status).toBe(200);
		expect((await json(response)).blocks).toEqual([]);
	});

	it('Koordinaten werden auf 0..1 begrenzt', async () => {
		const { harness } = await setup({
			provider: {
				respond: () => ({
					blocks: [
						{
							bbox: { x: -0.2, y: 0.9, w: 0.5, h: 0.5 },
							kind: 'quatsch',
							original: 'a',
							translated: 'b'
						}
					]
				})
			}
		});
		const [block] = (await json(await harness.post(pageRequest()))).blocks;
		expect(block.bbox).toMatchObject({ x: 0, y: 0.9 });
		expect(block.bbox.x + block.bbox.w).toBeLessThanOrEqual(1);
		expect(block.bbox.y + block.bbox.h).toBeLessThanOrEqual(1 + 1e-9);
		expect(block.kind).toBe('other');
	});

	it('Anbieter nicht erreichbar: 503', async () => {
		const { harness } = await setup({
			provider: {
				respond: () => {
					throw new ProviderUnavailableError();
				}
			}
		});
		const response = await harness.post(pageRequest());
		expect(response.status).toBe(503);
		expect((await json(response)).error.code).toBe('provider_unavailable');
	});
});

describe('Kavita-Fehler', () => {
	it('Kavita nicht erreichbar: 503', async () => {
		const { harness } = await setup({ kavitaUrl: 'http://127.0.0.1:1' });
		expect((await harness.post(pageRequest())).status).toBe(503);
	});

	it('Kavita antwortet mit 500: 503', async () => {
		const { harness } = await setup({}, { imageStatus: 500 });
		expect((await harness.post(pageRequest())).status).toBe(503);
	});

	it('Bildgrößenlimit: zu großes Seitenbild wird abgebrochen (422)', async () => {
		const { harness } = await setup({ maxImageBytes: 500 }, { oversize: 50_000 });
		const response = await harness.post(pageRequest());
		expect(response.status).toBe(422);
		expect((await json(response)).error.code).toBe('image_too_large');
		expect(harness.provider.calls).toHaveLength(0);
	});

	it('kein Bild (z. B. HTML-Fehlerseite): 422, Anbieter nicht gefragt', async () => {
		const { harness } = await setup({}, { pages: [Buffer.from('<html>kein Bild</html>')] });
		const response = await harness.post(pageRequest());
		expect(response.status).toBe(422);
		expect((await json(response)).error.code).toBe('image_unreadable');
		expect(harness.provider.calls).toHaveLength(0);
	});
});

describe('Datenschutz (NFR-09)', () => {
	it('ohne Anbieter-Konfiguration: 503 und keinerlei ausgehende Verbindung', async () => {
		const urls: string[] = [];
		const spy: typeof fetch = (input) => {
			urls.push(String(input));
			return Promise.reject(new Error('Verbindung unerwünscht'));
		};
		const { harness } = await setup({ disabled: true, fetch: spy });
		const response = await harness.post(pageRequest());
		expect(response.status).toBe(503);
		expect((await json(response)).error.code).toBe('translation_disabled');
		expect(urls).toEqual([]);
		expect(harness.provider.calls).toHaveLength(0);
	});

	it('mit Anbieter geht nur Kavita-Verkehr über den Abruf des Seitenbilds; der Fake-Anbieter nutzt kein fetch', async () => {
		const hosts = new Set<string>();
		const spy: typeof fetch = (input, init) => {
			hosts.add(new URL(String(input)).host);
			return fetch(input, init);
		};
		const { harness, kavita } = await setup({ fetch: spy });
		await harness.post(pageRequest());
		expect([...hosts]).toEqual([new URL(kavita.url).host]);
	});

	it('Logs enthalten nie den Auth Key (auch nicht bei Fehlern)', async () => {
		const { harness } = await setup({}, { pages: [page], validKeys: [TEST_KEY] });
		await harness.get('/translate/v1/capabilities');
		await harness.post(pageRequest());
		await harness.post(pageRequest({ mode: 'point', point: { x: 0.2, y: 0.2 } }));
		await harness.post(pageRequest({ page: 5 }));
		await harness.post(pageRequest(), OTHER_KEY);
		await harness.post({ kaputt: true });
		expect(harness.logs.length).toBeGreaterThan(0);
		const all = harness.logs.join('\n');
		expect(all).not.toContain(TEST_KEY);
		expect(all).not.toContain(OTHER_KEY);
		expect(all).not.toContain('apiKey');
		for (const line of harness.logs) JSON.parse(line);
	});

	it('Antworten und Fehler nennen den Key nie', async () => {
		const { harness } = await setup();
		for (const response of [
			await harness.post(pageRequest(), OTHER_KEY),
			await harness.post(pageRequest({ page: 5 })),
			await harness.get('/translate/v1/capabilities', OTHER_KEY)
		]) {
			const text = await response.text();
			expect(text).not.toContain(TEST_KEY);
			expect(text).not.toContain(OTHER_KEY);
		}
	});
});
