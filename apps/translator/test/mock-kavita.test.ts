// Integration gegen den Mock-Kavita des Repositories (packages/mock-kavita): Der Dienst holt das
// Seitenbild so, wie Kavita 0.9.1.4 es verlangt (Header x-api-key und Query-Parameter apiKey, T-008).

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_KEY, createMockKavita } from '../../../packages/mock-kavita/src/server.ts';
import { createHarness, pageRequest, type Harness } from './helpers.ts';

const mock = createMockKavita({ requireApiKeyQuery: true });
let harness: Harness;

beforeAll(async () => {
	const port = await mock.listen(0, '127.0.0.1');
	harness = await createHarness({ kavitaUrl: `http://127.0.0.1:${port}` });
});

afterAll(async () => {
	await harness.cleanup();
	await mock.close();
});

describe('Mock-Kavita', () => {
	it('capabilities und Übersetzung einer Seite mit gültigem Key', async () => {
		expect((await harness.get('/translate/v1/capabilities', DEFAULT_KEY)).status).toBe(200);
		const response = await harness.post(pageRequest({ chapterId: 101, page: 1 }), DEFAULT_KEY);
		expect(response.status).toBe(200);
		const body = (await response.json()) as { page: { width: number }; blocks: unknown[] };
		expect(body.page.width).toBeGreaterThan(0);
		expect(body.blocks.length).toBeGreaterThan(0);
	});

	it('ungültiger Key: 401; unbekanntes Kapitel und unbekannte Seite: 404', async () => {
		expect((await harness.post(pageRequest({ chapterId: 101 }), 'falscher-key')).status).toBe(401);
		expect((await harness.post(pageRequest({ chapterId: 99999 }), DEFAULT_KEY)).status).toBe(404);
		expect(
			(await harness.post(pageRequest({ chapterId: 101, page: 500 }), DEFAULT_KEY)).status
		).toBe(404);
	});
});
