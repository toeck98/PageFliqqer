// Abmelden und Zurücksetzen (FR-703). Reine Ablaufsteuerung mit eingespeisten Abhängigkeiten.

export interface SignOutDeps {
	/** Anzahl der Einträge im Ausgangskorb (noch nicht gemeldete Lesestände usw.). */
	outboxCount(): Promise<number>;
	/** Entfernt den Auth Key (Tabelle auth). */
	clearAuth(): Promise<void>;
	/** Löscht Datenbank und OPFS-Dateien vollständig. */
	deleteAllData(): Promise<void>;
	/** Nimmt die Quellen aus dem Register. */
	forgetSources(): void;
}

export interface SignOutPlan {
	/** Der Ausgangskorb ist nicht leer: vor dem Löschen warnen (Lesestände gingen verloren). */
	pendingOutbox: number;
	/** Nur bei deleteAllData relevant; ohne Löschen bleibt der Ausgangskorb erhalten. */
	warn: boolean;
}

export async function planSignOut(deps: SignOutDeps, deleteAllData: boolean): Promise<SignOutPlan> {
	const pendingOutbox = await deps.outboxCount();
	return { pendingOutbox, warn: deleteAllData && pendingOutbox > 0 };
}

/**
 * Meldet ab. Mit deleteAllData wird alles entfernt, sonst nur der Key; heruntergeladene Inhalte und
 * der Ausgangskorb bleiben, sodass nach erneuter Anmeldung nichts verloren ist.
 */
export async function performSignOut(deps: SignOutDeps, deleteAllData: boolean): Promise<void> {
	deps.forgetSources();
	if (deleteAllData) {
		await deps.deleteAllData();
	} else {
		await deps.clearAuth();
	}
}
