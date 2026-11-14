import * as v from 'valibot';
import { describe, expect, it } from 'vitest';
import { PageRequestSchema, parseModelOutput } from '../src/schema.ts';

const base = { chapterId: 1, page: 0, targetLang: 'de', mode: 'page' };
const goodBlock = {
	bbox: { x: 0.1, y: 0.1, w: 0.2, h: 0.1 },
	kind: 'speech',
	original: 'Hi',
	translated: 'Hallo'
};

describe('Anfrage', () => {
	it('füllt Standardwerte', () => {
		const parsed = v.parse(PageRequestSchema, base);
		expect(parsed.glossary).toEqual([]);
		expect(parsed.force).toBe(false);
		expect(parsed.extractPdf).toBe(false);
	});

	it('akzeptiert point, region und Namensliste', () => {
		expect(
			v.safeParse(PageRequestSchema, {
				...base,
				mode: 'point',
				point: { x: 0.5, y: 0.5 },
				glossary: [{ source: 'Taro', target: 'Taro' }],
				sourceLang: 'ja'
			}).success
		).toBe(true);
		expect(
			v.safeParse(PageRequestSchema, {
				...base,
				mode: 'region',
				region: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }
			}).success
		).toBe(true);
	});

	it.each([
		['Modus unbekannt', { mode: 'x' }],
		['point ohne Punkt', { mode: 'point' }],
		['region ohne Bereich', { mode: 'region' }],
		['Punkt außerhalb', { mode: 'point', point: { x: -0.1, y: 0.5 } }],
		['Bereich ohne Fläche', { mode: 'region', region: { x: 0, y: 0, w: 0, h: 0.1 } }],
		['Kapitel nicht ganzzahlig', { chapterId: 1.5 }],
		['Seite negativ', { page: -1 }],
		['Sprache ungültig', { targetLang: 'deutsch!' }],
		['Namensliste: leerer Eintrag', { glossary: [{ source: ' ', target: 'x' }] }],
		['Namensliste: Eintrag zu lang', { glossary: [{ source: 'x'.repeat(81), target: 'y' }] }]
	])('lehnt ab: %s', (_name, change) => {
		expect(v.safeParse(PageRequestSchema, { ...base, ...change }).success).toBe(false);
	});
});

describe('Antwort des Modells', () => {
	it('akzeptiert gültige Blöcke, ergänzt kind und verwirft ungültige Konfidenz', () => {
		const outcome = parseModelOutput({
			blocks: [goodBlock, { ...goodBlock, kind: 'komisch', confidence: 7 }]
		});
		expect(outcome.ok).toBe(true);
		if (!outcome.ok) return;
		expect(outcome.blocks).toHaveLength(2);
		expect(outcome.blocks[1]?.kind).toBe('other');
		expect(outcome.blocks[1]?.confidence).toBeUndefined();
	});

	it('leere Liste ist gültig', () => {
		expect(parseModelOutput({ blocks: [] })).toEqual({ ok: true, blocks: [], dropped: 0 });
	});

	it('verwirft einzelne ungültige Blöcke und zählt sie', () => {
		const outcome = parseModelOutput({ blocks: [goodBlock, { original: 'ohne bbox' }, 5] });
		expect(outcome).toMatchObject({ ok: true, dropped: 2 });
	});

	it('ungültig, wenn Blöcke geliefert wurden und keiner brauchbar ist', () => {
		expect(parseModelOutput({ blocks: [{ original: 'x' }] }).ok).toBe(false);
	});

	it.each([[null], [undefined], ['text'], [[]], [{ blocks: 'nein' }], [{ andere: [] }]])(
		'ungültig: %j',
		(raw) => {
			expect(parseModelOutput(raw).ok).toBe(false);
		}
	);

	it('verlangt Originaltext', () => {
		expect(parseModelOutput({ blocks: [{ ...goodBlock, original: '  ' }] }).ok).toBe(false);
	});
});
