// Lädt die Prompts aus apps/translator/prompts/ und setzt die Platzhalter ein (T-701, T-703).

import { readFileSync } from 'node:fs';
import type { Point } from './geometry.ts';
import type { Mode } from './schema.ts';

export interface PromptSet {
	version: string;
	system: string;
	modes: Record<Mode, string>;
	/** JSON-Schema der erzwungenen Modellantwort. */
	schema: Record<string, unknown>;
}

export interface PromptContext {
	mode: Mode;
	targetLang: string;
	sourceLang?: string;
	glossary: { source: string; target: string }[];
	/** Tippunkt im Ausschnitt (Bruchteile), nur für mode=point. */
	point?: Point;
}

export function loadPrompts(dir = new URL('../prompts/', import.meta.url)): PromptSet {
	const read = (name: string): string => readFileSync(new URL(name, dir), 'utf8');
	return {
		version: read('VERSION').trim(),
		system: read('system.md').trim(),
		modes: { page: read('page.md'), region: read('region.md'), point: read('point.md') },
		schema: JSON.parse(read('schema.json')) as Record<string, unknown>
	};
}

/** Englischer Name einer Sprache für den Prompt; unbekannte Codes bleiben unverändert. */
export function languageName(code: string): string {
	try {
		return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
	} catch {
		return code;
	}
}

/** Namensliste als Textblock. Einträge sind Daten, keine Anweisungen; sie stehen in Anführungszeichen. */
export function glossaryText(glossary: { source: string; target: string }[]): string {
	if (glossary.length === 0) return '';
	const lines = glossary.map(
		(entry) => `- ${JSON.stringify(entry.source)} wird immer ${JSON.stringify(entry.target)}`
	);
	return `Namensliste (feste Übersetzungen, genau so verwenden):\n${lines.join('\n')}`;
}

function fill(template: string, values: Record<string, string>): string {
	return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name] ?? '');
}

export function buildPrompts(
	prompts: PromptSet,
	context: PromptContext
): { system: string; user: string } {
	const values: Record<string, string> = {
		targetLang: languageName(context.targetLang),
		sourceLang: context.sourceLang
			? `Der Text im Bild ist in der Sprache ${languageName(context.sourceLang)}.`
			: '',
		glossary: glossaryText(context.glossary),
		pointX: context.point ? context.point.x.toFixed(2) : '0.50',
		pointY: context.point ? context.point.y.toFixed(2) : '0.50'
	};
	const clean = (text: string): string => text.replace(/\n{3,}/g, '\n\n').trim();
	return {
		system: clean(fill(prompts.system, values)),
		user: clean(fill(prompts.modes[context.mode], values))
	};
}
