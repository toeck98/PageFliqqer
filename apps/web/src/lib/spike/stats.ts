// Kleine Hilfen für die Messungen der Spikes T-006 und T-007.

export interface Summary {
	count: number;
	min: number;
	median: number;
	p95: number;
	max: number;
	mean: number;
}

/** Kennzahlen einer Messreihe (Werte in beliebiger Einheit). Leere Reihe ergibt lauter Nullen. */
export function summarize(values: readonly number[]): Summary {
	if (values.length === 0) return { count: 0, min: 0, median: 0, p95: 0, max: 0, mean: 0 };
	const sorted = [...values].sort((a, b) => a - b);
	const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
	const sum = sorted.reduce((a, b) => a + b, 0);
	return {
		count: sorted.length,
		min: sorted[0] ?? 0,
		median: at(0.5),
		p95: at(0.95),
		max: sorted[sorted.length - 1] ?? 0,
		mean: sum / sorted.length
	};
}

/** Durchsatz in MB/s (1 MB = 1.000.000 Byte). */
export function mbPerSecond(bytes: number, ms: number): number {
	return ms > 0 ? bytes / 1_000_000 / (ms / 1000) : 0;
}

export function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes)) return '–';
	const units = ['B', 'KB', 'MB', 'GB', 'TB'];
	let v = Math.abs(bytes);
	let i = 0;
	while (v >= 1000 && i < units.length - 1) {
		v /= 1000;
		i++;
	}
	return `${bytes < 0 ? '-' : ''}${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

/** Größte Lücke zwischen aufeinanderfolgenden Zeitpunkten und Anzahl der Lücken über der Schwelle. */
export function stalls(
	timestamps: readonly number[],
	thresholdMs: number
): { maxGapMs: number; over: number } {
	let maxGapMs = 0;
	let over = 0;
	for (let i = 1; i < timestamps.length; i++) {
		const gap = (timestamps[i] ?? 0) - (timestamps[i - 1] ?? 0);
		if (gap > maxGapMs) maxGapMs = gap;
		if (gap > thresholdMs) over++;
	}
	return { maxGapMs, over };
}

/** Deterministische Prüfsumme (FNV-1a, 32 Bit) über die Bytes eines Puffers. */
export function fnv1a(bytes: Uint8Array): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < bytes.length; i++) {
		h ^= bytes[i] ?? 0;
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}

/** Füllt einen Puffer reproduzierbar aus einem Startwert (xorshift32), damit Dateien prüfbar sind. */
export function fillPattern(buf: Uint8Array, seed: number): void {
	let x = (seed ^ 0x9e3779b9) >>> 0 || 1;
	for (let i = 0; i < buf.length; i++) {
		x ^= x << 13;
		x >>>= 0;
		x ^= x >>> 17;
		x ^= x << 5;
		x >>>= 0;
		buf[i] = x & 0xff;
	}
}
