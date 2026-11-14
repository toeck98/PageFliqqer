// Typen und Prüfschemata der Übersetzung (T-704, plan.yaml: architecture.translator_api).
//
// Alles, was vom Übersetzungsdienst oder aus IndexedDB kommt, läuft durch diese Schemata (valibot):
// Der Dienst validiert zwar selbst, aber der Client verlässt sich nie darauf (ältere Version, Handarbeit).

import * as v from 'valibot';

/** Betriebsarten des Dienstes: ein Punkt (eine Blase), ein Rechteck oder die ganze Seite. */
export const TRANSLATE_MODES = ['point', 'region', 'page'] as const;
export type TranslateMode = (typeof TRANSLATE_MODES)[number];

const unit = v.pipe(v.number(), v.finite(), v.minValue(0), v.maxValue(1));

export const BboxSchema = v.object({ x: unit, y: unit, w: unit, h: unit });
/** Rechteck in Anteilen der ganzen Seite (0..1, Ursprung links oben). */
export type Bbox = v.InferOutput<typeof BboxSchema>;

export const PointSchema = v.object({ x: unit, y: unit });
/** Punkt in Anteilen der ganzen Seite. */
export type PagePoint = v.InferOutput<typeof PointSchema>;

export const BLOCK_KINDS = ['speech', 'caption', 'sfx', 'other'] as const;

export const BlockSchema = v.object({
	id: v.pipe(v.string(), v.minLength(1)),
	bbox: BboxSchema,
	kind: v.picklist(BLOCK_KINDS),
	original: v.string(),
	translated: v.string(),
	confidence: v.optional(unit)
});
/** Ein erkannter und übersetzter Textblock. */
export type Block = v.InferOutput<typeof BlockSchema>;

export const PageResponseSchema = v.object({
	page: v.object({ width: v.number(), height: v.number() }),
	blocks: v.array(BlockSchema),
	provider: v.string(),
	model: v.string(),
	cached: v.boolean()
});
export type PageResponse = v.InferOutput<typeof PageResponseSchema>;

export const CapabilitiesSchema = v.object({
	enabled: v.boolean(),
	provider: v.nullish(v.string()),
	model: v.nullish(v.string()),
	targetLanguages: v.optional(v.array(v.string()), []),
	dailyLimit: v.nullish(v.number()),
	remainingToday: v.nullish(v.number())
});
export type Capabilities = v.InferOutput<typeof CapabilitiesSchema>;

/** Ergebnis, wenn der Dienst fehlt, aus ist oder nicht antwortet: die Funktion bleibt unsichtbar. */
export const NO_SERVICE: Capabilities = { enabled: false, targetLanguages: [] };

export interface GlossaryEntry {
	source: string;
	target: string;
}

export interface TranslateRequest {
	/** Kennung des Kapitels bei Kavita (Ganzzahl). */
	chapterId: number;
	/** Seite, nullbasiert. */
	page: number;
	targetLang: string;
	sourceLang?: string;
	mode: TranslateMode;
	point?: PagePoint;
	region?: Bbox;
	glossary?: GlossaryEntry[];
	/** Das Kapitel ist ein PDF (Kavita gibt die Seiten nur mit extractPdf als Bild heraus). */
	extractPdf?: boolean;
	force?: boolean;
}

/** Fehlerarten, wie die Oberfläche sie unterscheidet. Der Text einer Meldung enthält nie den Auth Key. */
export type TranslateErrorKind =
	| 'unauthorized'
	| 'not-found'
	| 'unusable'
	| 'limit'
	| 'unavailable'
	| 'disabled'
	| 'offline'
	| 'invalid'
	| 'aborted';

export class TranslateError extends Error {
	readonly kind: TranslateErrorKind;
	readonly status: number | undefined;

	constructor(kind: TranslateErrorKind, status?: number) {
		// Nur die Art, nie Anfrage- oder Antwortinhalte: In Meldungen und Protokollen steht kein Schlüssel.
		super(`translate:${kind}`);
		this.name = 'TranslateError';
		this.kind = kind;
		this.status = status;
	}
}

export function isTranslateError(error: unknown): error is TranslateError {
	return error instanceof TranslateError;
}
