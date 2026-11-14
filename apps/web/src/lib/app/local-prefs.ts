// Kleine, synchron lesbare Einstellungen im localStorage (Design, Sprache, Hinweise). Sie müssen vor dem
// ersten Zeichnen verfügbar sein; alles andere liegt in Dexie (Tabelle settings). Fehlt localStorage
// oder ist es gesperrt (privater Modus), fallen die Funktionen still auf Standardwerte zurück.

export const PREF_KEYS = {
	theme: 'pf.theme',
	installHintDismissed: 'pf.installHintDismissed'
} as const;

export type PrefKey = (typeof PREF_KEYS)[keyof typeof PREF_KEYS];

function storage(): Storage | undefined {
	try {
		return typeof localStorage === 'undefined' ? undefined : localStorage;
	} catch {
		return undefined;
	}
}

export function readPref(key: PrefKey): string | null {
	try {
		return storage()?.getItem(key) ?? null;
	} catch {
		return null;
	}
}

export function writePref(key: PrefKey, value: string): void {
	try {
		storage()?.setItem(key, value);
	} catch {
		// voll oder gesperrt: die Einstellung gilt dann nur bis zum Neuladen
	}
}
