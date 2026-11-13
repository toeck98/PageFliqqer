#!/usr/bin/env node
// Spike T-008: prüft die offenen Punkte aus plan.yaml (architecture.api_contract.to_confirm_in_spike)
// gegen einen echten Kavita-Server und schreibt einen Bericht ohne persönliche Daten.
//
//   KAVITA_URL=https://kavita.example KAVITA_API_KEY=... node probe.mjs [Optionen]
//
// Optionen
//   --out <Datei>            Bericht als JSON schreiben (sonst nur Ausgabe)
//   --image-chapter <id>     Kapitel für die Bildprüfung (sonst automatisch das erste Bild-/Archiv-Kapitel)
//   --pdf-chapter <id>       Kapitel eines PDFs
//   --epub-chapter <id>      Kapitel eines EPUBs
//   --write-progress <id>    ÄNDERT den Lesestand dieses Kapitels (Testkapitel wählen!), prüft pageNum- und
//                            lastModifiedUtc-Semantik. Ohne diese Option wird nichts geschrieben.
//
// Der Schlüssel kommt nur aus der Umgebungsvariable, wird nie ausgegeben und im Bericht geschwärzt.
// Titel, Pfade und Namen werden nicht in den Bericht übernommen, nur Struktur, Zahlen und Statuscodes.

import { writeFileSync } from 'node:fs';

const base = (process.env.KAVITA_URL ?? '').replace(/\/+$/, '');
const key = process.env.KAVITA_API_KEY ?? '';
if (!base || !key) {
	console.error('KAVITA_URL und KAVITA_API_KEY setzen.');
	process.exit(2);
}
const args = process.argv.slice(2);
const opt = (name) => {
	const i = args.indexOf(name);
	return i >= 0 ? args[i + 1] : undefined;
};

const report = { probedAt: new Date().toISOString(), checks: {} };

async function call(method, path, { query, body, withKey = true, raw = false } = {}) {
	const url = new URL(base + path);
	for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, String(v));
	const headers = withKey ? { 'x-api-key': key } : {};
	if (body !== undefined) headers['content-type'] = 'application/json';
	const res = await fetch(url, {
		method,
		headers,
		body: body === undefined ? undefined : JSON.stringify(body)
	});
	if (raw)
		return {
			status: res.status,
			contentType: res.headers.get('content-type'),
			bytes: new Uint8Array(await res.arrayBuffer())
		};
	const text = await res.text();
	let json;
	try {
		json = JSON.parse(text);
	} catch {
		/* kein JSON */
	}
	return { status: res.status, contentType: res.headers.get('content-type'), json, text };
}

// Kavita 0.9.1.4 verlangt für /api/Reader/image und /api/Reader/thumbnail den Parameter apiKey im Query
// (nur Header: 400). C-02 setzt das Kennzeichen; spätere Schritte (C-05, D-01) fügen den Parameter dann ein.
let imageNeedsQueryKey = false;
const imageQuery = (q) => (imageNeedsQueryKey ? { ...q, apiKey: key } : q);

/** Bildformat anhand der ersten Bytes. */
function sniff(b) {
	const at = (i, s) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
	if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
	if (b[0] === 0x89 && at(1, 'PNG')) return 'png';
	if (at(0, 'RIFF') && at(8, 'WEBP')) return 'webp';
	if (at(4, 'ftyp') && (at(8, 'avif') || at(8, 'avis'))) return 'avif';
	if (
		(b[0] === 0xff && b[1] === 0x0a) ||
		(b[0] === 0 && b[1] === 0 && b[2] === 0 && b[3] === 0x0c && at(4, 'JXL '))
	)
		return 'jxl';
	if (at(0, 'GIF8')) return 'gif';
	if (at(0, '%PDF')) return 'pdf';
	return 'unbekannt';
}

const shape = (v, depth = 0) => {
	if (Array.isArray(v)) return v.length ? [`${v.length}x`, shape(v[0], depth + 1)] : [];
	if (v && typeof v === 'object') {
		if (depth > 2) return '{…}';
		return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x, depth + 1)]));
	}
	return v === null ? 'null' : typeof v;
};

async function step(name, fn) {
	try {
		report.checks[name] = await fn();
	} catch (e) {
		report.checks[name] = { fehler: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
	}
	console.log(`✓ ${name}`);
}

// ---- A: Erreichbarkeit, Schlüssel, Version -------------------------------------------------
await step('A-01 Health', async () => ({
	status: (await call('GET', '/api/Health', { withKey: false })).status
}));
await step('A-02 authkey-expires', async () => {
	const r = await call('GET', '/api/Plugin/authkey-expires');
	return { status: r.status, shape: shape(r.json), hatAblaufdatum: Boolean(r.json?.expiresAt) };
});
await step('A-03 server-info-slim', async () => {
	const r = await call('GET', '/api/Server/server-info-slim');
	return { status: r.status, kavitaVersion: r.json?.kavitaVersion };
});

// ---- B: Beispielkapitel je Format finden ---------------------------------------------------
const FORMAT = { 0: 'Image', 1: 'Archive', 3: 'Epub', 4: 'Pdf' };
const found = {};
await step('B Serien und Formate', async () => {
	const out = {};
	for (let page = 1; page <= 5 && Object.keys(found).length < 4; page++) {
		const r = await call('POST', '/api/Series/v2', {
			query: { PageNumber: page, PageSize: 50 },
			body: { statements: [], combination: 1, limitTo: 0 }
		});
		if (!Array.isArray(r.json) || r.json.length === 0) break;
		for (const s of r.json) {
			const f = FORMAT[s.format];
			if (f && !found[f]) {
				const vols = await call('GET', '/api/Series/volumes', { query: { seriesId: s.id } });
				const ch = vols.json?.flatMap((v) => v.chapters ?? [])[0];
				if (ch) found[f] = { seriesId: s.id, chapterId: ch.id, pages: ch.pages };
			}
		}
	}
	for (const [f, v] of Object.entries(found)) out[f] = { pages: v.pages };
	return out;
});
const imageChapter =
	Number(opt('--image-chapter')) || found.Image?.chapterId || found.Archive?.chapterId;
const pdfChapter = Number(opt('--pdf-chapter')) || found.Pdf?.chapterId;
const epubChapter = Number(opt('--epub-chapter')) || found.Epub?.chapterId;

// ---- C: Bild-Kapitel -----------------------------------------------------------------------
if (imageChapter) {
	await step('C-01 chapter-info mit includeDimensions', async () => {
		const r = await call('GET', '/api/Reader/chapter-info', {
			query: { chapterId: imageChapter, includeDimensions: true }
		});
		const dims = r.json?.pageDimensions ?? [];
		return {
			status: r.status,
			shape: shape({
				...r.json,
				seriesName: '',
				chapterTitle: '',
				title: '',
				subtitle: '',
				fileName: ''
			}),
			seiten: r.json?.pages,
			anzahlMasse: dims.length,
			ersteMasse: dims[0]
				? {
						width: dims[0].width,
						height: dims[0].height,
						pageNumber: dims[0].pageNumber,
						isWide: dims[0].isWide
					}
				: null,
			breiteSeiten: dims.filter((d) => d.isWide).length,
			nullbasiert: dims[0]?.pageNumber === 0
		};
	});
	await step('C-02 Seitenbild nur mit Header x-api-key', async () => {
		const r = await call('GET', '/api/Reader/image', {
			query: { chapterId: imageChapter, page: 0 },
			raw: true
		});
		imageNeedsQueryKey = r.status === 400;
		return {
			status: r.status,
			contentType: r.contentType,
			format: sniff(r.bytes),
			bytes: r.bytes.length,
			brauchtApiKeyImQuery: imageNeedsQueryKey
		};
	});
	await step('C-03 Seitenbild mit leerem apiKey-Parameter (Kontrolle)', async () => {
		const r = await call('GET', '/api/Reader/image', {
			query: { chapterId: imageChapter, page: 0, apiKey: '' },
			raw: true
		});
		return { status: r.status };
	});
	await step('C-04 Seitenbild mit apiKey im Parameter (Kontrolle)', async () => {
		const r = await call('GET', '/api/Reader/image', {
			query: { chapterId: imageChapter, page: 0, apiKey: key },
			withKey: false,
			raw: true
		});
		return { status: r.status, format: sniff(r.bytes) };
	});
	await step('C-05 Bildformate der ersten 20 Seiten', async () => {
		const counts = {};
		for (let p = 0; p < 20; p++) {
			const r = await call('GET', '/api/Reader/image', {
				query: imageQuery({ chapterId: imageChapter, page: p }),
				raw: true
			});
			if (r.status !== 200) break;
			const f = `${sniff(r.bytes)} (${r.contentType})`;
			counts[f] = (counts[f] ?? 0) + 1;
		}
		return counts;
	});
	await step(
		'C-05b Vorschaubild /api/Reader/thumbnail (nur Header, dann apiKey im Query)',
		async () => {
			const q = { chapterId: imageChapter, pageNum: 0 };
			const h = await call('GET', '/api/Reader/thumbnail', { query: q, raw: true });
			const k = await call('GET', '/api/Reader/thumbnail', {
				query: { ...q, apiKey: key },
				withKey: false,
				raw: true
			});
			return {
				nurHeader: { status: h.status },
				mitApiKeyImQuery: { status: k.status, contentType: k.contentType, format: sniff(k.bytes) }
			};
		}
	);
	await step('C-06 get-progress (nur lesen)', async () => {
		const r = await call('GET', '/api/Reader/get-progress', { query: { chapterId: imageChapter } });
		return {
			status: r.status,
			shape: shape(r.json),
			hatLastModifiedUtc: Boolean(r.json?.lastModifiedUtc)
		};
	});
} else {
	report.checks.C = 'kein Bild-/Archiv-Kapitel gefunden, --image-chapter angeben';
}

// ---- D: PDF --------------------------------------------------------------------------------
if (pdfChapter) {
	await step('D-01 PDF chapter-info und Seite 0 mit extractPdf', async () => {
		const info = await call('GET', '/api/Reader/chapter-info', {
			query: { chapterId: pdfChapter, extractPdf: true, includeDimensions: true }
		});
		const img = await call('GET', '/api/Reader/image', {
			query: imageQuery({ chapterId: pdfChapter, page: 0, extractPdf: true }),
			raw: true
		});
		return {
			infoStatus: info.status,
			seiten: info.json?.pages,
			anzahlMasse: info.json?.pageDimensions?.length ?? 0,
			imageStatus: img.status,
			format: sniff(img.bytes),
			contentType: img.contentType,
			bytes: img.bytes.length
		};
	});
} else {
	report.checks.D = 'kein PDF gefunden, --pdf-chapter angeben';
}

// ---- E: EPUB -------------------------------------------------------------------------------
if (epubChapter) {
	await step('E-01 book-info und chapters', async () => {
		const info = await call('GET', `/api/Book/${epubChapter}/book-info`);
		const toc = await call('GET', `/api/Book/${epubChapter}/chapters`);
		return {
			infoStatus: info.status,
			infoShape: shape({ ...info.json, bookTitle: '', seriesName: '', chapterTitle: '' }),
			seiten: info.json?.pages,
			tocStatus: toc.status,
			tocShape: shape((toc.json ?? []).map((c) => ({ ...c, title: '' })).slice(0, 1))
		};
	});
	await step('E-02 book-page Seite 0: Aufbau und Ressourcen-URLs', async () => {
		const r = await call('GET', `/api/Book/${epubChapter}/book-page`, { query: { page: 0 } });
		// Kavita 0.9.1.4 liefert rohes HTML (kein JSON-String); der Mock liefert einen JSON-String.
		const html = typeof r.json === 'string' ? r.json : r.text;
		const tags = {};
		for (const m of html.matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)/g))
			tags[m[1].toLowerCase()] = (tags[m[1].toLowerCase()] ?? 0) + 1;
		const urls = [...html.matchAll(/(?:src|href)=["']([^"']*book-resources[^"']*)["']/g)].map(
			(m) => m[1]
		);
		// Ressourcen-URLs stehen auch in CSS: @font-face { src: url(...) } innerhalb von <style>.
		const cssUrls = [
			...html.matchAll(/url\(\s*["']?([^"')\s]*book-resources[^"')\s]*)["']?\s*\)/gi)
		].map((m) => m[1]);
		// Auch der von Kavita selbst eingebettete Image-only-Schlüssel darf nicht im Bericht landen.
		const redact = (u) =>
			u
				.replaceAll(key, '<KEY>')
				.replace(/apiKey=[^&"']+/gi, 'apiKey=<KEY>')
				.replace(/^(https?:)?\/\/[^/]+/, '$1//<HOST>')
				.replace(/file=[^&"']+/, 'file=<DATEI>');
		return {
			status: r.status,
			laenge: html.length,
			enthaeltAuthKey: html.includes(key),
			tags: Object.fromEntries(
				Object.entries(tags)
					.sort((a, b) => b[1] - a[1])
					.slice(0, 15)
			),
			ressourcenUrlBeispiele: [...new Set(urls.map(redact))].slice(0, 3),
			ressourcenUrlsInCss: cssUrls.length,
			cssUrlBeispiele: [...new Set(cssUrls.map(redact))].slice(0, 2),
			antwortIstJsonString: typeof r.json === 'string',
			kavitaPageAttribute: /kavita-page=/.test(html),
			kavitaPartAttribute: /kavita-part=/.test(html),
			scriptTags: tags.script ?? 0,
			stylesScopedReadingSection: /\.reading-section/.test(html),
			stylesScopedBookContent: /\.book-content/.test(html)
		};
	});
	await step('E-03 book-resources nur mit Header', async () => {
		const page = await call('GET', `/api/Book/${epubChapter}/book-page`, { query: { page: 0 } });
		const html = typeof page.json === 'string' ? page.json : page.text;
		const m = html.match(/book-resources[^"']*?[?&]file=([^&"']+)/);
		if (!m) return { hinweis: 'Seite 0 verweist auf keine Ressource' };
		const r = await call('GET', `/api/Book/${epubChapter}/book-resources`, {
			query: { file: decodeURIComponent(m[1]) },
			raw: true
		});
		return { status: r.status, contentType: r.contentType, bytes: r.bytes.length };
	});
} else {
	report.checks.E = 'kein EPUB gefunden, --epub-chapter angeben';
}

// ---- F: pageNum und lastModifiedUtc (schreibend, nur auf ausdrücklichen Wunsch) ------------
const writeChapter = Number(opt('--write-progress'));
if (writeChapter) {
	await step('F progress-Semantik (schreibt Lesestand!)', async () => {
		const out = {};
		const info = (
			await call('GET', '/api/Reader/chapter-info', { query: { chapterId: writeChapter } })
		).json;
		const pages = info.pages;
		const ids = {
			chapterId: writeChapter,
			seriesId: info.seriesId,
			volumeId: info.volumeId,
			libraryId: info.libraryId
		};
		const read = async () =>
			(await call('GET', '/api/Reader/get-progress', { query: { chapterId: writeChapter } })).json;
		const pagesRead = async () => {
			const vols =
				(await call('GET', '/api/Series/volumes', { query: { seriesId: ids.seriesId } })).json ??
				[];
			return vols.flatMap((v) => v.chapters ?? []).find((c) => c.id === writeChapter)?.pagesRead;
		};
		const send = (pageNum, extra = {}) =>
			call('POST', '/api/Reader/progress', { body: { ...ids, pageNum, ...extra } });
		const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

		const before = await read();
		out.seiten = pages;
		out.vorher = { pageNum: before?.pageNum, hatBookScrollId: Boolean(before?.bookScrollId) };

		await send(Math.min(3, pages - 1));
		const p1 = await read();
		await sleep(1200);
		await send(Math.min(3, pages - 1));
		const p2 = await read();
		out.gleicherWertErneutGesendet = {
			lastModifiedUtcUnveraendert: p1?.lastModifiedUtc === p2?.lastModifiedUtc
		};

		await sleep(1200);
		await send(Math.min(4, pages - 1));
		const p3 = await read();
		out.neuerWert = { lastModifiedUtcGeaendert: p3?.lastModifiedUtc !== p2?.lastModifiedUtc };

		await send(Math.max(pages - 1, 0));
		out.letzteSeiteAlsIndex = {
			pageNum: pages - 1,
			pagesReadDanach: await pagesRead(),
			alsGelesenGewertet: (await pagesRead()) >= pages
		};
		await send(pages);
		out.pageNumGleichSeitenzahl = {
			pageNum: pages,
			pagesReadDanach: await pagesRead(),
			alsGelesenGewertet: (await pagesRead()) >= pages
		};
		await send(pages + 5);
		out.ueberSeitenzahl = { gesendet: pages + 5, pagesReadDanach: await pagesRead() };

		await sleep(1200);
		const stale = '2000-01-01T00:00:00Z';
		await send(Math.min(2, pages - 1), { lastModifiedUtc: stale });
		const p4 = await read();
		out.altesZeitstempelFeldImBody = {
			pageNumUebernommen: p4?.pageNum === Math.min(2, pages - 1),
			lastModifiedUtcIstJetzt: Date.now() - Date.parse(p4?.lastModifiedUtc) < 60_000
		};

		// Wiederherstellen, soweit möglich (ein Eintrag ohne Fortschritt lässt sich über die API nicht löschen).
		await send(before?.pageNum ?? 0, { bookScrollId: before?.bookScrollId ?? null });
		out.wiederhergestelltAuf = before?.pageNum ?? 0;
		return out;
	});
}

// ---- Bericht -------------------------------------------------------------------------------
const text = JSON.stringify(report, null, 2).replaceAll(key, '<KEY>');
if (opt('--out')) {
	writeFileSync(opt('--out'), text + '\n');
	console.log(`Bericht geschrieben: ${opt('--out')}`);
} else {
	console.log(text);
}
