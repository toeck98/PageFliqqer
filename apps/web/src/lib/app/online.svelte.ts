// Online-Zustand der App als Runes-Zustand (T-110). Die Logik steht in online.ts.
//
// Die beiden Teile des Zustands sind getrennte $state-Werte: Wer nur `browserOnline` liest (etwa eine
// Synchronisation, die beim Netzwechsel neu startet), wird von gemeldeten Anfrageergebnissen nicht geweckt.

import {
	initialOnlineState,
	isOnline,
	nextOnlineState,
	type OnlineEvent,
	type OnlineState
} from './online.ts';

class Online {
	#browserOnline = $state(true);
	#failures = $state(0);
	#initialized = false;

	/** Erreicht die App ihre Quelle voraussichtlich? */
	get online(): boolean {
		return isOnline({ browserOnline: this.#browserOnline, consecutiveFailures: this.#failures });
	}

	/** Meldung des Browsers (navigator.onLine); für die Entscheidung, ob ein Netzzugriff überhaupt versucht wird. */
	get browserOnline(): boolean {
		return this.#browserOnline;
	}

	/** Beim Start der App aufrufen (mehrfaches Aufrufen ist unschädlich). */
	init(): void {
		if (this.#initialized) return;
		this.#initialized = true;
		this.#apply(initialOnlineState(navigator.onLine));
		addEventListener('online', () => this.report('browser-online'));
		addEventListener('offline', () => this.report('browser-offline'));
	}

	report(event: OnlineEvent): void {
		this.#apply(
			nextOnlineState(
				{ browserOnline: this.#browserOnline, consecutiveFailures: this.#failures },
				event
			)
		);
	}

	#apply(state: OnlineState): void {
		this.#browserOnline = state.browserOnline;
		this.#failures = state.consecutiveFailures;
	}
}

export const online = new Online();
