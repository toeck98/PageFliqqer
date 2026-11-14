// Display wach halten im Reader (T-604, FR-607).
//
// Nutzt den WakeLockController der Download-Steuerung (app/wake-lock.ts). Der Reader meldet "gewünscht",
// solange er offen ist und die Einstellung an ist; beim Verlassen wird die Sperre freigegeben, ebenso
// wenn die Seite verborgen wird (Safari gibt sie dann selbst frei, der Controller holt sie bei der
// Rückkehr neu).

import type { VisibilityTarget, WakeLockController } from '#lib/app/wake-lock.ts';

export type KeepAwakeLock = Pick<
	WakeLockController,
	'setEnabled' | 'setWanted' | 'notifyVisibility'
>;

export interface KeepAwake {
	/** Einstellung "Display wach halten" ändert sich. */
	setEnabled(enabled: boolean): Promise<void>;
	/** Beim Verlassen des Readers: Sperre freigeben und Beobachter entfernen. Mehrfach aufrufbar. */
	dispose(): Promise<void>;
}

/** Beginnt, den Bildschirm wach zu halten, falls `enabled`. */
export function startKeepAwake(
	lock: KeepAwakeLock,
	target: VisibilityTarget,
	enabled: boolean
): KeepAwake {
	let disposed = false;
	const onVisibility = () => void lock.notifyVisibility();
	target.addEventListener('visibilitychange', onVisibility);
	void lock.setEnabled(enabled).then(() => (disposed ? undefined : lock.setWanted(true)));

	return {
		setEnabled: (next) => (disposed ? Promise.resolve() : lock.setEnabled(next)),
		async dispose() {
			if (disposed) return;
			disposed = true;
			target.removeEventListener('visibilitychange', onVisibility);
			await lock.setWanted(false);
			await lock.setEnabled(false);
		}
	};
}
