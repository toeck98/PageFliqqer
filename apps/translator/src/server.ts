// HTTP-Schicht des Übersetzungsdienstes (T-702; plan.yaml: architecture.translator_api).
//
//   GET  /translate/healthz          ohne Anmeldung (Gesundheitsprüfung des Containers)
//   GET  /translate/v1/capabilities  { enabled, provider, model, targetLanguages[], dailyLimit, remainingToday }
//   POST /translate/v1/page          Seite, Bereich oder Blase übersetzen
//
// Alles unter /translate/v1 verlangt den Auth Key im Header x-api-key. Der Dienst prüft ihn bei Kavita
// (capabilities: A-02, mit kurzem Zwischenspeicher; page: schon der Abruf des Seitenbilds, A-17) und reicht
// ein 401 von Kavita durch. `createApp` ist eine Fabrik mit eingespeisten Abhängigkeiten (NFR-07).

import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import * as v from 'valibot';
import type { Config } from './config.ts';
import { errors, HttpError } from './errors.ts';
import type { KavitaClient } from './kavita.ts';
import type { DailyLimiter, KeyVerdictCache } from './limits.ts';
import { keyDigest, keyId, type Logger } from './log.ts';
import { PageRequestSchema } from './schema.ts';
import { translatePageImage, type ServiceDeps } from './service.ts';

/** Sprachen, die capabilities anbietet. Der Dienst nimmt jeden gültigen Sprachcode an (der Anbieter entscheidet). */
export const TARGET_LANGUAGES = [
	'de',
	'en',
	'fr',
	'es',
	'it',
	'pt',
	'nl',
	'pl',
	'sv',
	'ru',
	'ja',
	'ko',
	'zh'
] as const;

/** Größte Anfrage: Der Body trägt nur Kennungen, Koordinaten und die Namensliste. */
export const MAX_BODY_BYTES = 64 * 1024;

const MAX_KEY_LENGTH = 256;

export interface AppDeps {
	config: Pick<Config, 'enabled' | 'provider' | 'model' | 'dailyLimit'>;
	kavita: KavitaClient;
	verdicts: KeyVerdictCache;
	limiter: DailyLimiter;
	logger: Logger;
	/** Fehlt, wenn der Dienst nicht konfiguriert ist. */
	service?: ServiceDeps;
}

function errorBody(error: HttpError) {
	return { error: { code: error.code, message: error.message } };
}

export function createApp(deps: AppDeps): Hono {
	const app = new Hono();

	app.use('*', async (c, next) => {
		const started = Date.now();
		await next();
		c.header('Cache-Control', 'no-store');
		c.header('X-Content-Type-Options', 'nosniff');
		// Nur Methode, Pfad ohne Query, Status und Dauer.
		// Die Gesundheitsprüfung des Containers läuft alle 30 s und soll das Protokoll nicht füllen.
		const log = c.req.path === '/translate/healthz' ? deps.logger.debug : deps.logger.info;
		log('request', {
			method: c.req.method,
			path: c.req.path,
			status: c.res.status,
			ms: Date.now() - started
		});
	});

	app.onError((error, c) => {
		if (error instanceof HttpError) {
			return c.json(errorBody(error), error.status as 400);
		}
		deps.logger.error('Unerwarteter Fehler', { error: error.name });
		return c.json({ error: { code: 'internal', message: 'Interner Fehler.' } }, 500);
	});

	app.notFound((c) => c.json({ error: { code: 'not_found', message: 'Nicht gefunden.' } }, 404));

	app.get('/translate/healthz', (c) => c.text('ok'));

	/** Liest den Auth Key aus dem Header; fehlt er oder ist er unbrauchbar, 401. */
	function authKeyOf(header: string | undefined): string {
		// Kavita-Schlüssel bestehen aus druckbaren ASCII-Zeichen ohne Leerraum.
		if (!header || header.length > MAX_KEY_LENGTH || !/^[\x21-\x7e]+$/.test(header)) {
			throw errors.unauthorized();
		}
		return header;
	}

	app.get('/translate/v1/capabilities', async (c) => {
		const authKey = authKeyOf(c.req.header('x-api-key'));
		const caller = keyDigest(authKey);
		if (!deps.verdicts.isKnownValid(caller)) {
			if (!(await deps.kavita.verifyKey(authKey))) throw errors.unauthorized();
			deps.verdicts.markValid(caller);
		}
		const { config } = deps;
		return c.json({
			enabled: config.enabled,
			provider: config.enabled ? config.provider : null,
			model: config.enabled ? config.model : null,
			targetLanguages: config.enabled ? TARGET_LANGUAGES : [],
			dailyLimit: config.dailyLimit,
			remainingToday: deps.limiter.remaining(caller)
		});
	});

	app.post(
		'/translate/v1/page',
		bodyLimit({
			maxSize: MAX_BODY_BYTES,
			onError: (c) =>
				c.json({ error: { code: 'payload_too_large', message: 'Die Anfrage ist zu groß.' } }, 413)
		}),
		async (c) => {
			const authKey = authKeyOf(c.req.header('x-api-key'));
			const caller = keyDigest(authKey);

			let json: unknown;
			try {
				json = await c.req.json();
			} catch {
				throw errors.badRequest('Der Body ist kein gültiges JSON.');
			}
			const parsed = v.safeParse(PageRequestSchema, json);
			if (!parsed.success) {
				// Nur Feldnamen, keine Werte.
				const fields = [
					...new Set(
						parsed.issues.map((i) => i.path?.map((p) => String(p.key)).join('.') || '(Body)')
					)
				];
				throw errors.badRequest(`Ungültige Angaben: ${fields.join(', ')}`);
			}
			const request = parsed.output;
			if (!deps.service) throw errors.disabled();

			const image = await deps.kavita.fetchPage(
				authKey,
				request.chapterId,
				request.page,
				request.extractPdf
			);
			deps.verdicts.markValid(caller);

			const result = await translatePageImage(deps.service, request, image.bytes, caller);
			deps.logger.info('übersetzt', {
				caller: keyId(authKey),
				mode: request.mode,
				cached: result.cached,
				blocks: result.blocks.length
			});
			return c.json(result);
		}
	);

	return app;
}
