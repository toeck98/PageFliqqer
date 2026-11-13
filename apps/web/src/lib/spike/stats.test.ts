import { describe, expect, it } from 'vitest';
import { fillPattern, fnv1a, formatBytes, mbPerSecond, stalls, summarize } from './stats.ts';

describe('summarize', () => {
	it('liefert Nullen für eine leere Reihe', () => {
		expect(summarize([])).toEqual({ count: 0, min: 0, median: 0, p95: 0, max: 0, mean: 0 });
	});

	it('berechnet Kennzahlen unabhängig von der Eingabereihenfolge', () => {
		const s = summarize([5, 1, 3, 2, 4]);
		expect(s).toMatchObject({ count: 5, min: 1, median: 3, max: 5, mean: 3 });
		expect(s.p95).toBe(5);
	});
});

describe('mbPerSecond', () => {
	it('rechnet Byte und Millisekunden um', () => {
		expect(mbPerSecond(50_000_000, 1000)).toBe(50);
		expect(mbPerSecond(1, 0)).toBe(0);
	});
});

describe('formatBytes', () => {
	it('wählt die Einheit im Dezimalsystem', () => {
		expect(formatBytes(0)).toBe('0 B');
		expect(formatBytes(1_500_000)).toBe('1.5 MB');
		expect(formatBytes(2_000_000_000)).toBe('2.0 GB');
	});
});

describe('stalls', () => {
	it('findet die größte Lücke und zählt Überschreitungen', () => {
		expect(stalls([0, 16, 32, 232, 248], 100)).toEqual({ maxGapMs: 200, over: 1 });
		expect(stalls([], 100)).toEqual({ maxGapMs: 0, over: 0 });
	});
});

describe('fillPattern / fnv1a', () => {
	it('erzeugt je Startwert reproduzierbare, verschiedene Inhalte', () => {
		const a = new Uint8Array(4096);
		const b = new Uint8Array(4096);
		const c = new Uint8Array(4096);
		fillPattern(a, 1);
		fillPattern(b, 1);
		fillPattern(c, 2);
		expect(fnv1a(a)).toBe(fnv1a(b));
		expect(fnv1a(a)).not.toBe(fnv1a(c));
	});

	it('entspricht dem bekannten FNV-1a-Wert für "a"', () => {
		expect(fnv1a(new Uint8Array([0x61]))).toBe(0xe40c292c);
	});
});
