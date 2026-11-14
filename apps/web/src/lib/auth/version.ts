// Versionsprüfung der Kavita-Version (FR-102). Reine Funktionen.

/** Mindestversion laut FR-102 und plan.yaml (stack.infrastructure: Kavita >= 0.9.1). */
export const MIN_KAVITA_VERSION = '0.9.1';

/** "0.9.1.4" -> [0, 9, 1, 4]; null bei unlesbarer Eingabe. Nachgestellte Zusätze ("-beta") werden ignoriert. */
export function parseVersion(version: string | null | undefined): number[] | null {
	if (!version) return null;
	const match = /^v?(\d+(?:\.\d+)*)/.exec(version.trim());
	if (!match?.[1]) return null;
	return match[1].split('.').map(Number);
}

/** -1, 0 oder 1; fehlende Teile zählen als 0 ("0.9.1" = "0.9.1.0"). */
export function compareVersions(a: number[], b: number[]): -1 | 0 | 1 {
	const length = Math.max(a.length, b.length);
	for (let i = 0; i < length; i++) {
		const x = a[i] ?? 0;
		const y = b[i] ?? 0;
		if (x !== y) return x < y ? -1 : 1;
	}
	return 0;
}

/**
 * Erfüllt die Version die Mindestversion? Eine unlesbare oder fehlende Version gilt als erfüllt: Die App
 * soll nicht wegen eines unerwarteten Formats aussperren; der Hinweis erscheint nur bei belegbar alten Versionen.
 */
export function meetsMinimum(
	version: string | null | undefined,
	minimum: string = MIN_KAVITA_VERSION
): boolean {
	const parsed = parseVersion(version);
	const min = parseVersion(minimum);
	if (!parsed || !min) return true;
	return compareVersions(parsed, min) >= 0;
}
