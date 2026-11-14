// Adapter für die OpenAI-kompatible Schnittstelle gegen einen Fake-fetch (T-703). Es gibt keine echte
// Verbindung; Qualität und Verhalten realer Modelle misst der Spike T-701 (nicht gemessen).

import { describe, expect, it } from 'vitest';
import { ModelOutputError, ProviderUnavailableError } from '../src/errors.ts';
import { createOpenAiCompatibleProvider, extractJson } from '../src/providers/openai-compatible.ts';
import { loadPrompts } from '../src/prompts.ts';
import type { ProviderImage } from '../src/providers/types.ts';
import { PROVIDER_SECRET } from './helpers.ts';

const prompts = loadPrompts();
const image: ProviderImage = {
	bytes: Buffer.from('jpeg'),
	mime: 'image/jpeg',
	width: 1,
	height: 1
};
const options = { mode: 'page' as const, targetLang: 'de', glossary: [] };

interface Recorded {
	url: string;
	headers: Record<string, string>;
	body: any; // eslint-disable-line @typescript-eslint/no-explicit-any -- Testaufzeichnung, Form wird geprüft
}

function fakeFetch(responses: (Response | Error)[]): { fetch: typeof fetch; calls: Recorded[] } {
	const calls: Recorded[] = [];
	return {
		calls,
		fetch: async (input, init) => {
			calls.push({
				url: String(input),
				headers: init?.headers as Record<string, string>,
				body: JSON.parse(String(init?.body))
			});
			const next = responses.shift();
			if (!next) throw new Error('keine Antwort vorgesehen');
			if (next instanceof Error) throw next;
			return next;
		}
	};
}

const completion = (content: string): Response =>
	new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });

function provider(responses: (Response | Error)[], apiKey = '') {
	const fake = fakeFetch(responses);
	return {
		...fake,
		provider: createOpenAiCompatibleProvider({
			baseUrl: 'http://modell.test/v1/',
			model: 'bild-modell',
			apiKey,
			prompts,
			fetch: fake.fetch
		})
	};
}

describe('Chat-Completions-Anfrage', () => {
	it('sendet Modell, Bild als data-URL, Prompt und erzwungenes JSON-Schema', async () => {
		const { provider: p, calls } = provider([completion('{"blocks":[]}')]);
		expect(await p.translatePage(image, options)).toEqual({ blocks: [] });
		const call = calls[0];
		expect(call?.url).toBe('http://modell.test/v1/chat/completions');
		expect(call?.body.model).toBe('bild-modell');
		expect(call?.body.response_format.type).toBe('json_schema');
		expect(call?.body.response_format.json_schema.schema.required).toEqual(['blocks']);
		const user = call?.body.messages[1].content;
		expect(user[0].type).toBe('text');
		expect(user[1].image_url.url).toBe(
			`data:image/jpeg;base64,${Buffer.from('jpeg').toString('base64')}`
		);
		expect(call?.body.messages[0].content).toContain('German');
	});

	it('Schlüssel nur im Authorization-Header, nie im Body oder in der URL; ohne Schlüssel kein Header', async () => {
		const withKey = provider([completion('{"blocks":[]}')], PROVIDER_SECRET);
		await withKey.provider.translatePage(image, options);
		const call = withKey.calls[0];
		expect(call?.headers.authorization).toBe(`Bearer ${PROVIDER_SECRET}`);
		expect(JSON.stringify(call?.body)).not.toContain(PROVIDER_SECRET);
		expect(call?.url).not.toContain(PROVIDER_SECRET);

		const without = provider([completion('{"blocks":[]}')]);
		await without.provider.translatePage(image, options);
		expect(without.calls[0]?.headers.authorization).toBeUndefined();
	});

	it('fällt auf json_object zurück, wenn der Server json_schema ablehnt, und merkt es sich', async () => {
		const { provider: p, calls } = provider([
			new Response('unsupported', { status: 400 }),
			completion('{"blocks":[]}'),
			completion('{"blocks":[]}')
		]);
		await p.translatePage(image, options);
		await p.translatePage(image, options);
		expect(calls.map((c) => c.body.response_format.type)).toEqual([
			'json_schema',
			'json_object',
			'json_object'
		]);
	});
});

describe('Antworten', () => {
	it('liest JSON mit Markdown-Zäunen und Text drumherum', async () => {
		expect(extractJson('```json\n{"blocks":[]}\n```')).toEqual({ blocks: [] });
		expect(extractJson('Hier: {"blocks":[]} Fertig.')).toEqual({ blocks: [] });
		expect(() => extractJson('kein json')).toThrow(ModelOutputError);
	});

	it('liest Inhalte in Teilen (Liste)', async () => {
		const response = new Response(
			JSON.stringify({
				choices: [
					{
						message: {
							content: [
								{ type: 'text', text: '{"blocks":' },
								{ type: 'text', text: '[]}' }
							]
						}
					}
				]
			})
		);
		const { provider: p } = provider([response]);
		expect(await p.translatePage(image, options)).toEqual({ blocks: [] });
	});

	it.each([
		['Inhalt fehlt', new Response(JSON.stringify({ choices: [] }))],
		['Antwort ist kein JSON', new Response('<html>')],
		['Inhalt ist kein JSON', completion('Entschuldigung, das kann ich nicht.')]
	])('%s: ModelOutputError', async (_name, response) => {
		const { provider: p } = provider([response]);
		await expect(p.translatePage(image, options)).rejects.toBeInstanceOf(ModelOutputError);
	});
});

describe('Anbieter nicht erreichbar', () => {
	it.each([
		['Netzfehler', new Error(`connect ECONNREFUSED ${PROVIDER_SECRET}`)],
		['401 des Anbieters', new Response('', { status: 401 })],
		['429 des Anbieters', new Response('', { status: 429 })],
		['500 des Anbieters', new Response('', { status: 500 })]
	])('%s: ProviderUnavailableError ohne Einzelheiten', async (_name, outcome) => {
		const { provider: p } = provider([outcome]);
		const error = await p.translatePage(image, options).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(ProviderUnavailableError);
		expect(String((error as Error).message)).not.toContain(PROVIDER_SECRET);
	});
});
