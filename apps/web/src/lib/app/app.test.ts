import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { showInstallHint } from './install.ts';
import {
	FAILURE_THRESHOLD,
	initialOnlineState,
	isOnline,
	nextOnlineState,
	type OnlineEvent
} from './online.ts';
import { parseThemeMode, resolveTheme, themeColor } from './theme.ts';
import { decideApply, updateAvailable } from './update.ts';

describe('Design (FR-610)', () => {
	it('löst "Wie das System" nach der Systemeinstellung auf', () => {
		expect(resolveTheme('system', true)).toBe('dark');
		expect(resolveTheme('system', false)).toBe('light');
		expect(resolveTheme('light', true)).toBe('light');
		expect(resolveTheme('dark', false)).toBe('dark');
	});

	it('liest gespeicherte Wahl und fällt bei Unbekanntem auf System zurück', () => {
		expect(parseThemeMode('dark')).toBe('dark');
		expect(parseThemeMode('light')).toBe('light');
		expect(parseThemeMode('system')).toBe('system');
		expect(parseThemeMode('blau')).toBe('system');
		expect(parseThemeMode(null)).toBe('system');
		expect(parseThemeMode(undefined)).toBe('system');
	});

	it('liefert je Design eine Farbe für die Statusleiste', () => {
		expect(themeColor('dark')).not.toBe(themeColor('light'));
	});
});

describe('Sprache (FR-610)', () => {
	const load = (locale: string) =>
		JSON.parse(
			readFileSync(new URL(`../../../messages/${locale}.json`, import.meta.url), 'utf8')
		) as Record<string, string>;

	it('hat in Deutsch und Englisch dieselben Schlüssel und dieselben Platzhalter', () => {
		const de = load('de');
		const en = load('en');
		expect(Object.keys(en).sort()).toEqual(Object.keys(de).sort());
		const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
		for (const key of Object.keys(de)) {
			if (key === '$schema') continue;
			expect(placeholders(en[key] ?? ''), key).toEqual(placeholders(de[key] ?? ''));
			expect(en[key]?.trim(), key).toBeTruthy();
		}
	});
});

describe('Online-Zustand (T-110)', () => {
	const run = (events: OnlineEvent[], start = initialOnlineState()) =>
		events.reduce(nextOnlineState, start);

	it('gilt als online, solange nichts dagegen spricht', () => {
		expect(isOnline(initialOnlineState())).toBe(true);
		expect(isOnline(initialOnlineState(false))).toBe(false);
	});

	it('wird offline, sobald der Browser es meldet, und online, wenn er Netz meldet', () => {
		expect(isOnline(run(['browser-offline']))).toBe(false);
		expect(isOnline(run(['browser-offline', 'browser-online']))).toBe(true);
	});

	it('wird trotz "online" offline, wenn Anfragen mehrfach scheitern', () => {
		expect(FAILURE_THRESHOLD).toBeGreaterThan(1);
		expect(isOnline(run(['request-failed']))).toBe(true); // ein Fehler allein genügt nicht
		expect(isOnline(run(['request-failed', 'request-failed']))).toBe(false);
	});

	it('erholt sich, sobald eine Anfrage gelingt oder der Browser Netz meldet', () => {
		const down = run(['request-failed', 'request-failed']);
		expect(isOnline(nextOnlineState(down, 'request-ok'))).toBe(true);
		expect(isOnline(nextOnlineState(down, 'browser-online'))).toBe(true);
	});

	it('zählt Fehler nur aufeinanderfolgend', () => {
		expect(isOnline(run(['request-failed', 'request-ok', 'request-failed']))).toBe(true);
	});
});

describe('Update (F-05, FR-701)', () => {
	it('meldet ein Update bei wartendem Worker oder neuer Server-Version', () => {
		expect(updateAvailable({ workerWaiting: false, serverHasNewVersion: false })).toBe(false);
		expect(updateAvailable({ workerWaiting: true, serverHasNewVersion: false })).toBe(true);
		expect(updateAvailable({ workerWaiting: false, serverHasNewVersion: true })).toBe(true);
	});

	it('fragt bei laufenden Downloads nach, sonst aktualisiert es sofort', () => {
		expect(decideApply(0)).toBe('apply');
		expect(decideApply(1)).toBe('confirm-interrupt-downloads');
		expect(decideApply(5)).toBe('confirm-interrupt-downloads');
	});
});

describe('Installationshinweis (FR-108)', () => {
	it('erscheint nur im Browser-Tab und bis zum Ausblenden', () => {
		expect(showInstallHint({ standalone: false, dismissed: false })).toBe(true);
		expect(showInstallHint({ standalone: true, dismissed: false })).toBe(false);
		expect(showInstallHint({ standalone: false, dismissed: true })).toBe(false);
	});
});
