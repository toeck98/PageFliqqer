import { describe, expect, it, vi } from 'vitest';
import { EXPIRY_WARNING_DAYS, keyExpiry } from './expiry.ts';
import { guardDecision, type GuardInput } from './guard.ts';
import { performSignOut, planSignOut, type SignOutDeps } from './signout.ts';
import { compareVersions, meetsMinimum, parseVersion } from './version.ts';
import { normalizeAuthKey, verifyAuthKey } from './verify.ts';
import {
	ClientError,
	NotFoundError,
	OfflineError,
	ServerError,
	UnauthorizedError
} from '#lib/sources/errors.ts';
import { createFakeSource } from '#lib/sources/fake-source.ts';
import type { ContentSource, SourceStatus } from '#lib/sources/types.ts';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-11-14T12:00:00Z');
const SECRET = 'geheimer-auth-key-darf-nirgends-auftauchen';

describe('Version (FR-102)', () => {
	it('liest Versionen und vergleicht sie', () => {
		expect(parseVersion('0.9.1.4')).toEqual([0, 9, 1, 4]);
		expect(parseVersion('v0.9.1')).toEqual([0, 9, 1]);
		expect(parseVersion('0.9.2-beta')).toEqual([0, 9, 2]);
		expect(parseVersion('unbekannt')).toBeNull();
		expect(parseVersion(null)).toBeNull();
		expect(compareVersions([0, 9, 1], [0, 9, 1, 0])).toBe(0);
		expect(compareVersions([0, 8, 9], [0, 9, 1])).toBe(-1);
		expect(compareVersions([1], [0, 9, 1])).toBe(1);
	});

	it('meldet Kavita unter 0.9.1 als zu alt', () => {
		expect(meetsMinimum('0.9.0.9')).toBe(false);
		expect(meetsMinimum('0.8.9')).toBe(false);
		expect(meetsMinimum('0.9.1')).toBe(true);
		expect(meetsMinimum('0.9.1.4')).toBe(true);
		expect(meetsMinimum('0.10.0')).toBe(true);
		expect(meetsMinimum('1.0')).toBe(true);
	});

	it('sperrt bei unlesbarer oder fehlender Version nicht aus', () => {
		expect(meetsMinimum(null)).toBe(true);
		expect(meetsMinimum('???')).toBe(true);
	});
});

describe('Ablauf des Keys (FR-102)', () => {
	it('unterscheidet nie, ok, bald und abgelaufen', () => {
		expect(keyExpiry(null, NOW)).toEqual({ state: 'never' });
		expect(keyExpiry('kaputt', NOW).state).toBe('unknown');
		expect(keyExpiry(new Date(NOW - 1).toISOString(), NOW).state).toBe('expired');
		expect(keyExpiry(new Date(NOW).toISOString(), NOW).state).toBe('expired');
		expect(keyExpiry(new Date(NOW + 100 * DAY).toISOString(), NOW)).toEqual({
			state: 'ok',
			daysLeft: 100
		});
	});

	it('warnt genau ab 14 Tagen vor Ablauf', () => {
		expect(EXPIRY_WARNING_DAYS).toBe(14);
		expect(keyExpiry(new Date(NOW + 14 * DAY).toISOString(), NOW)).toEqual({
			state: 'soon',
			daysLeft: 14
		});
		expect(keyExpiry(new Date(NOW + 14 * DAY + 1000).toISOString(), NOW).state).toBe('ok');
		expect(keyExpiry(new Date(NOW + 3 * DAY - 1000).toISOString(), NOW)).toEqual({
			state: 'soon',
			daysLeft: 3
		});
	});
});

describe('Wächter (T-106)', () => {
	const base: GuardInput = {
		pathname: '/library',
		hasKey: true,
		rejectedByServer: false,
		keyExpiresAt: null,
		online: true,
		now: NOW
	};

	it('leitet ohne Key von jeder Seite außer der Einrichtung zur Einrichtung', () => {
		for (const pathname of [
			'/',
			'/library',
			'/series/kavita:1',
			'/reader/kavita:2',
			'/settings',
			'/downloads'
		]) {
			expect(guardDecision({ ...base, pathname, hasKey: false }), pathname).toBe('setup');
		}
		expect(guardDecision({ ...base, pathname: '/setup', hasKey: false })).toBe('allow');
	});

	it('lässt mit gültigem Key alles zu, ohne den Server zu fragen', () => {
		expect(guardDecision(base)).toBe('allow');
		expect(guardDecision({ ...base, keyExpiresAt: new Date(NOW + 5 * DAY).toISOString() })).toBe(
			'allow'
		);
	});

	it('leitet bei abgelaufenem Key online zur Einrichtung, offline nicht (Offline-Lesen hat Vorrang)', () => {
		const expired = new Date(NOW - DAY).toISOString();
		expect(guardDecision({ ...base, keyExpiresAt: expired, online: true })).toBe('setup');
		expect(guardDecision({ ...base, keyExpiresAt: expired, online: false })).toBe('allow');
	});

	it('leitet bei vom Server abgelehntem Key immer zur Einrichtung', () => {
		expect(guardDecision({ ...base, rejectedByServer: true, online: false })).toBe('setup');
		expect(guardDecision({ ...base, rejectedByServer: true, pathname: '/setup' })).toBe('allow');
	});
});

describe('Key prüfen (FR-101, FR-102)', () => {
	const status: SourceStatus = { version: '0.9.1.4', username: 'tim', keyExpiresAt: null };
	const sourceWith = (impl: () => Promise<SourceStatus>): ((key: string) => ContentSource) => {
		return () => ({ ...createFakeSource({ id: 'kavita' }), status: impl });
	};

	it('bereinigt Leerraum und Zeilenumbrüche', () => {
		expect(normalizeAuthKey('  abc\n def\t')).toBe('abcdef');
	});

	it('weist einen leeren Key ab, ohne die Quelle zu fragen', async () => {
		const make = vi.fn();
		expect(await verifyAuthKey('  \n ', make, NOW)).toEqual({ ok: false, reason: 'empty' });
		expect(make).not.toHaveBeenCalled();
	});

	it('übergibt den bereinigten Key an die Quelle und liefert Status, Version und Ablauf', async () => {
		const make = vi.fn(sourceWith(async () => status));
		const result = await verifyAuthKey(` ${SECRET}\n`, make, NOW);
		expect(make).toHaveBeenCalledWith(SECRET);
		expect(result).toMatchObject({
			ok: true,
			key: SECRET,
			versionOk: true,
			status,
			expiry: { state: 'never' }
		});
	});

	it('meldet eine zu alte Version, ohne abzulehnen', async () => {
		const result = await verifyAuthKey(
			'k',
			sourceWith(async () => ({ ...status, version: '0.8.9.0' })),
			NOW
		);
		expect(result).toMatchObject({ ok: true, versionOk: false, minimumVersion: '0.9.1' });
	});

	it('meldet bald ablaufende Keys', async () => {
		const expiresAt = new Date(NOW + 5 * DAY).toISOString();
		const result = await verifyAuthKey(
			'k',
			sourceWith(async () => ({ ...status, keyExpiresAt: expiresAt })),
			NOW
		);
		expect(result).toMatchObject({ ok: true, expiry: { state: 'soon', daysLeft: 5 } });
	});

	it('bildet Fehler auf verständliche Gründe ab', async () => {
		const failing = (error: Error) => sourceWith(async () => Promise.reject(error));
		expect(await verifyAuthKey('k', failing(new UnauthorizedError('x', 401)), NOW)).toEqual({
			ok: false,
			reason: 'unauthorized'
		});
		expect(await verifyAuthKey('k', failing(new OfflineError('x')), NOW)).toEqual({
			ok: false,
			reason: 'offline'
		});
		expect(await verifyAuthKey('k', failing(new ServerError('x', 502)), NOW)).toEqual({
			ok: false,
			reason: 'server'
		});
		expect(await verifyAuthKey('k', failing(new NotFoundError('x', 404)), NOW)).toEqual({
			ok: false,
			reason: 'unknown'
		});
		expect(await verifyAuthKey('k', failing(new ClientError('x', 400)), NOW)).toEqual({
			ok: false,
			reason: 'unknown'
		});
		expect(await verifyAuthKey('k', failing(new TypeError('x')), NOW)).toEqual({
			ok: false,
			reason: 'unknown'
		});
	});

	it('reicht den Abbruch durch', async () => {
		const abort = new DOMException('abgebrochen', 'AbortError');
		await expect(
			verifyAuthKey(
				'k',
				sourceWith(async () => Promise.reject(abort)),
				NOW
			)
		).rejects.toBe(abort);
	});

	it('enthält den Key weder im Ergebnis eines Fehlers noch in Fehlermeldungen', async () => {
		const result = await verifyAuthKey(
			SECRET,
			sourceWith(async () =>
				Promise.reject(
					new UnauthorizedError('GET /api/Plugin/authkey-expires lieferte Status 401', 401)
				)
			),
			NOW
		);
		expect(JSON.stringify(result)).not.toContain(SECRET);
	});
});

describe('Abmelden und Zurücksetzen (FR-703)', () => {
	const deps = (outbox: number): SignOutDeps & { calls: string[] } => {
		const calls: string[] = [];
		return {
			calls,
			outboxCount: async () => outbox,
			clearAuth: async () => void calls.push('clearAuth'),
			deleteAllData: async () => void calls.push('deleteAllData'),
			forgetSources: () => void calls.push('forgetSources')
		};
	};

	it('warnt vor dem Löschen, wenn der Ausgangskorb nicht leer ist', async () => {
		expect(await planSignOut(deps(3), true)).toEqual({ pendingOutbox: 3, warn: true });
		expect(await planSignOut(deps(0), true)).toEqual({ pendingOutbox: 0, warn: false });
	});

	it('warnt nicht, wenn die Daten erhalten bleiben (der Korb bleibt ja bestehen)', async () => {
		expect(await planSignOut(deps(3), false)).toEqual({ pendingOutbox: 3, warn: false });
	});

	it('entfernt ohne Löschen nur den Key', async () => {
		const d = deps(2);
		await performSignOut(d, false);
		expect(d.calls).toEqual(['forgetSources', 'clearAuth']);
	});

	it('löscht auf Wunsch alle Daten', async () => {
		const d = deps(0);
		await performSignOut(d, true);
		expect(d.calls).toEqual(['forgetSources', 'deleteAllData']);
	});
});
