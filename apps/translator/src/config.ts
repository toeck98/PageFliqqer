// Konfiguration aus Umgebungsvariablen, geprüft beim Start (T-702; plan.yaml: architecture.config).
//
// Ohne Anbieter-Konfiguration (TRANSLATOR_BASE_URL und TRANSLATOR_MODEL leer) ist der Dienst "aus":
// capabilities meldet enabled=false, /page antwortet 503, und es entsteht keine Verbindung zu Dritten
// (NFR-09). Eine halbe Konfiguration (nur eine der beiden Variablen) ist ein Startfehler.
//
// Fehlermeldungen nennen nur Variablennamen, nie Werte: TRANSLATOR_API_KEY darf nirgends auftauchen.

import * as v from 'valibot';
import { DEFAULT_POINT_CROP } from './geometry.ts';

export const PROVIDERS = ['openai-compatible', 'fake'] as const;
export type ProviderName = (typeof PROVIDERS)[number];

export interface Config {
	kavitaUpstream: string;
	/** Aus: keine Anbieter-Konfiguration. */
	enabled: boolean;
	provider: ProviderName;
	baseUrl: string;
	model: string;
	/** Schlüssel des Anbieters; leer bei lokalem Server. Nie loggen. */
	apiKey: string;
	dailyLimit: number;
	cacheDir: string;
	port: number;
	host: string;
	pointCrop: number;
	maxImageBytes: number;
}

export class ConfigError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ConfigError';
	}
}

const httpUrl = v.pipe(
	v.string(),
	v.url(),
	v.check((value) => /^https?:\/\//i.test(value))
);

const EnvSchema = v.object({
	KAVITA_UPSTREAM: v.optional(httpUrl),
	TRANSLATOR_PROVIDER: v.optional(v.picklist(PROVIDERS), 'openai-compatible'),
	TRANSLATOR_BASE_URL: v.optional(httpUrl),
	TRANSLATOR_MODEL: v.optional(v.pipe(v.string(), v.maxLength(200))),
	TRANSLATOR_API_KEY: v.optional(v.string()),
	TRANSLATOR_DAILY_LIMIT: v.optional(
		v.pipe(v.string(), v.transform(Number), v.integer(), v.minValue(1), v.maxValue(100_000)),
		'300'
	),
	TRANSLATOR_CACHE_DIR: v.optional(v.string(), './cache'),
	TRANSLATOR_POINT_CROP: v.optional(
		v.pipe(v.string(), v.transform(Number), v.minValue(0.1), v.maxValue(1)),
		String(DEFAULT_POINT_CROP)
	),
	PORT: v.optional(
		v.pipe(v.string(), v.transform(Number), v.integer(), v.minValue(1), v.maxValue(65535)),
		'8787'
	),
	HOST: v.optional(v.string(), '127.0.0.1')
});

/** Compose reicht nicht gesetzte Variablen als leere Zeichenkette durch; leer gilt als nicht gesetzt. */
function withoutEmpty(env: Record<string, string | undefined>): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [key, value] of Object.entries(env)) {
		if (value !== undefined && value.trim() !== '') out[key] = value.trim();
	}
	return out;
}

export function loadConfig(env: Record<string, string | undefined>): Config {
	const result = v.safeParse(EnvSchema, withoutEmpty(env));
	if (!result.success) {
		const names = [
			...new Set(
				result.issues.map((issue) => issue.path?.map((p) => String(p.key)).join('.') ?? '?')
			)
		];
		throw new ConfigError(`Ungültige Konfiguration: ${names.join(', ')}`);
	}
	const e = result.output;
	if (!e.KAVITA_UPSTREAM) throw new ConfigError('KAVITA_UPSTREAM fehlt (z. B. http://kavita:5000)');

	let enabled: boolean;
	if (e.TRANSLATOR_PROVIDER === 'fake') {
		// Nur für Tests und E2E-Läufe: keine Verbindung nach außen.
		enabled = true;
	} else if (e.TRANSLATOR_BASE_URL && e.TRANSLATOR_MODEL) {
		enabled = true;
	} else if (e.TRANSLATOR_BASE_URL || e.TRANSLATOR_MODEL) {
		throw new ConfigError('TRANSLATOR_BASE_URL und TRANSLATOR_MODEL müssen zusammen gesetzt sein');
	} else {
		enabled = false;
	}

	return {
		kavitaUpstream: e.KAVITA_UPSTREAM.replace(/\/+$/, ''),
		enabled,
		provider: e.TRANSLATOR_PROVIDER,
		baseUrl: (e.TRANSLATOR_BASE_URL ?? '').replace(/\/+$/, ''),
		model: e.TRANSLATOR_PROVIDER === 'fake' ? 'fake-model' : (e.TRANSLATOR_MODEL ?? ''),
		apiKey: e.TRANSLATOR_API_KEY ?? '',
		dailyLimit: e.TRANSLATOR_DAILY_LIMIT,
		cacheDir: e.TRANSLATOR_CACHE_DIR,
		port: e.PORT,
		host: e.HOST,
		pointCrop: e.TRANSLATOR_POINT_CROP,
		maxImageBytes: 20 * 1024 * 1024
	};
}
