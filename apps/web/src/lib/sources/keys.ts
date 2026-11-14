// Schlüsselkonvention (plan.yaml: architecture.data_model.key_convention, D-20, T-113).
//
// Jede Kennung, die Inhalte bezeichnet (Bibliothek, Serie, Band, Kapitel und alles, was daran hängt),
// ist eine Zeichenkette der Form <Quelle>:<Kennung der Quelle>, z. B. "kavita:1234". Dadurch
// kollidieren Kennungen verschiedener Quellen nie. Die Funktionen sind rein und ohne Abhängigkeiten.

/** Kennung eines Inhalts: "<Quelle>:<Kennung der Quelle>". */
export type ContentKey = string;

/** Quellenkennung: Kleinbuchstaben, Ziffern und Bindestrich; beginnt mit einem Buchstaben. */
const SOURCE_ID = /^[a-z][a-z0-9-]*$/;

export function isValidSourceId(sourceId: string): boolean {
	return SOURCE_ID.test(sourceId);
}

/** Baut einen Schlüssel. Wirft bei ungültiger Quellenkennung oder leerer Kennung. */
export function makeKey(sourceId: string, localId: string | number): ContentKey {
	if (!isValidSourceId(sourceId)) {
		throw new Error(`Ungültige Quellenkennung: "${sourceId}"`);
	}
	const local = String(localId);
	if (local === '') throw new Error('Leere Kennung der Quelle');
	return `${sourceId}:${local}`;
}

export interface ParsedKey {
	sourceId: string;
	localId: string;
}

/** Zerlegt einen Schlüssel am ersten Doppelpunkt; die Kennung der Quelle darf selbst Doppelpunkte enthalten. */
export function parseKey(key: ContentKey): ParsedKey {
	const index = key.indexOf(':');
	if (index <= 0 || index === key.length - 1) {
		throw new Error(`Kein gültiger Schlüssel: "${key}"`);
	}
	const sourceId = key.slice(0, index);
	if (!isValidSourceId(sourceId)) throw new Error(`Kein gültiger Schlüssel: "${key}"`);
	return { sourceId, localId: key.slice(index + 1) };
}

export function isContentKey(value: unknown): value is ContentKey {
	if (typeof value !== 'string') return false;
	try {
		parseKey(value);
		return true;
	} catch {
		return false;
	}
}

export function sourceOf(key: ContentKey): string {
	return parseKey(key).sourceId;
}

/** Kennung innerhalb der Quelle. */
export function localIdOf(key: ContentKey): string {
	return parseKey(key).localId;
}

/**
 * Pfadsegment für OPFS: der Doppelpunkt wird durch "_" ersetzt (Quellenkennungen enthalten keinen
 * Unterstrich, die Umkehrung ist daher eindeutig). Zeichen außerhalb von [A-Za-z0-9._-] in der
 * Kennung der Quelle werden prozentkodiert, damit nie ein Pfadtrenner entsteht.
 */
export function opfsSegment(key: ContentKey): string {
	const { sourceId, localId } = parseKey(key);
	const safe = localId.replace(/[^A-Za-z0-9._-]/g, (c) =>
		[...new TextEncoder().encode(c)]
			.map((b) => `%${b.toString(16).toUpperCase().padStart(2, '0')}`)
			.join('')
	);
	// "." und ".." wären Pfadbestandteile.
	const local = /^\.+$/.test(safe) ? safe.replace(/\./g, '%2E') : safe;
	return `${sourceId}_${local}`;
}

/** Umkehrung von opfsSegment. */
export function keyFromOpfsSegment(segment: string): ContentKey {
	const index = segment.indexOf('_');
	if (index <= 0) throw new Error(`Kein gültiges Pfadsegment: "${segment}"`);
	return makeKey(segment.slice(0, index), decodeURIComponent(segment.slice(index + 1)));
}

/** Sortierbare, stabile Zahl aus der Kennung, falls sie numerisch ist (z. B. Kavita); sonst NaN. */
export function numericLocalId(key: ContentKey): number {
	const local = localIdOf(key);
	return /^\d+$/.test(local) ? Number(local) : Number.NaN;
}
