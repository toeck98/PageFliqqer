// Schemas des Dienstes (T-703): Anfrage des Clients, Antwort des Modells, Antwort des Dienstes.
//
// Die Antwort des Modells ist nie vertrauenswürdig: `parseModelOutput` prüft sie Block für Block und
// gibt nur Blöcke zurück, die dem Vertrag entsprechen. Was den Client erreicht, ist immer ein
// `PageResponse` (plan.yaml: architecture.translator_api).

import * as v from 'valibot';

export const MODES = ['point', 'region', 'page'] as const;
export type Mode = (typeof MODES)[number];

export const KINDS = ['speech', 'caption', 'sfx', 'other'] as const;
export type Kind = (typeof KINDS)[number];

/** Grenzen der Namensliste: genug für Figuren und Orte einer Serie, zu klein für Missbrauch als Prompt. */
export const GLOSSARY_MAX_ENTRIES = 100;
export const GLOSSARY_MAX_TEXT = 80;

const fraction = v.pipe(v.number(), v.minValue(0), v.maxValue(1));
const langCode = v.pipe(
	v.string(),
	v.regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/, 'Sprachcode (z. B. de, en, pt-BR)')
);
const glossaryText = v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(GLOSSARY_MAX_TEXT));

export const PointSchema = v.object({ x: fraction, y: fraction });
export const RegionSchema = v.pipe(
	v.object({ x: fraction, y: fraction, w: fraction, h: fraction }),
	v.check((r) => r.w > 0 && r.h > 0, 'Bereich hat keine Fläche')
);

export const PageRequestSchema = v.pipe(
	v.object({
		chapterId: v.pipe(v.number(), v.integer(), v.minValue(0)),
		page: v.pipe(v.number(), v.integer(), v.minValue(0)),
		targetLang: langCode,
		mode: v.picklist(MODES),
		point: v.optional(PointSchema),
		region: v.optional(RegionSchema),
		glossary: v.optional(
			v.pipe(
				v.array(v.object({ source: glossaryText, target: glossaryText })),
				v.maxLength(GLOSSARY_MAX_ENTRIES)
			),
			[]
		),
		sourceLang: v.optional(langCode),
		extractPdf: v.optional(v.boolean(), false),
		force: v.optional(v.boolean(), false)
	}),
	v.forward(
		v.check((r) => r.mode !== 'point' || r.point !== undefined, 'mode=point verlangt point'),
		['point']
	),
	v.forward(
		v.check((r) => r.mode !== 'region' || r.region !== undefined, 'mode=region verlangt region'),
		['region']
	)
);
export type PageRequest = v.InferOutput<typeof PageRequestSchema>;

export interface BBox {
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface Block {
	id: string;
	bbox: BBox;
	kind: Kind;
	original: string;
	translated: string;
	confidence?: number;
}

export interface PageResponse {
	page: { width: number; height: number };
	blocks: Block[];
	provider: string;
	model: string;
	cached: boolean;
}

// ---- Antwort des Modells ---------------------------------------------------------------------

const finite = v.pipe(v.number(), v.finite());

/** Ein Block, wie ihn das Modell liefert: Koordinaten noch nicht normiert, Art tolerant. */
export const ModelBlockSchema = v.object({
	bbox: v.object({ x: finite, y: finite, w: finite, h: finite }),
	kind: v.optional(v.fallback(v.picklist(KINDS), 'other'), 'other'),
	original: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(4000)),
	translated: v.pipe(v.string(), v.trim(), v.maxLength(4000)),
	// Eine unbrauchbare Angabe verwirft nur die Konfidenz, nicht den Block.
	confidence: v.optional(
		v.pipe(
			v.unknown(),
			v.transform((value) =>
				typeof value === 'number' && value >= 0 && value <= 1 ? value : undefined
			)
		)
	)
});
export type ModelBlock = v.InferOutput<typeof ModelBlockSchema>;

const ModelEnvelopeSchema = v.object({ blocks: v.array(v.unknown()) });

export type ModelOutcome =
	{ ok: true; blocks: ModelBlock[]; dropped: number } | { ok: false; reason: string };

/**
 * Prüft die geparste JSON-Antwort des Modells. Einzelne unbrauchbare Blöcke werden verworfen. Hat das
 * Modell Blöcke geliefert und keiner ist brauchbar, gilt die Antwort als ungültig (Wiederholung, dann 422).
 * Eine leere Liste ist gültig: Die Seite hat keinen Text.
 */
export function parseModelOutput(raw: unknown): ModelOutcome {
	const envelope = v.safeParse(ModelEnvelopeSchema, raw);
	if (!envelope.success) return { ok: false, reason: 'envelope' };
	const blocks: ModelBlock[] = [];
	for (const candidate of envelope.output.blocks) {
		const parsed = v.safeParse(ModelBlockSchema, candidate);
		if (parsed.success) blocks.push(parsed.output);
	}
	const dropped = envelope.output.blocks.length - blocks.length;
	if (blocks.length === 0 && dropped > 0) return { ok: false, reason: 'no-valid-block' };
	return { ok: true, blocks, dropped };
}

/** Form der Einträge im Plattencache; ein beschädigter Eintrag zählt als Fehlschlag. */
export const CachedResultSchema = v.object({
	page: v.object({
		width: v.pipe(v.number(), v.integer(), v.minValue(1)),
		height: v.pipe(v.number(), v.integer(), v.minValue(1))
	}),
	blocks: v.array(
		v.object({
			id: v.string(),
			bbox: v.object({ x: fraction, y: fraction, w: fraction, h: fraction }),
			kind: v.picklist(KINDS),
			original: v.string(),
			translated: v.string(),
			confidence: v.optional(fraction)
		})
	),
	provider: v.string(),
	model: v.string()
});
export type CachedResult = v.InferOutput<typeof CachedResultSchema>;
