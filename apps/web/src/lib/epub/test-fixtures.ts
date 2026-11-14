// Gemeinsame Testdaten für die EPUB-Tests. Alles frei erfunden; Host und Schlüssel sind Platzhalter
// ohne Bezug zu echten Servern (AGENTS.md: keine echten Daten in Fixtures).

export const HOST = 'reader.example.test';
/** Platzhalter für den in Kavitas HTML eingebetteten Image-only-Schlüssel. */
export const EMBEDDED_KEY = 'TEST-IMAGE-ONLY-KEY';
export const CHAPTER = '401';

/** Ressourcen-URL in der Form, die Kavita 0.9.1.4 liefert (T-008): protokollrelativ, Pfad klein. */
export function resourceUrl(
	file: string,
	options: { chapter?: string; amp?: string } = {}
): string {
	const chapter = options.chapter ?? CHAPTER;
	const amp = options.amp ?? '&';
	return `//${HOST}/api/book/${chapter}/book-resources?apiKey=${EMBEDDED_KEY}${amp}file=${encodeURIComponent(file)}`;
}

/** Eine Buchseite wie von book-page geliefert: Schrift in <style>, Bild in src, Bild in style-Attribut. */
export const BOOK_PAGE_HTML = [
	'<div class="book-content"><div class="reading-section">',
	'<style>',
	`@font-face { font-family: "Buch"; src: url(${resourceUrl('fonts/buch.woff2')}) format("woff2"); }`,
	'.book-content .calibre { margin: 0; font-family: "Buch"; }',
	'</style>',
	'<h2 id="kap-0">Abschnitt 1</h2>',
	'<p id="p-0-1">Dies ist ein erfundener Absatz.</p>',
	`<p style="background-image: url('${resourceUrl('Images/muster.png')}')">Zweiter Absatz mit <a href="javascript:void(0)" kavita-page="2" kavita-part="kap-2">Verweis</a>.</p>`,
	`<img src="${resourceUrl('Images/cover.svg', { amp: '&amp;' })}" alt="Platzhalterbild" />`,
	`<img src="${resourceUrl('Images/cover.svg')}" alt="Dasselbe Bild nochmal" />`,
	'</div></div>'
].join('\n');

/** Dateinamen aus BOOK_PAGE_HTML in Reihenfolge des Auftretens, ohne Doppelte. */
export const BOOK_PAGE_FILES = ['fonts/buch.woff2', 'Images/muster.png', 'Images/cover.svg'];
