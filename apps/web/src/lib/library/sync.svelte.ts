// Synchronisation als Runes-Zustand (T-110): Eine Seite zeigt, was im Spiegel steht (liveState), und
// stößt hiermit die Aktualisierung an. Nur während der Komponenteninitialisierung aufrufen ($effect).
//
//   const sync = useSync((signal) => syncSeriesDetail(deps, key, signal), () => key);
//   {#if sync.offline} … {/if}

import { online } from '#lib/app/online.svelte.ts';
import { revalidate, type SyncOutcome } from './cache.ts';

export interface SyncState {
	/** Eine Aktualisierung läuft. */
	readonly syncing: boolean;
	/** Ergebnis der letzten Aktualisierung; undefined vor der ersten. */
	readonly outcome: SyncOutcome | undefined;
	/** Der lokale Stand wird gezeigt, weil kein Netz da ist. */
	readonly offline: boolean;
	readonly failed: boolean;
	/** Startet die Aktualisierung erneut. */
	retry(): void;
}

export function useSync(
	job: (signal: AbortSignal) => Promise<unknown>,
	/** Werte, bei deren Änderung neu synchronisiert wird (wird im Effekt gelesen). */
	deps?: () => unknown
): SyncState {
	let syncing = $state(false);
	let outcome = $state<SyncOutcome | undefined>(undefined);
	let round = $state(0);

	$effect(() => {
		deps?.();
		void round;
		// Kommt das Netz zurück, wird neu synchronisiert.
		void online.browserOnline;
		const controller = new AbortController();
		syncing = true;
		void revalidate(() => job(controller.signal), {
			canFetch: () => online.browserOnline,
			report: (ok) => online.report(ok ? 'request-ok' : 'request-failed')
		}).then((result) => {
			if (controller.signal.aborted) return;
			outcome = result;
			syncing = false;
		});
		return () => controller.abort();
	});

	return {
		get syncing() {
			return syncing;
		},
		get outcome() {
			return outcome;
		},
		get offline() {
			return outcome?.status === 'offline';
		},
		get failed() {
			return outcome?.status === 'error';
		},
		retry() {
			round++;
		}
	};
}
