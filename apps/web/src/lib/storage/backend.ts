// Schnittstelle der Dateiablage (T-301): Binärdaten unter Pfaden (opfs-paths.ts).
//
// Zwei Implementierungen stehen hinter derselben Schnittstelle: OPFS (opfs-backend.ts, nur im Dedicated
// Worker) und IndexedDB (idb-backend.ts, Rückfall). Die Tests laufen gegen beide.

export type BackendKind = 'opfs' | 'idb';

export interface StorageEntry {
	/** Absoluter Pfad, z. B. "/v1/chapters/kavita_101/p/0.bin". */
	path: string;
	bytes: number;
}

export interface StorageBackend {
	readonly kind: BackendKind;
	/**
	 * Schreibt eine Datei vollständig oder gar nicht: Ein abgebrochener oder fehlgeschlagener Vorgang
	 * hinterlässt keine als gültig geltende unvollständige Datei. Eine vorher vorhandene Datei bleibt
	 * unverändert (IndexedDB) oder gilt nicht mehr (OPFS); nie ist sie halb überschrieben lesbar.
	 * Gibt die Größe in Byte zurück. Wirft QuotaExceededError bei Speicherknappheit.
	 */
	write(path: string, data: Blob): Promise<number>;
	/** Der Inhalt oder null, wenn es die Datei nicht (oder nur unvollständig) gibt. */
	read(path: string, type?: string): Promise<Blob | null>;
	/** Entfernt eine Datei oder alles unterhalb eines Pfades; gibt die Zahl entfernter Dateien zurück. */
	remove(pathOrPrefix: string): Promise<number>;
	/** Alle gültigen Dateien unterhalb des Präfixes, nach Pfad sortiert. */
	list(prefix: string): Promise<StorageEntry[]>;
	/** Summe der Größen aller gültigen Dateien unterhalb des Präfixes. */
	usage(prefix: string): Promise<number>;
	/**
	 * Entfernt Reste abgebrochener Schreibvorgänge unterhalb des Präfixes (Datei ohne Marke);
	 * gibt ihre Zahl zurück. Gültige Dateien bleiben.
	 */
	sweep(prefix: string): Promise<number>;
}

/** Speicherknappheit beim Schreiben (OPFS und IndexedDB melden sie unterschiedlich). */
export class QuotaExceededError extends Error {
	constructor(message = 'Der Speicher ist voll') {
		super(message);
		this.name = 'QuotaExceededError';
	}
}

/** Erkennt die Fehlerformen der Browser für "Speicher voll". */
export function isQuotaError(error: unknown): boolean {
	if (error instanceof QuotaExceededError) return true;
	if (typeof error !== 'object' || error === null) return false;
	const e = error as { name?: unknown; inner?: unknown; code?: unknown };
	if (typeof e.name === 'string' && /QuotaExceeded/i.test(e.name)) return true;
	// DOMException.QUOTA_EXCEEDED_ERR
	if (e.code === 22) return true;
	return e.inner !== undefined && e.inner !== error && isQuotaError(e.inner);
}

/** Übersetzt beliebige Schreibfehler: Speicherknappheit wird zu QuotaExceededError, der Rest bleibt. */
export function toStorageError(error: unknown): unknown {
	return isQuotaError(error) && !(error instanceof QuotaExceededError)
		? new QuotaExceededError()
		: error;
}
