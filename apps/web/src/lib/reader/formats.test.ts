import { describe, expect, it, vi } from 'vitest';
import type { ReadableUnit } from '#lib/sources/types.ts';
import {
	PDF_DEFAULT_PREFS,
	describeForReader,
	formatDefaultPrefs,
	isPagedImageFormat,
	isPdfFormat,
	pdfOptionsFor
} from './formats.ts';

const unit = (format: ReadableUnit['format'], pages = 12): ReadableUnit => ({
	key: 'kavita:301',
	seriesKey: 'kavita:3',
	volumeKey: 'kavita:13',
	libraryKey: 'kavita:2',
	format,
	pages,
	title: 'Testdokument'
});

describe('Formaterkennung', () => {
	it('Bild und PDF laufen im Bild-Reader, EPUB nicht', () => {
		expect(isPagedImageFormat('image')).toBe(true);
		expect(isPagedImageFormat('pdf')).toBe(true);
		expect(isPagedImageFormat('epub')).toBe(false);
		expect(isPagedImageFormat(undefined)).toBe(false);
	});

	it('erkennt PDFs', () => {
		expect(isPdfFormat('pdf')).toBe(true);
		expect(isPdfFormat('image')).toBe(false);
		expect(isPdfFormat(undefined)).toBe(false);
	});

	it('verlangt extractPdf nur für PDFs', () => {
		expect(pdfOptionsFor('pdf')).toEqual({ extractPdf: true });
		expect(pdfOptionsFor('image')).toEqual({});
		expect(pdfOptionsFor(undefined)).toEqual({});
	});
});

describe('Voreinstellungen je Format (FR-402)', () => {
	it('PDF: Einpassen in die Breite und Einzelseite', () => {
		expect(PDF_DEFAULT_PREFS).toEqual({ fit: 'width', layout: 'single' });
		expect(formatDefaultPrefs('pdf')).toEqual({ fit: 'width', layout: 'single' });
	});

	it('Bilder und EPUB haben keine Format-Voreinstellung', () => {
		expect(formatDefaultPrefs('image')).toEqual({});
		expect(formatDefaultPrefs('epub')).toEqual({});
		expect(formatDefaultPrefs(undefined)).toEqual({});
	});

	it('liefert eine Kopie, die niemand versehentlich ändert', () => {
		const copy = formatDefaultPrefs('pdf');
		copy.fit = 'height';
		expect(PDF_DEFAULT_PREFS.fit).toBe('width');
	});
});

describe('describeForReader', () => {
	it('fragt ein Bild-Kapitel einmal ohne extractPdf', async () => {
		const describeUnit = vi.fn(async () => unit('image'));
		const result = await describeForReader({ describeUnit }, 'kavita:101', {
			includeDimensions: true
		});
		expect(result.format).toBe('image');
		expect(describeUnit).toHaveBeenCalledTimes(1);
		expect(describeUnit).toHaveBeenCalledWith('kavita:101', { includeDimensions: true });
	});

	it('übergibt extractPdf gleich, wenn das Format als PDF bekannt ist', async () => {
		const describeUnit = vi.fn(async () => unit('pdf'));
		const onPdf = vi.fn();
		const signal = new AbortController().signal;
		await describeForReader({ describeUnit }, 'kavita:301', {
			signal,
			includeDimensions: true,
			knownFormat: 'pdf',
			onPdf
		});
		expect(describeUnit).toHaveBeenCalledTimes(1);
		expect(describeUnit).toHaveBeenCalledWith('kavita:301', {
			signal,
			includeDimensions: true,
			extractPdf: true
		});
		expect(onPdf).toHaveBeenCalledTimes(1);
	});

	it('holt die Beschreibung mit extractPdf nach, wenn erst die Antwort ein PDF verrät', async () => {
		const describeUnit = vi.fn(async (_key: string, o?: { extractPdf?: boolean }) =>
			unit('pdf', o?.extractPdf ? 12 : 1)
		);
		const onPdf = vi.fn();
		const result = await describeForReader({ describeUnit }, 'kavita:301', {
			includeDimensions: true,
			onPdf
		});
		expect(describeUnit).toHaveBeenCalledTimes(2);
		expect(describeUnit.mock.calls[0]?.[1]).toEqual({ includeDimensions: true });
		expect(describeUnit.mock.calls[1]?.[1]).toEqual({ includeDimensions: true, extractPdf: true });
		expect(result.pages).toBe(12);
		expect(onPdf).toHaveBeenCalledTimes(1);
	});

	it('reicht Fehler der Quelle weiter', async () => {
		const describeUnit = vi.fn(async () => {
			throw new Error('kaputt');
		});
		await expect(describeForReader({ describeUnit }, 'kavita:1')).rejects.toThrow('kaputt');
	});
});
