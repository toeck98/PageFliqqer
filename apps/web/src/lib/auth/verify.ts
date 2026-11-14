// Prüfung eines eingegebenen Auth Keys gegen die Quelle (Flow F-01, FR-101, FR-102).
// Reine Funktion mit eingespeisten Abhängigkeiten; der Key erscheint in keinem Ergebnis und keiner Meldung.

import { OfflineError, ServerError, UnauthorizedError, isAbortError } from '#lib/sources/errors.ts';
import type { ContentSource, SourceStatus } from '#lib/sources/types.ts';
import { keyExpiry, type KeyExpiry } from './expiry.ts';
import { meetsMinimum, MIN_KAVITA_VERSION } from './version.ts';

export type VerifyFailure = 'empty' | 'unauthorized' | 'offline' | 'server' | 'unknown';

export type VerifyResult =
	| {
			ok: true;
			/** Der bereinigte Key, so wie er gespeichert werden soll. */
			key: string;
			status: SourceStatus;
			/** false bei Kavita < Mindestversion (Hinweis, kein Abbruch). */
			versionOk: boolean;
			minimumVersion: string;
			expiry: KeyExpiry;
	  }
	| { ok: false; reason: VerifyFailure };

/** Entfernt Leerraum und Zeilenumbrüche, die beim Einfügen mitkommen. */
export function normalizeAuthKey(raw: string): string {
	return raw.replace(/\s+/g, '');
}

export async function verifyAuthKey(
	raw: string,
	makeSource: (key: string) => ContentSource,
	now: number,
	signal?: AbortSignal
): Promise<VerifyResult> {
	const key = normalizeAuthKey(raw);
	if (!key) return { ok: false, reason: 'empty' };
	try {
		const status = await makeSource(key).status({ signal });
		return {
			ok: true,
			key,
			status,
			versionOk: meetsMinimum(status.version),
			minimumVersion: MIN_KAVITA_VERSION,
			expiry: keyExpiry(status.keyExpiresAt, now)
		};
	} catch (error) {
		if (isAbortError(error)) throw error;
		if (error instanceof UnauthorizedError) return { ok: false, reason: 'unauthorized' };
		if (error instanceof OfflineError) return { ok: false, reason: 'offline' };
		if (error instanceof ServerError) return { ok: false, reason: 'server' };
		return { ok: false, reason: 'unknown' };
	}
}
