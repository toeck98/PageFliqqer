import { describe, expect, it } from 'vitest';
import { endSwipe, endView } from './chapter-end.ts';

describe('Zwischenseite am Kapitelende (FR-608)', () => {
	describe('endView', () => {
		it('online: nächstes Kapitel verfügbar, Download möglich', () => {
			expect(endView({ status: 'found', chapterKey: 'kavita:2' }, false, true)).toEqual({
				availability: 'available',
				canDownload: true,
				canOpen: true
			});
		});

		it('heruntergeladen: verfügbar, kein Download-Knopf, auch offline', () => {
			expect(endView({ status: 'found', chapterKey: 'kavita:2' }, true, false)).toEqual({
				availability: 'available',
				canDownload: false,
				canOpen: true
			});
		});

		it('offline und nicht heruntergeladen: nicht verfügbar, weder öffnen noch laden', () => {
			expect(endView({ status: 'unavailable', chapterKey: 'kavita:2' }, false, false)).toEqual({
				availability: 'offline-missing',
				canDownload: false,
				canOpen: false
			});
		});

		it('offline mit lokal geordnetem Nachbarn ohne Download bleibt gesperrt', () => {
			expect(endView({ status: 'found', chapterKey: 'kavita:2' }, false, false).canOpen).toBe(
				false
			);
		});

		it('am Ende der Serie oder Liste gibt es nichts zu öffnen', () => {
			expect(endView({ status: 'none' }, false, true)).toEqual({
				availability: 'none',
				canDownload: false,
				canOpen: false
			});
		});

		it('ohne Angaben ist der Nachbar unbekannt', () => {
			expect(endView(undefined, false, true).availability).toBe('unknown');
			expect(endView({ status: 'unknown' }, false, false).canOpen).toBe(false);
		});
	});

	describe('endSwipe: Weiterwischen öffnet das nächste Kapitel', () => {
		it('links nach rechts: nach links wischen = weiter', () => {
			expect(endSwipe(-120, 5, 'ltr')).toBe('next');
			expect(endSwipe(120, 5, 'ltr')).toBe('prev');
		});

		it('rechts nach links: nach rechts wischen = weiter', () => {
			expect(endSwipe(120, 0, 'rtl')).toBe('next');
			expect(endSwipe(-120, 0, 'rtl')).toBe('prev');
		});

		it('vertikal und Webtoon: nach oben wischen = weiter', () => {
			expect(endSwipe(3, -150, 'vertical')).toBe('next');
			expect(endSwipe(3, -150, 'webtoon')).toBe('next');
			expect(endSwipe(3, 150, 'vertical')).toBe('prev');
		});

		it('ignoriert kurze und überwiegend quer verlaufende Bewegungen', () => {
			expect(endSwipe(-20, 0, 'ltr')).toBeNull();
			expect(endSwipe(-60, 200, 'ltr')).toBeNull();
			expect(endSwipe(200, -60, 'vertical')).toBeNull();
		});
	});
});
