// Reine Logik der Online-/Offline-Erkennung (FR-106, T-110).
//
// navigator.onLine allein ist unzuverlässig (WLAN ohne Internet meldet "online"). Deshalb zählt auch:
// Schlagen mehrere Anfragen nacheinander mit OfflineError fehl, gilt die App als offline, bis eine
// Anfrage wieder gelingt oder der Browser "online" meldet.

export interface OnlineState {
	/** Meldung des Browsers (navigator.onLine). */
	browserOnline: boolean;
	/** Aufeinanderfolgende fehlgeschlagene Anfragen (Netzfehler, Zeitlimit). */
	consecutiveFailures: number;
}

/** Ab so vielen Netzfehlern in Folge gilt die App trotz "online" als offline. */
export const FAILURE_THRESHOLD = 2;

export const initialOnlineState = (browserOnline = true): OnlineState => ({
	browserOnline,
	consecutiveFailures: 0
});

export function isOnline(state: OnlineState): boolean {
	return state.browserOnline && state.consecutiveFailures < FAILURE_THRESHOLD;
}

export type OnlineEvent = 'browser-online' | 'browser-offline' | 'request-ok' | 'request-failed';

export function nextOnlineState(state: OnlineState, event: OnlineEvent): OnlineState {
	switch (event) {
		case 'browser-online':
			// Der Browser meldet Netz: nächste Anfrage entscheidet; Fehlerzähler zurücksetzen.
			return { browserOnline: true, consecutiveFailures: 0 };
		case 'browser-offline':
			return { ...state, browserOnline: false };
		case 'request-ok':
			return { browserOnline: true, consecutiveFailures: 0 };
		case 'request-failed':
			return { ...state, consecutiveFailures: state.consecutiveFailures + 1 };
	}
}
