// Reine Client-App (SPA): kein Server-Rendering, alle Routen laufen über die Fallback-Seite.
import { resolve } from '$app/paths';
import { redirect } from '@sveltejs/kit';
import { online } from '#lib/app/online.svelte.ts';
import { guardDecision } from '#lib/auth/guard.ts';
import { session } from '#lib/auth/session.svelte.ts';

export const ssr = false;
export const prerender = false;

/**
 * Wächter (T-106): Ohne Key führt jede Seite zur Einrichtung. Gelesen wird nur aus IndexedDB; der Key wird
 * beim Start nie gegen den Server geprüft, damit die App offline sofort startet.
 */
export async function load({ url }) {
	online.init();
	await session.load();
	const decision = guardDecision({
		pathname: url.pathname,
		hasKey: session.hasKey,
		rejectedByServer: session.rejected,
		keyExpiresAt: session.auth?.keyExpiresAt ?? null,
		online: online.online,
		now: Date.now()
	});
	if (decision === 'setup') redirect(307, resolve('/setup'));
}
