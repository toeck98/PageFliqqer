// Ablauf des Auth Keys (FR-102): 14 Tage vorher ein Hinweis, nach Ablauf zurück zur Einrichtung.

export const EXPIRY_WARNING_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export type KeyExpiryState = 'never' | 'ok' | 'soon' | 'expired' | 'unknown';

export interface KeyExpiry {
	state: KeyExpiryState;
	/** Verbleibende ganze Tage (aufgerundet); nur bei 'ok' und 'soon'. */
	daysLeft?: number;
}

export function keyExpiry(expiresAt: string | null | undefined, now: number): KeyExpiry {
	if (expiresAt === null || expiresAt === undefined) return { state: 'never' };
	const at = Date.parse(expiresAt);
	if (Number.isNaN(at)) return { state: 'unknown' };
	if (at <= now) return { state: 'expired' };
	const daysLeft = Math.ceil((at - now) / DAY_MS);
	return { state: daysLeft <= EXPIRY_WARNING_DAYS ? 'soon' : 'ok', daysLeft };
}
