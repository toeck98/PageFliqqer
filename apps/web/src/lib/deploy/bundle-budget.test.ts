import { describe, expect, it } from 'vitest';
import { evaluate, formatBytes, summarize } from '../../../scripts/bundle-budget.mjs';
import budget from '../../../scripts/bundle-budget.json';

const files = [
	{ path: '200.html', size: 5000, gzip: 2000 },
	{ path: 'service-worker.js', size: 8000, gzip: 2500 },
	{ path: '_app/immutable/chunks/a.js', size: 30000, gzip: 10000 },
	{ path: '_app/immutable/chunks/b.js', size: 90000, gzip: 30000 },
	{ path: '_app/immutable/assets/0.css', size: 30000, gzip: 7000 },
	{ path: 'icons/icon.png', size: 4000, gzip: 4000 }
];

const limits = {
	totalBytes: 200000,
	totalGzipJsBytes: 50000,
	totalGzipCssBytes: 8000,
	largestJsGzipBytes: 31000,
	serviceWorkerGzipBytes: 3000
};

describe('Bundle-Budget', () => {
	it('fasst die Dateien zusammen', () => {
		expect(summarize(files)).toEqual({
			totalBytes: 167000,
			totalGzipJsBytes: 42500,
			totalGzipCssBytes: 7000,
			largestJsGzipBytes: 30000,
			largestJsPath: '_app/immutable/chunks/b.js',
			serviceWorkerGzipBytes: 2500
		});
	});

	it('besteht innerhalb der Grenzen', () => {
		const { ok, results } = evaluate(files, limits);
		expect(ok).toBe(true);
		expect(results.every((r) => r.ok)).toBe(true);
	});

	it('meldet jede überschrittene Kennzahl', () => {
		const grown = files.map((f) => (f.path.endsWith('b.js') ? { ...f, gzip: 45000 } : f));
		const { ok, results } = evaluate(grown, limits);
		expect(ok).toBe(false);
		expect(results.filter((r) => !r.ok).map((r) => r.name)).toEqual([
			'totalGzipJsBytes',
			'largestJsGzipBytes'
		]);
	});

	it('gilt die Grenze selbst noch als eingehalten', () => {
		const { ok } = evaluate(files, { ...limits, serviceWorkerGzipBytes: 2500 });
		expect(ok).toBe(true);
	});

	it('weist ein unvollständiges Budget ab, statt eine Kennzahl ungeprüft zu lassen', () => {
		const incomplete = { ...limits } as Partial<typeof limits>;
		delete incomplete.totalGzipCssBytes;
		expect(() => evaluate(files, incomplete as typeof limits)).toThrow(/totalGzipCssBytes/);
	});

	it('weist einen leeren Build ab', () => {
		expect(() => evaluate([], limits)).toThrow(/keine Dateien/);
	});

	it('die eingecheckte Budget-Datei enthält alle Kennzahlen mit positiven Werten', () => {
		expect(() => evaluate(files, budget)).not.toThrow();
	});

	it('formatiert Größen', () => {
		expect(formatBytes(2048)).toBe('2.0 KiB');
		expect(formatBytes(3 * 1024 * 1024)).toBe('3.00 MiB');
	});
});
