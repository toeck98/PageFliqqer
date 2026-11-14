// Hilfen für die Tests des Dienstes: synthetische Seitenbilder, ein kleines Kavita zum Anfassen und ein
// vollständig verdrahteter App-Aufbau mit Fake-Anbieter. Alles hier ist erfunden; echte Schlüssel und
// urheberrechtlich geschützte Seiten kommen nie vor.

import { createServer, type Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { createDiskCache } from '../src/cache.ts';
import { createKavitaClient } from '../src/kavita.ts';
import { createDailyLimiter, createKeyVerdictCache } from '../src/limits.ts';
import { createLogger } from '../src/log.ts';
import { loadPrompts } from '../src/prompts.ts';
import {
	createFakeProvider,
	type FakeProvider,
	type FakeProviderOptions
} from '../src/providers/fake.ts';
import { createApp } from '../src/server.ts';
import type { Config } from '../src/config.ts';

/** Auffälliger Testschlüssel: Die Log-Tests suchen danach. */
export const TEST_KEY = 'TESTKEY-aaaa1111bbbb2222cccc3333';
export const OTHER_KEY = 'TESTKEY-zzzz9999yyyy8888xxxx7777';
export const PROVIDER_SECRET = 'PROVIDER-SECRET-77778888';

/** Eine Seite mit zwei hellen Flächen auf grauem Grund (Größe frei wählbar). */
export async function makePage(width = 400, height = 600): Promise<Buffer> {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
		<rect width="100%" height="100%" fill="#888"/>
		<rect x="${width * 0.1}" y="${height * 0.1}" width="${width * 0.3}" height="${height * 0.1}" fill="#fff"/>
		<rect x="${width * 0.55}" y="${height * 0.6}" width="${width * 0.3}" height="${height * 0.1}" fill="#fff"/>
	</svg>`;
	return sharp(Buffer.from(svg)).png().toBuffer();
}

export interface StubKavita {
	url: string;
	/** Anzahl der Abrufe von Reader/image. */
	imageRequests: () => number;
	close(): Promise<void>;
}

export interface StubKavitaOptions {
	pages?: Buffer[];
	validKeys?: string[];
	/** Antwort für Reader/image erzwingen (Statuscode). */
	imageStatus?: number;
	/** Antwort von authkey-expires erzwingen. */
	authStatus?: number;
	/** Seitenbild stattdessen mit dieser Größe liefern (ohne Content-Length, Streaming). */
	oversize?: number;
}

export async function startStubKavita(options: StubKavitaOptions): Promise<StubKavita> {
	const validKeys = new Set(options.validKeys ?? [TEST_KEY]);
	let images = 0;
	const server: Server = createServer((req, res) => {
		const url = new URL(req.url ?? '/', 'http://stub.invalid');
		const header = req.headers['x-api-key'];
		const key = url.searchParams.get('apiKey') ?? (typeof header === 'string' ? header : '');
		if (url.pathname === '/api/Plugin/authkey-expires') {
			res.statusCode = options.authStatus ?? (validKeys.has(key) ? 200 : 401);
			res.setHeader('content-type', 'application/json');
			res.end('{"expiresAt":"2099-01-01T00:00:00Z"}');
			return;
		}
		if (url.pathname === '/api/Reader/image') {
			images++;
			if (!validKeys.has(key)) {
				res.statusCode = 401;
				res.end();
				return;
			}
			if (options.imageStatus) {
				res.statusCode = options.imageStatus;
				res.end();
				return;
			}
			if (options.oversize) {
				res.setHeader('content-type', 'image/png');
				res.write(Buffer.alloc(options.oversize, 1));
				res.end();
				return;
			}
			const page = options.pages?.[Number(url.searchParams.get('page'))];
			if (!page) {
				res.statusCode = 404;
				res.end();
				return;
			}
			res.setHeader('content-type', 'image/png');
			res.end(page);
			return;
		}
		res.statusCode = 404;
		res.end();
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const address = server.address() as { port: number };
	return {
		url: `http://127.0.0.1:${address.port}`,
		imageRequests: () => images,
		close: () =>
			new Promise<void>((resolve) => {
				server.closeAllConnections();
				server.close(() => resolve());
			})
	};
}

export interface Harness {
	app: ReturnType<typeof createApp>;
	provider: FakeProvider;
	logs: string[];
	cacheDir: string;
	cleanup(): Promise<void>;
	/** Anfrage mit Auth Key (Standard TEST_KEY) an den Dienst. */
	post(body: unknown, key?: string | null): Promise<Response>;
	get(path: string, key?: string | null): Promise<Response>;
}

export interface HarnessOptions {
	kavitaUrl: string;
	provider?: FakeProviderOptions;
	dailyLimit?: number;
	/** Dienst ohne Anbieter (Funktion aus). */
	disabled?: boolean;
	maxImageBytes?: number;
	fetch?: typeof fetch;
}

export async function createHarness(options: HarnessOptions): Promise<Harness> {
	const cacheDir = await mkdtemp(join(tmpdir(), 'translator-test-'));
	const logs: string[] = [];
	const logger = createLogger({ write: (line) => logs.push(line), secrets: [PROVIDER_SECRET] });
	const provider = createFakeProvider(options.provider);
	const prompts = loadPrompts();
	const limiter = createDailyLimiter(options.dailyLimit ?? 300);
	const config: Pick<Config, 'enabled' | 'provider' | 'model' | 'dailyLimit'> = {
		enabled: !options.disabled,
		provider: 'fake',
		model: provider.model,
		dailyLimit: limiter.limit
	};
	const app = createApp({
		config,
		kavita: createKavitaClient({
			baseUrl: options.kavitaUrl,
			maxImageBytes: options.maxImageBytes ?? 20 * 1024 * 1024,
			fetch: options.fetch
		}),
		verdicts: createKeyVerdictCache(),
		limiter,
		logger,
		service: options.disabled
			? undefined
			: { provider, prompts, cache: createDiskCache(cacheDir), limiter, logger, pointCrop: 0.35 }
	});
	const headers = (key: string | null | undefined): Record<string, string> => {
		const out: Record<string, string> = { 'content-type': 'application/json' };
		if (key !== null) out['x-api-key'] = key ?? TEST_KEY;
		return out;
	};
	return {
		app,
		provider,
		logs,
		cacheDir,
		cleanup: () => rm(cacheDir, { recursive: true, force: true }),
		post: (body, key) =>
			Promise.resolve(
				app.request('/translate/v1/page', {
					method: 'POST',
					headers: headers(key),
					body: JSON.stringify(body)
				})
			),
		get: (path, key) => Promise.resolve(app.request(path, { headers: headers(key) }))
	};
}

/** Gültige Anfrage für Kapitel 1, Seite 0 (ganze Seite). */
export function pageRequest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return { chapterId: 1, page: 0, targetLang: 'de', mode: 'page', ...overrides };
}
