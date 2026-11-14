import { describe, expect, it } from 'vitest';
import { cssUrls, scrubCssUrls, unescapeCss } from './css.ts';
import { decodeEntities, transformHtml } from './html-scan.ts';
import {
	classifyResourceUrl,
	collectLocalRefs,
	createBlobUrlScope,
	fileOfLocalRef,
	guessMime,
	isAllowedResourceTarget,
	localRef,
	localizeBookHtml,
	replaceLocalRefs,
	resourceHash,
	scrubCss
} from './resources.ts';
import {
	BOOK_PAGE_FILES,
	BOOK_PAGE_HTML,
	CHAPTER,
	EMBEDDED_KEY,
	HOST,
	resourceUrl
} from './test-fixtures.ts';

describe('lokale Verweise', () => {
	it('kodieren Namen verlustfrei und ohne Sonderzeichen für HTML und CSS', () => {
		const file = "OEBPS/Bilder/a (1) 'x'*!.png";
		const ref = localRef(file);
		expect(ref).toMatch(/^epub-res:[A-Za-z0-9%._~-]+$/);
		expect(fileOfLocalRef(ref)).toBe(file);
	});

	it('lehnen fremde Schemas und leere Namen ab', () => {
		expect(fileOfLocalRef('https://x.test/a.png')).toBeNull();
		expect(fileOfLocalRef('epub-res:')).toBeNull();
		expect(fileOfLocalRef('epub-res:%E0%A4%A')).toBeNull();
	});

	it('werden in Text gefunden und ersetzt; Unbekanntes wird about:blank', () => {
		const text = `<img src="${localRef('a b.png')}"><style>x{background:url("${localRef('c.png')}")}</style>`;
		expect(collectLocalRefs(text)).toEqual(['a b.png', 'c.png']);
		const out = replaceLocalRefs(text, (f) => (f === 'a b.png' ? 'blob:1' : null));
		expect(out).toContain('src="blob:1"');
		expect(out).toContain('url("about:blank")');
	});
});

describe('classifyResourceUrl', () => {
	it('erkennt die Kavita-Form (protokollrelativ, kleiner Pfad, Schlüssel im Query)', () => {
		expect(classifyResourceUrl(resourceUrl('Images/a b.png'), CHAPTER)).toEqual({
			kind: 'resource',
			file: 'Images/a b.png'
		});
	});

	it('akzeptiert http(s), relative Adressen und beliebige Schreibweise des Pfads', () => {
		for (const raw of [
			`https://${HOST}/api/book/401/book-resources?file=x.png`,
			`/API/Book/401/Book-Resources?file=x.png`,
			`//other.example/api/book/401/book-resources?apikey=k&file=x.png`
		]) {
			expect(classifyResourceUrl(raw, CHAPTER), raw).toEqual({ kind: 'resource', file: 'x.png' });
		}
	});

	it('verwirft fremde Kapitel und Adressen mit Schlüssel, die keine Ressource sind', () => {
		expect(classifyResourceUrl(resourceUrl('x.png', { chapter: '999' }), CHAPTER).kind).toBe(
			'foreign-key'
		);
		expect(classifyResourceUrl(`//${HOST}/api/image/1?apiKey=${EMBEDDED_KEY}`, CHAPTER).kind).toBe(
			'foreign-key'
		);
		expect(
			classifyResourceUrl(`//${HOST}/api/book/401/book-resources?apiKey=k`, CHAPTER).kind
		).toBe('foreign-key');
	});

	it('lässt andere Adressen in Ruhe', () => {
		for (const raw of [
			'https://evil.example/x.png',
			'#kap-1',
			'kapitel2.xhtml',
			'',
			'epub-res:a'
		]) {
			expect(classifyResourceUrl(raw, CHAPTER).kind, raw).toBe('other');
		}
	});
});

describe('localizeBookHtml (T-501-Beispiel: HTML rein, Ressourcenliste raus)', () => {
	const result = localizeBookHtml(BOOK_PAGE_HTML, CHAPTER);

	it('liefert alle Ressourcen aus src, style-Attribut und @font-face, ohne Doppelte', () => {
		expect(result.files).toEqual(BOOK_PAGE_FILES);
	});

	it('entfernt Host und eingebetteten Schlüssel vollständig, auch in CSS', () => {
		expect(result.html).not.toContain(HOST);
		expect(result.html).not.toContain(EMBEDDED_KEY);
		expect(result.html.toLowerCase()).not.toContain('apikey');
		expect(result.html).not.toContain('book-resources');
	});

	it('schreibt src, @font-face und style-Attribut auf lokale Verweise um', () => {
		expect(result.html).toContain(`src="${localRef('Images/cover.svg')}"`);
		expect(result.html).toContain(`src: url(${localRef('fonts/buch.woff2')}) format("woff2")`);
		expect(result.html).toContain(`url(${localRef('Images/muster.png')})`);
	});

	it('lässt den übrigen Inhalt unverändert (ids, Text, Kavita-Attribute)', () => {
		expect(result.html).toContain('<h2 id="kap-0">Abschnitt 1</h2>');
		expect(result.html).toContain('kavita-page="2" kavita-part="kap-2"');
		expect(result.html).toContain('.book-content .calibre { margin: 0; font-family: "Buch"; }');
	});

	it('ist idempotent', () => {
		const again = localizeBookHtml(result.html, CHAPTER);
		expect(again.html).toBe(result.html);
		expect(again.files).toEqual(BOOK_PAGE_FILES);
	});

	it('wirft Adressen mit Schlüssel aus fremden Quellen weg, statt sie zu speichern', () => {
		const html = `<img src="//${HOST}/api/book/777/book-resources?apiKey=${EMBEDDED_KEY}&file=x.png"><img src="https://evil.example/t.png">`;
		const out = localizeBookHtml(html, CHAPTER);
		expect(out.files).toEqual([]);
		expect(out.html).not.toContain(EMBEDDED_KEY);
		// Nicht erkannte, schlüssellose Adressen bleiben; die Bereinigung entfernt sie bei der Anzeige.
		expect(out.html).toContain('https://evil.example/t.png');
	});

	it('versteht &amp; zwischen den Parametern und HTML-Entities im Namen', () => {
		const html = `<img src="//${HOST}/api/book/401/book-resources?apiKey=${EMBEDDED_KEY}&amp;file=a%26b.png">`;
		expect(localizeBookHtml(html, CHAPTER).files).toEqual(['a&b.png']);
	});

	it('findet url(...) in Anführungszeichen, ohne und mit Mehrfachwerten', () => {
		const css = `<style>a{background:url("${resourceUrl('1.png')}")}b{background:url('${resourceUrl('2.png')}'),url(${resourceUrl('3.png')})}</style>`;
		expect(localizeBookHtml(css, CHAPTER).files).toEqual(['1.png', '2.png', '3.png']);
	});

	it('speichert den Schlüssel auch dann nicht, wenn url(...) per CSS-Escape verschleiert ist', () => {
		const html = `<style>c{background:u\\72l(${resourceUrl('4.png')})}d{color:red}</style><p style="background:\\75rl(${resourceUrl('5.png')})">x</p>`;
		const out = localizeBookHtml(html, CHAPTER);
		expect(out.html).not.toContain(EMBEDDED_KEY);
		expect(out.html).not.toContain(HOST);
		expect(out.files).toEqual([]);
	});

	it('übergeht Kommentare und Rohtext (dort steht kein Tag) und liest Attributwerte mit "<"', () => {
		const html = `<!-- <img src="${resourceUrl('x.png')}"> --><textarea><img src="${resourceUrl('y.png')}"></textarea><p title="a<b">t</p><img src="${resourceUrl('z.png')}">`;
		const out = localizeBookHtml(html, CHAPTER);
		expect(out.files).toEqual(['z.png']);
		expect(out.html).toContain('<p title="a<b">t</p>');
		// Kommentare werden nicht mitgespeichert.
		expect(out.html).not.toContain('<!--');
	});
});

describe('transformHtml', () => {
	it('lässt unveränderte Tags Zeichen für Zeichen stehen', () => {
		const html = `<P CLASS=x data-a = 'b' hidden>Text &amp; mehr</P><br/><img src=a.png alt="">`;
		expect(transformHtml(html, {})).toBe(html);
	});

	it('verwirft ein unvollständiges Tag am Ende', () => {
		expect(transformHtml('<p>ok</p><img src="a.png', {})).toBe('<p>ok</p>');
	});

	it('dekodiert numerische und verschleiernde benannte Entities', () => {
		expect(decodeEntities('java&Tab;script&colon;&#x61;&#98;')).toBe('java\tscript:ab');
		expect(decodeEntities('&unbekannt;')).toBe('&unbekannt;');
		expect(decodeEntities('&#0;&#x110000;')).toBe('\u{FFFD}\u{FFFD}');
	});
});

describe('CSS-Helfer', () => {
	it('löst Escapes auf', () => {
		expect(unescapeCss('\\75rl(\\28 x\\29)')).toBe('url((x))');
		expect(unescapeCss('a\\:b')).toBe('a:b');
	});

	it('findet Adressen in allen Schreibweisen', () => {
		expect(cssUrls(`a{b:url( "x.png" )} c{d:url('y.png')} e{f:url(z.png)}`)).toEqual([
			'x.png',
			'y.png',
			'z.png'
		]);
	});

	it('sperrt externe Adressen, @import und Ladefunktionen', () => {
		const css = [
			'@import url("https://evil.example/a.css");',
			'@import "b.css";',
			'a { background: url(https://evil.example/x.png); }',
			'b { background: image-set("c.png" 1x); }',
			'c { background: -webkit-image-set(url(d.png) 1x); }',
			`d { background: url("${localRef('ok.png')}"); }`
		].join('\n');
		const out = scrubCss(css);
		expect(out).not.toContain('evil.example');
		expect(out).not.toContain('@import');
		// Ladefunktionen verschwinden samt Inhalt (der Browser verwirft die Deklaration "background: none").
		expect(out).not.toMatch(/image-set/);
		expect(out).not.toContain('c.png');
		expect(out).not.toContain('d.png');
		expect(out).toContain('b { background: none; }');
		expect(out).toContain('c { background: none; }');
		expect(out).toContain(`url("${localRef('ok.png')}")`);
	});

	it('verwirft verschleierte Ladefunktionen vollständig (fail closed)', () => {
		expect(scrubCssUrls('a{background:\\69mage-set("x.png" 1x)}', () => false)).toBe('');
		expect(scrubCssUrls('a{background:u\\72l(//evil.example/x.png)}', () => false)).toBe('');
		expect(scrubCssUrls('a{width:expression(alert(1))}', () => true)).toBe('');
	});

	it('entfernt Kommentare, die Adressen verstecken könnten', () => {
		expect(scrubCss('a{background:url(/* x */https://evil.example/a.png)}')).not.toContain('evil');
	});

	it('erlaubt nur lokale Verweise, Fragmente und data:-Bilder und -Schriften', () => {
		expect(isAllowedResourceTarget(localRef('a.png'))).toBe(true);
		expect(isAllowedResourceTarget('#filter')).toBe(true);
		expect(isAllowedResourceTarget('data:image/png;base64,AAAA')).toBe(true);
		expect(isAllowedResourceTarget('data:font/woff2;base64,AAAA')).toBe(true);
		for (const bad of [
			'https://x.test/a.png',
			'//x.test/a.png',
			'data:image/svg+xml;base64,AAAA',
			'data:text/html;base64,AAAA',
			'javascript:alert(1)',
			'jav\tascript:alert(1)',
			'blob:https://x.test/1',
			'kapitel.xhtml',
			''
		]) {
			expect(isAllowedResourceTarget(bad), bad).toBe(false);
		}
	});
});

describe('Hash und Typ', () => {
	it('hashen den Ressourcennamen mit SHA-1 (Hex, 40 Zeichen)', async () => {
		expect(await resourceHash('abc')).toBe('a9993e364706816aba3e25717850c26c9cd0d89d');
		expect(await resourceHash('Images/cover.svg')).toMatch(/^[0-9a-f]{40}$/);
	});

	it('raten den Typ nach der Endung', () => {
		expect(guessMime('a/B.PNG')).toBe('image/png');
		expect(guessMime('f.woff2')).toBe('font/woff2');
		expect(guessMime('x')).toBe('application/octet-stream');
	});
});

describe('Blob-URL-Bereich (D-10)', () => {
	function api() {
		const live = new Set<string>();
		let n = 0;
		return {
			live,
			createObjectURL: () => {
				const url = `blob:test/${n++}`;
				live.add(url);
				return url;
			},
			revokeObjectURL: (url: string) => void live.delete(url)
		};
	}

	it('widerruft alle URLs gesammelt und erzeugt danach nichts mehr', () => {
		const urls = api();
		const scope = createBlobUrlScope(urls);
		expect(scope.add(new Blob(['a']))).toBe('blob:test/0');
		expect(scope.add(new Blob(['b']))).toBe('blob:test/1');
		expect(scope.size).toBe(2);
		scope.revokeAll();
		expect(urls.live.size).toBe(0);
		expect(scope.released).toBe(true);
		expect(scope.add(new Blob(['c']))).toBeNull();
		expect(urls.live.size).toBe(0);
		scope.revokeAll(); // harmlos
	});
});
