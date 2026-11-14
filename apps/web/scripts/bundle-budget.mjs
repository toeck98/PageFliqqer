// Bundle-Budget (T-805): reine Auswertung der Größen im Build-Ordner. Keine Ein-/Ausgabe, damit sie per Unit-Test
// prüfbar ist (NFR-07). Das Skript check-bundle-budget.mjs liest die Dateien und ruft diese Funktionen auf.
//
// Gemessen wird die gzip-Größe, weil sie der Übertragungsgröße entspricht, die ein erster Aufruf über Caddy
// (encode zstd gzip) hat. Der Service Worker legt später alle Dateien auf dem Gerät ab; die Gesamtgröße ohne
// Kompression ist deshalb ebenfalls begrenzt (Speicher auf dem iPad).

/**
 * @typedef {{ path: string, size: number, gzip: number }} BuildFile
 *   path ist relativ zum Build-Ordner mit Schrägstrichen (z. B. "_app/immutable/chunks/abc.js")
 * @typedef {{
 *   totalBytes: number,
 *   totalGzipJsBytes: number,
 *   totalGzipCssBytes: number,
 *   largestJsGzipBytes: number,
 *   serviceWorkerGzipBytes: number
 * }} Budget
 * @typedef {{ name: string, label: string, actual: number, limit: number, ok: boolean }} BudgetResult
 */

/** @param {string} path */
const isJs = (path) => path.endsWith('.js');
/** @param {string} path */
const isCss = (path) => path.endsWith('.css');

/**
 * Fasst die Dateien des Builds zu den Kennzahlen zusammen, für die ein Budget gilt.
 * @param {BuildFile[]} files
 */
export function summarize(files) {
	const js = files.filter((f) => isJs(f.path));
	const sw = files.find((f) => f.path === 'service-worker.js');
	const largest = js.reduce((max, f) => (f.gzip > max.gzip ? f : max), {
		path: '',
		size: 0,
		gzip: 0
	});
	return {
		totalBytes: files.reduce((sum, f) => sum + f.size, 0),
		totalGzipJsBytes: js.reduce((sum, f) => sum + f.gzip, 0),
		totalGzipCssBytes: files.filter((f) => isCss(f.path)).reduce((sum, f) => sum + f.gzip, 0),
		largestJsGzipBytes: largest.gzip,
		largestJsPath: largest.path,
		serviceWorkerGzipBytes: sw?.gzip ?? 0
	};
}

/** Name der Kennzahl in Budget und Ausgabe, Beschriftung für die Ausgabe. */
const METRICS = /** @type {const} */ ([
	['totalBytes', 'Gesamtgröße aller Dateien (unkomprimiert)'],
	['totalGzipJsBytes', 'JavaScript gesamt (gzip)'],
	['totalGzipCssBytes', 'CSS gesamt (gzip)'],
	['largestJsGzipBytes', 'größter JavaScript-Chunk (gzip)'],
	['serviceWorkerGzipBytes', 'Service Worker (gzip)']
]);

/**
 * Vergleicht die Kennzahlen mit dem Budget. Eine Kennzahl ohne Grenzwert im Budget ist ein Fehler: Ein neues
 * Feld soll nicht stillschweigend ungeprüft bleiben.
 * @param {BuildFile[]} files
 * @param {Budget} budget
 * @returns {{ ok: boolean, results: BudgetResult[], summary: ReturnType<typeof summarize> }}
 */
export function evaluate(files, budget) {
	const summary = summarize(files);
	/** @type {BudgetResult[]} */
	const results = METRICS.map(([name, label]) => {
		const limit = budget[name];
		if (typeof limit !== 'number' || !(limit > 0)) {
			throw new Error(`Budget: Grenzwert für ${name} fehlt oder ist nicht positiv`);
		}
		const actual = summary[name];
		return { name, label, actual, limit, ok: actual <= limit };
	});
	if (files.length === 0) throw new Error('Budget: der Build-Ordner enthält keine Dateien');
	return { ok: results.every((r) => r.ok), results, summary };
}

/** @param {number} bytes */
export function formatBytes(bytes) {
	if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MiB`;
	return `${(bytes / 1024).toFixed(1)} KiB`;
}
