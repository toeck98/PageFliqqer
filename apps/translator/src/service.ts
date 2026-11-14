// Ablauf einer Übersetzungsanfrage (T-703; plan.yaml: F-04). Reine Logik mit eingespeisten Abhängigkeiten:
// Das Seitenbild liegt schon vor (der Aufrufer hat es mit dessen Key von Kavita geholt).
//
//   Bild-Hash -> Cache (Treffer: cached=true, zählt nicht zum Tageslimit)
//   -> Tageslimit -> Ausschnitt -> Anbieter (eine Wiederholung bei ungültiger Antwort, sonst 422)
//   -> Blöcke prüfen, normieren, auf die Seite umrechnen, auswählen -> Cache -> Antwort

import { cacheKey, sha256, normalizeGlossary, type ResultCache } from './cache.ts';
import { finalizeBlocks, selectBlocks } from './blocks.ts';
import { cropFor, prepareImage, readPageSize } from './crop.ts';
import { toCropPoint } from './geometry.ts';
import { errors, ModelOutputError } from './errors.ts';
import type { DailyLimiter } from './limits.ts';
import type { Logger } from './log.ts';
import type { PromptSet } from './prompts.ts';
import type { TranslationProvider, ProviderImage, TranslateOptions } from './providers/types.ts';
import {
	parseModelOutput,
	type ModelBlock,
	type PageRequest,
	type PageResponse
} from './schema.ts';

export interface ServiceDeps {
	provider: TranslationProvider;
	prompts: PromptSet;
	cache: ResultCache;
	limiter: DailyLimiter;
	logger: Logger;
	pointCrop: number;
}

/** Ein Versuch plus eine Wiederholung (plan.yaml: T-703). */
export const MODEL_ATTEMPTS = 2;

async function askModel(
	deps: ServiceDeps,
	image: ProviderImage,
	options: TranslateOptions
): Promise<ModelBlock[]> {
	for (let attempt = 1; attempt <= MODEL_ATTEMPTS; attempt++) {
		let raw: unknown;
		try {
			raw = await deps.provider.translatePage(image, options);
		} catch (error) {
			if (error instanceof ModelOutputError) {
				deps.logger.warn('Modellantwort ist kein JSON', { attempt });
				continue;
			}
			// Netz, Zeitlimit, Ablehnung: alles Weitere bleibt im Dienst.
			deps.logger.warn('Anbieter nicht erreichbar', {
				attempt,
				error: error instanceof Error ? error.name : 'unknown'
			});
			throw errors.providerUnavailable();
		}
		const outcome = parseModelOutput(raw);
		if (outcome.ok) {
			if (outcome.dropped > 0) {
				deps.logger.warn('Unbrauchbare Blöcke verworfen', { dropped: outcome.dropped });
			}
			return outcome.blocks;
		}
		deps.logger.warn('Modellantwort entspricht nicht dem Schema', {
			attempt,
			reason: outcome.reason
		});
	}
	throw errors.unprocessable();
}

export async function translatePageImage(
	deps: ServiceDeps,
	request: PageRequest,
	bytes: Buffer,
	/** Kennung des Aufrufers für das Tageslimit (SHA-256 seines Keys). */
	caller: string
): Promise<PageResponse> {
	const { provider, prompts } = deps;
	const glossary = normalizeGlossary(request.glossary);
	const key = cacheKey({
		imageHash: sha256(bytes),
		targetLang: request.targetLang,
		sourceLang: request.sourceLang,
		provider: provider.id,
		model: provider.model,
		promptVersion: prompts.version,
		mode: request.mode,
		point: request.point,
		region: request.region,
		glossary
	});

	if (!request.force) {
		const hit = await deps.cache.get(key);
		if (hit) return { ...hit, cached: true };
	}

	if (!deps.limiter.tryConsume(caller)) throw errors.limitReached();
	try {
		const page = await readPageSize(bytes);
		const crop = cropFor(request, page, deps.pointCrop);
		const image = await prepareImage(bytes, crop);
		const models = await askModel(deps, image, {
			mode: request.mode,
			targetLang: request.targetLang,
			sourceLang: request.sourceLang,
			glossary,
			point:
				request.mode === 'point' && request.point
					? toCropPoint(request.point, crop, page)
					: undefined
		});
		const blocks = selectBlocks(request.mode, finalizeBlocks(models, crop, page), {
			point: request.point,
			region: request.region
		});
		const result = { page, blocks, provider: provider.id, model: provider.model };
		try {
			await deps.cache.set(key, result);
		} catch {
			// Ein Fehler beim Speichern ändert die Antwort nicht.
			deps.logger.warn('Cache-Eintrag konnte nicht geschrieben werden');
		}
		return { ...result, cached: false };
	} catch (error) {
		deps.limiter.refund(caller);
		throw error;
	}
}
