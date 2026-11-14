// Reine Entscheidungen des Update-Ablaufs (Flow F-05, FR-701).

export interface UpdateInputs {
	/** Ein neuer Service Worker wartet auf Bestätigung. */
	workerWaiting: boolean;
	/** SvelteKit hat eine neue Version auf dem Server erkannt (updated.current). */
	serverHasNewVersion: boolean;
}

/** Soll der Hinweis "Neue Version verfügbar" erscheinen? */
export function updateAvailable({ workerWaiting, serverHasNewVersion }: UpdateInputs): boolean {
	return workerWaiting || serverHasNewVersion;
}

export type ApplyDecision = 'apply' | 'confirm-interrupt-downloads';

/** Ein Update unterbricht keinen laufenden Download ohne Rückfrage (FR-701). */
export function decideApply(activeDownloads: number): ApplyDecision {
	return activeDownloads > 0 ? 'confirm-interrupt-downloads' : 'apply';
}
