import { describe, expect, it } from 'vitest';
import { classifyEpubLink } from './links.ts';

describe('EPUB-Links (T-505)', () => {
	it('erkennt interne Seitenanker', () => {
		expect(classifyEpubLink({ href: '#kap-2' })).toEqual({ kind: 'anchor', fragment: 'kap-2' });
	});

	it('erkennt Kavita-Seitenlinks mit und ohne Teil-Anker', () => {
		expect(classifyEpubLink({ href: '#', kavitaPage: '3', kavitaPart: '#sec-1' })).toEqual({
			kind: 'book-page',
			page: 3,
			fragment: 'sec-1'
		});
		expect(classifyEpubLink({ kavitaPage: '0' })).toEqual({
			kind: 'book-page',
			page: 0,
			fragment: null
		});
	});

	it('erkennt externe Links für Rückfrage und blockiert gefährliche Schemata', () => {
		expect(classifyEpubLink({ href: 'https://example.com/info' })).toEqual({
			kind: 'external',
			url: 'https://example.com/info'
		});
		expect(classifyEpubLink({ href: 'javascript:alert(1)' })).toEqual({ kind: 'ignore' });
	});
});
