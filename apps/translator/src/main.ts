// Startet den Übersetzungsdienst (T-702).
//   pnpm --filter translator start
//
// Konfiguration: Umgebungsvariablen laut plan.yaml (architecture.config), siehe config.ts und
// docs/deploy/translator.md. Zusätzlich nur für Tests: TRANSLATOR_PROVIDER=fake (kein Netz) und
// TRANSLATOR_FAKE_DELAY_MS.

import { serve } from '@hono/node-server';
import { createDiskCache } from './cache.ts';
import { ConfigError, loadConfig, type Config } from './config.ts';
import { createKavitaClient } from './kavita.ts';
import { createDailyLimiter, createKeyVerdictCache } from './limits.ts';
import { createLogger } from './log.ts';
import { loadPrompts } from './prompts.ts';
import { createFakeProvider } from './providers/fake.ts';
import { createOpenAiCompatibleProvider } from './providers/openai-compatible.ts';
import type { TranslationProvider } from './providers/types.ts';
import { createApp } from './server.ts';

let config: Config;
try {
	config = loadConfig(process.env);
} catch (error) {
	// Die Meldung nennt nur Variablennamen (siehe config.ts).
	console.error(
		error instanceof ConfigError ? error.message : 'Konfiguration konnte nicht gelesen werden'
	);
	process.exit(1);
}

const logger = createLogger({ secrets: [config.apiKey] });
const prompts = loadPrompts();

let provider: TranslationProvider | undefined;
if (config.enabled) {
	provider =
		config.provider === 'fake'
			? createFakeProvider({ delayMs: Number(process.env.TRANSLATOR_FAKE_DELAY_MS ?? 0) || 0 })
			: createOpenAiCompatibleProvider({
					baseUrl: config.baseUrl,
					model: config.model,
					apiKey: config.apiKey,
					prompts
				});
}

const limiter = createDailyLimiter(config.dailyLimit);
const app = createApp({
	config,
	kavita: createKavitaClient({
		baseUrl: config.kavitaUpstream,
		maxImageBytes: config.maxImageBytes
	}),
	verdicts: createKeyVerdictCache(),
	limiter,
	logger,
	service: provider
		? {
				provider,
				prompts,
				cache: createDiskCache(config.cacheDir),
				limiter,
				logger,
				pointCrop: config.pointCrop
			}
		: undefined
});

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
	logger.info('Übersetzungsdienst gestartet', {
		port: info.port,
		enabled: config.enabled,
		provider: config.enabled ? config.provider : null,
		model: config.enabled ? config.model : null,
		promptVersion: prompts.version,
		dailyLimit: config.dailyLimit
	});
	if (!config.enabled) {
		logger.warn(
			'Kein Anbieter konfiguriert: Übersetzung ist aus, es werden keine Seiten versendet'
		);
	}
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
	process.on(signal, () => {
		server.close(() => process.exit(0));
		setTimeout(() => process.exit(0), 5000).unref();
	});
}
