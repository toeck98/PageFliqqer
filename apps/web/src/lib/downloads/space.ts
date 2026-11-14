// Freier Speicher laut navigator.storage.estimate() (FR-308, T-303, T-313).
//
// Die Zahlen sind Schätzungen des Browsers (Safari rundet und begrenzt sie bewusst); sie dienen der
// Warnung vor dem Start, nicht als Garantie. Ohne die Funktion ist der freie Platz "unbekannt" (null),
// und die Oberfläche warnt dann nicht.

export interface StorageEstimateLike {
	usage?: number;
	quota?: number;
}

export interface StorageSpace {
	usage: number;
	quota: number;
	free: number;
}

/** Belegung, Kontingent und freier Platz; null, wenn der Browser nichts meldet. */
export async function readStorageSpace(
	estimate: (() => Promise<StorageEstimateLike>) | undefined = defaultEstimate()
): Promise<StorageSpace | null> {
	if (!estimate) return null;
	try {
		const { usage = 0, quota = 0 } = await estimate();
		if (!Number.isFinite(quota) || quota <= 0) return null;
		return { usage, quota, free: Math.max(0, quota - usage) };
	} catch {
		return null;
	}
}

export async function freeStorageBytes(
	estimate?: () => Promise<StorageEstimateLike>
): Promise<number | null> {
	return (await readStorageSpace(estimate))?.free ?? null;
}

function defaultEstimate(): (() => Promise<StorageEstimateLike>) | undefined {
	if (typeof navigator === 'undefined' || typeof navigator.storage?.estimate !== 'function') {
		return undefined;
	}
	return () => navigator.storage.estimate();
}

/** "1,5 GB", "320 MB" (Anzeige); dezimale Einheiten wie in iPadOS: 1 GB = 1000 MB. */
export function formatBytes(bytes: number, locale?: string): string {
	const units = ['B', 'kB', 'MB', 'GB', 'TB'];
	let value = Math.max(0, bytes);
	let unit = 0;
	while (value >= 1000 && unit < units.length - 1) {
		value /= 1000;
		unit++;
	}
	const digits = unit === 0 || value >= 100 ? 0 : 1;
	return `${new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value)} ${units[unit]}`;
}
