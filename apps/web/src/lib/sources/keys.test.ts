import { describe, expect, it } from 'vitest';
import {
	isContentKey,
	isValidSourceId,
	keyFromOpfsSegment,
	localIdOf,
	makeKey,
	numericLocalId,
	opfsSegment,
	parseKey,
	sourceOf
} from './keys.ts';

describe('Schlüsselkonvention <Quelle>:<Kennung>', () => {
	it('baut und zerlegt Schlüssel', () => {
		expect(makeKey('kavita', 1234)).toBe('kavita:1234');
		expect(makeKey('komga', '0A1B2C')).toBe('komga:0A1B2C');
		expect(parseKey('kavita:1234')).toEqual({ sourceId: 'kavita', localId: '1234' });
		expect(sourceOf('komga:0A1B2C')).toBe('komga');
		expect(localIdOf('komga:0A1B2C')).toBe('0A1B2C');
	});

	it('lässt Doppelpunkte in der Kennung der Quelle zu', () => {
		const key = makeKey('opds', 'urn:uuid:42');
		expect(parseKey(key)).toEqual({ sourceId: 'opds', localId: 'urn:uuid:42' });
	});

	it('weist ungültige Quellenkennungen und leere Kennungen ab', () => {
		expect(() => makeKey('Kavita', 1)).toThrow();
		expect(() => makeKey('ka_vita', 1)).toThrow();
		expect(() => makeKey('1kavita', 1)).toThrow();
		expect(() => makeKey('kavita', '')).toThrow();
		expect(isValidSourceId('my-source2')).toBe(true);
	});

	it('erkennt Zeichenketten, die keine Schlüssel sind', () => {
		for (const bad of ['1234', ':1234', 'kavita:', 'Kavita:1', 'ka vita:1', '']) {
			expect(isContentKey(bad), bad).toBe(false);
			expect(() => parseKey(bad), bad).toThrow();
		}
		expect(isContentKey(1234)).toBe(false);
		expect(isContentKey('kavita:1')).toBe(true);
	});

	it('liefert numerische Kennungen nur, wenn sie numerisch sind', () => {
		expect(numericLocalId('kavita:42')).toBe(42);
		expect(numericLocalId('komga:0A1B2C')).toBeNaN();
	});
});

describe('OPFS-Pfadsegment', () => {
	it('ersetzt den Doppelpunkt durch einen Unterstrich', () => {
		expect(opfsSegment('kavita:1234')).toBe('kavita_1234');
	});

	it('hat nie einen Pfadtrenner und lässt sich umkehren', () => {
		for (const key of [
			'kavita:1',
			'opds:urn:uuid:42',
			'opds:a/b/../c',
			'opds:ü ß',
			'opds:..',
			'opds:.'
		]) {
			const segment = opfsSegment(key);
			expect(segment, key).not.toMatch(/[/\\:]/);
			expect(segment, key).not.toMatch(/^\.+$/);
			expect(keyFromOpfsSegment(segment), key).toBe(key);
		}
	});

	it('weist ein Segment ohne Quelle ab', () => {
		expect(() => keyFromOpfsSegment('1234')).toThrow();
	});
});
