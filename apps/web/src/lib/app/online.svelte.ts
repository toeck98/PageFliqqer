// Online-Zustand der App als Runes-Zustand (T-110). Die Logik steht in online.ts.

import {
	initialOnlineState,
	isOnline,
	nextOnlineState,
	type OnlineEvent,
	type OnlineState
} from './online.ts';

class Online {
	#state = $state<OnlineState>(initialOnlineState());

	/** Erreicht die App ihre Quelle voraussichtlich? */
	get online(): boolean {
		return isOnline(this.#state);
	}

	#initialized = false;

	/** Beim Start der App aufrufen (mehrfaches Aufrufen ist unschädlich). */
	init(): void {
		if (this.#initialized) return;
		this.#initialized = true;
		this.#state = initialOnlineState(navigator.onLine);
		addEventListener('online', () => this.report('browser-online'));
		addEventListener('offline', () => this.report('browser-offline'));
	}

	report(event: OnlineEvent): void {
		this.#state = nextOnlineState(this.#state, event);
	}
}

export const online = new Online();
