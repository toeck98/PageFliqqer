import { describe, expect, it } from 'vitest';
import {
	cacheName,
	classifyRequest,
	isBypassPath,
	staleCaches,
	type RequestFacts
} from './routing.ts';

const ORIGIN = 'https://reader.example.test';
const SHELL = new Set(['/_app/immutable/a.js', '/manifest.webmanifest', '/200.html']);

const req = (path: string, overrides: Partial<RequestFacts> = {}): RequestFacts => ({
	method: 'GET',
	url: new URL(path, ORIGIN),
	origin: ORIGIN,
	mode: 'cors',
	...overrides
});

describe('classifyRequest', () => {
	it('liefert Build-Dateien aus dem Cache', () => {
		expect(classifyRequest(req('/_app/immutable/a.js'), SHELL)).toBe('shell');
		expect(classifyRequest(req('/manifest.webmanifest'), SHELL)).toBe('shell');
	});

	it('beantwortet jede Navigation mit der Fallback-Seite (Offline-Kaltstart jeder Route)', () => {
		for (const path of [
			'/',
			'/setup',
			'/library',
			'/series/kavita:12',
			'/reader/kavita:101',
			'/lists/kavita:3',
			'/settings',
			'/unbekannt'
		]) {
			expect(classifyRequest(req(path, { mode: 'navigate' }), SHELL), path).toBe('navigate');
		}
	});

	it('fasst /api/, /translate/ und /opds/ nie an, auch nicht bei Navigation und in anderer Schreibweise', () => {
		for (const path of [
			'/api/Series/1',
			'/api/Reader/image?chapterId=1&page=0',
			'/API/Series/1',
			'/Api/Health',
			'/translate/v1/page',
			'/opds/kavita/',
			'/opds/index.json'
		]) {
			expect(isBypassPath(new URL(path, ORIGIN).pathname), path).toBe(true);
			expect(classifyRequest(req(path), SHELL), path).toBe('ignore');
			expect(classifyRequest(req(path, { mode: 'navigate' }), SHELL), path).toBe('ignore');
		}
	});

	it('lässt andere Methoden, fremde Origins und unbekannte Dateien unberührt', () => {
		expect(classifyRequest(req('/_app/immutable/a.js', { method: 'POST' }), SHELL)).toBe('ignore');
		expect(
			classifyRequest(
				{ ...req('/'), url: new URL('https://fremd.example/_app/immutable/a.js') },
				SHELL
			)
		).toBe('ignore');
		expect(classifyRequest(req('/_app/version.json'), SHELL)).toBe('ignore');
		expect(classifyRequest(req('/icons/unbekannt.png'), SHELL)).toBe('ignore');
	});

	it('hält /apiary/ nicht für /api/', () => {
		expect(isBypassPath('/apiary/x')).toBe(false);
	});
});

describe('Cache-Verwaltung', () => {
	it('benennt den Cache nach der Version und räumt nur ältere Shell-Caches ab', () => {
		const current = cacheName('v2');
		expect(current).toBe('shell-v2');
		expect(staleCaches(['shell-v1', 'shell-v2', 'shell-v0', 'fremd-cache'], current)).toEqual([
			'shell-v1',
			'shell-v0'
		]);
		expect(staleCaches([], current)).toEqual([]);
	});
});
