// Fake-Anbieter für Tests und E2E-Läufe (T-703, T-707): deterministisch, ohne Netz, ohne Modell.
//
// Standardantwort je Betriebsart (Koordinaten im Bild, das der Dienst übergibt):
//  - point:  ein Block in der Bildmitte (dort liegt der Tippunkt, wenn er nicht am Seitenrand ist)
//  - region: zwei Blöcke, links oben und rechts unten im Ausschnitt
//  - page:   drei Blöcke: Sprechblase oben links, Erzählkasten unten, Lautmalerei rechts
// Die Texte sind erfunden. `respond` ersetzt die Antwort, etwa um ungültiges JSON zu liefern.

import type { TranslateOptions, TranslationProvider, ProviderImage } from './types.ts';

export interface FakeCall {
	image: ProviderImage;
	options: TranslateOptions;
}

export interface FakeProviderOptions {
	respond?: (call: FakeCall, index: number) => unknown | Promise<unknown>;
	/** Verzögerung je Aufruf in Millisekunden (E2E: sichtbarer Ladezustand). */
	delayMs?: number;
}

export interface FakeProvider extends TranslationProvider {
	readonly calls: FakeCall[];
}

function translated(text: string, options: TranslateOptions): string {
	let result = `[${options.targetLang}] ${text}`;
	for (const entry of options.glossary) result = result.split(entry.source).join(entry.target);
	return result;
}

export function defaultFakeResponse(call: FakeCall): unknown {
	const { options } = call;
	const block = (
		bbox: { x: number; y: number; w: number; h: number },
		kind: string,
		original: string
	) => ({ bbox, kind, original, translated: translated(original, options), confidence: 0.9 });
	if (options.mode === 'point') {
		return { blocks: [block({ x: 0.3, y: 0.35, w: 0.4, h: 0.3 }, 'speech', 'Fake Blase')] };
	}
	if (options.mode === 'region') {
		return {
			blocks: [
				block({ x: 0.05, y: 0.05, w: 0.4, h: 0.25 }, 'speech', 'Fake Bereich Eins'),
				block({ x: 0.55, y: 0.65, w: 0.4, h: 0.25 }, 'caption', 'Fake Bereich Zwei')
			]
		};
	}
	return {
		blocks: [
			block({ x: 0.1, y: 0.08, w: 0.3, h: 0.12 }, 'speech', 'Fake Seite Eins'),
			block({ x: 0.1, y: 0.8, w: 0.8, h: 0.1 }, 'caption', 'Fake Seite Zwei'),
			block({ x: 0.65, y: 0.4, w: 0.25, h: 0.15 }, 'sfx', 'Fake Seite Drei')
		]
	};
}

export function createFakeProvider(options: FakeProviderOptions = {}): FakeProvider {
	const calls: FakeCall[] = [];
	return {
		id: 'fake',
		model: 'fake-model',
		calls,
		async translatePage(image, translate) {
			const call = { image, options: translate };
			const index = calls.push(call) - 1;
			if (options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs));
			return options.respond ? options.respond(call, index) : defaultFakeResponse(call);
		}
	};
}
