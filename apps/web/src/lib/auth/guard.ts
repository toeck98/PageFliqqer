// Wächter: Ohne gültigen Key führt jede Seite außer der Einrichtung zur Einrichtung (T-106, FR-101/102).
//
// Leitziel (AGENTS.md): Offline-Lesen hat im Zweifel Vorrang. Deshalb:
//  - Beim Start wird der gespeicherte Key nie gegen den Server geprüft.
//  - Ein laut Ablaufdatum abgelaufener Key führt nur dann zur Einrichtung, wenn die App online ist;
//    offline bleibt das Lesen möglich (der Ablauf-Hinweis erscheint trotzdem).
//  - Ein vom Server abgelehnter Key (401) führt immer zur Einrichtung (siehe Session.invalidate).

import { keyExpiry } from './expiry.ts';

export type GuardDecision = 'allow' | 'setup';

export interface GuardInput {
	/** Pfad der aufgerufenen Seite, z. B. "/library". */
	pathname: string;
	hasKey: boolean;
	/** Der Server hat den Key abgelehnt. */
	rejectedByServer: boolean;
	keyExpiresAt: string | null;
	online: boolean;
	now: number;
}

const PUBLIC_PATHS = ['/setup'];

export function guardDecision(input: GuardInput): GuardDecision {
	if (PUBLIC_PATHS.includes(input.pathname)) return 'allow';
	if (!input.hasKey || input.rejectedByServer) return 'setup';
	if (input.online && keyExpiry(input.keyExpiresAt, input.now).state === 'expired') return 'setup';
	return 'allow';
}
