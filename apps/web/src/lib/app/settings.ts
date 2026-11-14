// Typisierte Einstellungen in der Tabelle settings (Schlüssel/Wert). Alles, was nicht vor dem ersten
// Zeichnen verfügbar sein muss, liegt hier (local-prefs.ts hält nur Design und Sprache).
//
// Jeder Schlüssel hat einen Standardwert und eine Prüfung; ein gespeicherter Wert in falscher Form
// (ältere Version, Handarbeit) fällt auf den Standard zurück statt die App zu stören.

import type { Repos } from '#lib/storage/repos/index.ts';

export interface SettingDef<T> {
	key: string;
	default: T;
	/** Gibt den Wert zurück, wenn er die richtige Form hat, sonst undefined. */
	parse(raw: unknown): T | undefined;
}

const bool = (key: string, fallback: boolean): SettingDef<boolean> => ({
	key,
	default: fallback,
	parse: (raw) => (typeof raw === 'boolean' ? raw : undefined)
});

/** Zahl innerhalb von (0, max] oder null für "nicht gesetzt"; alles andere ist ungültig. */
const optionalPositive = (key: string, max: number): SettingDef<number | null> => ({
	key,
	default: null,
	parse: (raw) =>
		raw === null
			? null
			: typeof raw === 'number' && Number.isFinite(raw) && raw > 0 && raw <= max
				? raw
				: undefined
});

export const SETTINGS = {
	/** Display wach halten, solange Downloads laufen (T-304, FR-304). */
	wakeLock: bool('downloads.wakeLock', true),
	/** Obergrenze für heruntergeladene Inhalte in GB; null = unbegrenzt (T-611, FR-616). */
	storageBudgetGb: optionalPositive('storage.budgetGb', 1000),
	/** Zähler am App-Symbol (T-612, FR-617): vom Nutzer eingeschaltet und Erlaubnis angefragt. */
	appBadge: bool('app.badge', false)
} as const;

type Reader = Pick<Repos, 'settings'>;

export async function readSetting<T>(repos: Reader, def: SettingDef<T>): Promise<T> {
	return def.parse(await repos.settings.get(def.key)) ?? def.default;
}

export async function writeSetting<T>(repos: Reader, def: SettingDef<T>, value: T): Promise<void> {
	await repos.settings.set(def.key, value);
}

/** Liest einen frei geformten Wert mit eigener Prüfung (für zusammengesetzte Einstellungen). */
export async function readParsed<T>(
	repos: Reader,
	key: string,
	parse: (raw: unknown) => T | undefined,
	fallback: T
): Promise<T> {
	return parse(await repos.settings.get(key)) ?? fallback;
}
