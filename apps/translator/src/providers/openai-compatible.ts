// Adapter für die OpenAI-kompatible Chat-Completions-Schnittstelle (T-703, D-16).
//
// Funktioniert mit lokalen Servern (Ollama, LM Studio) und Cloud-Anbietern. Das Bild geht als data-URL im
// Nachrichteninhalt. Die JSON-Ausgabe wird per response_format erzwungen: zuerst json_schema, und wenn der
// Server es ablehnt (400/422), wird auf json_object zurückgefallen und das für die Laufzeit gemerkt.
//
// Der API-Schlüssel steht nur im Header Authorization; Fehler tragen nie Antworttexte oder URLs.

import { ModelOutputError, ProviderUnavailableError } from '../errors.ts';
import { buildPrompts, type PromptSet } from '../prompts.ts';
import type { ProviderImage, TranslateOptions, TranslationProvider } from './types.ts';

export interface OpenAiCompatibleOptions {
	baseUrl: string;
	model: string;
	/** Leer bei lokalem Server. */
	apiKey: string;
	prompts: PromptSet;
	fetch?: typeof fetch;
	timeoutMs?: number;
}

/** Lokale Modelle brauchen für eine Seite oft eine Minute; Caddy wartet 120 s. */
const DEFAULT_TIMEOUT_MS = 100_000;

type ResponseFormat = 'json_schema' | 'json_object';

/** Entfernt Markdown-Zäune, die manche Modelle trotz Anweisung um das JSON setzen. */
export function extractJson(content: string): unknown {
	let text = content.trim();
	const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
	if (fenced?.[1] !== undefined) text = fenced[1];
	try {
		return JSON.parse(text);
	} catch {
		// Letzter Versuch: vom ersten { bis zum letzten }.
		const start = text.indexOf('{');
		const end = text.lastIndexOf('}');
		if (start >= 0 && end > start) {
			try {
				return JSON.parse(text.slice(start, end + 1));
			} catch {
				// fällt durch
			}
		}
		throw new ModelOutputError();
	}
}

function contentOf(body: unknown): string {
	const message = (body as { choices?: { message?: { content?: unknown } }[] })?.choices?.[0]
		?.message;
	const content = message?.content;
	if (typeof content === 'string') return content;
	if (Array.isArray(content)) {
		return content
			.map((part) =>
				typeof (part as { text?: unknown })?.text === 'string'
					? (part as { text: string }).text
					: ''
			)
			.join('');
	}
	throw new ModelOutputError();
}

export function createOpenAiCompatibleProvider(
	options: OpenAiCompatibleOptions
): TranslationProvider {
	const doFetch = options.fetch ?? globalThis.fetch;
	const endpoint = `${options.baseUrl.replace(/\/+$/, '')}/chat/completions`;
	let format: ResponseFormat = 'json_schema';

	async function post(
		image: ProviderImage,
		translate: TranslateOptions,
		responseFormat: ResponseFormat
	): Promise<Response> {
		const { system, user } = buildPrompts(options.prompts, translate);
		const headers: Record<string, string> = { 'content-type': 'application/json' };
		if (options.apiKey) headers.authorization = `Bearer ${options.apiKey}`;
		const signals = [AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS)];
		if (translate.signal) signals.push(translate.signal);
		try {
			return await doFetch(endpoint, {
				method: 'POST',
				headers,
				redirect: 'error',
				signal: AbortSignal.any(signals),
				body: JSON.stringify({
					model: options.model,
					temperature: 0,
					messages: [
						{ role: 'system', content: system },
						{
							role: 'user',
							content: [
								{ type: 'text', text: user },
								{
									type: 'image_url',
									image_url: { url: `data:${image.mime};base64,${image.bytes.toString('base64')}` }
								}
							]
						}
					],
					response_format:
						responseFormat === 'json_schema'
							? {
									type: 'json_schema',
									json_schema: {
										name: 'page_translation',
										strict: true,
										schema: options.prompts.schema
									}
								}
							: { type: 'json_object' }
				})
			});
		} catch {
			throw new ProviderUnavailableError();
		}
	}

	return {
		id: 'openai-compatible',
		model: options.model,

		async translatePage(image, translate) {
			let response = await post(image, translate, format);
			if (format === 'json_schema' && (response.status === 400 || response.status === 422)) {
				await response.body?.cancel().catch(() => undefined);
				format = 'json_object';
				response = await post(image, translate, format);
			}
			if (!response.ok) {
				await response.body?.cancel().catch(() => undefined);
				throw new ProviderUnavailableError();
			}
			let body: unknown;
			try {
				body = await response.json();
			} catch {
				throw new ModelOutputError();
			}
			return extractJson(contentOf(body));
		}
	};
}
