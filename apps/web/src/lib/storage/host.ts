// Nachrichtenschnittstelle des Storage-Workers (T-301) und Auswahl des Backends.
//
// Der Host ist reine Logik ohne Worker-Globals: worker.ts verdrahtet ihn mit postMessage, die Tests
// rufen ihn direkt auf. Fehler überqueren die Worker-Grenze als { name, message } und werden im Client
// wieder zu Fehlerobjekten (QuotaExceededError bleibt dabei erhalten).

import {
	QuotaExceededError,
	toStorageError,
	type BackendKind,
	type StorageBackend,
	type StorageEntry
} from './backend.ts';

/**
 * Über die Worker-Grenze gehen nur Bytes (ArrayBuffer, per Transfer), nie Blob oder File: WebKit klont
 * Blobs aus dem Netz und Dateien aus OPFS zwischen Seite und Worker unzuverlässig und lehnt Blobs
 * fremden Ursprungs in IndexedDB-Transaktionen teils mit "Error preparing Blob/File data" ab.
 */
export interface StoredBytes {
	data: ArrayBuffer;
	type: string;
}

export type StorageRequest =
	| { op: 'info' }
	| { op: 'write'; path: string; data: ArrayBuffer; type: string }
	| { op: 'read'; path: string; type?: string }
	| { op: 'remove'; path: string }
	| { op: 'list'; prefix: string }
	| { op: 'usage'; prefix: string }
	| { op: 'sweep'; prefix: string };

export interface StorageInfo {
	kind: BackendKind;
	/** Warum nicht OPFS gewählt wurde (nur bei kind 'idb'); ohne Pfade und Schlüssel. */
	fallbackReason: string | null;
}

export interface StorageResultMap {
	info: StorageInfo;
	write: number;
	read: StoredBytes | null;
	remove: number;
	list: StorageEntry[];
	usage: number;
	sweep: number;
}

export type StorageResult<R extends StorageRequest> = StorageResultMap[R['op']];

export interface SerializedError {
	name: string;
	message: string;
}

export type StorageEnvelope = { id: number; request: StorageRequest };
export type StorageReply =
	{ id: number; ok: true; value: unknown } | { id: number; ok: false; error: SerializedError };

/** Zu übertragende Puffer einer Anfrage (sie werden dabei im Absender leer). */
export function requestTransferables(request: StorageRequest): Transferable[] {
	return request.op === 'write' ? [request.data] : [];
}

/** Zu übertragende Puffer einer Antwort. */
export function replyTransferables(reply: StorageReply): Transferable[] {
	if (!reply.ok) return [];
	const value = reply.value as Partial<StoredBytes> | null;
	return value && value.data instanceof ArrayBuffer ? [value.data] : [];
}

export function serializeError(error: unknown): SerializedError {
	if (error instanceof Error) return { name: error.name, message: error.message };
	return { name: 'Error', message: String(error) };
}

export function deserializeError(error: SerializedError): Error {
	if (error.name === 'QuotaExceededError') return new QuotaExceededError(error.message);
	const result = new Error(error.message);
	result.name = error.name;
	return result;
}

export interface BackendFactories {
	/** Liefert das OPFS-Backend oder wirft, wenn OPFS fehlt oder nicht benutzbar ist. */
	opfs?: () => Promise<StorageBackend>;
	idb: () => Promise<StorageBackend> | StorageBackend;
}

const PROBE_DIR = '/v1/.probe';
const PROBE_SIZE = 128 * 1024;

/** Prüfbytes mit Muster, damit auch verschobene oder abgeschnittene Daten auffallen. */
function probeBytes(seed: number): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(PROBE_SIZE);
	for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + seed) & 0xff;
	return bytes;
}

async function probeFile(backend: StorageBackend, path: string, seed: number): Promise<void> {
	const bytes = probeBytes(seed);
	const written = await backend.write(
		path,
		new Blob([bytes], { type: 'application/octet-stream' })
	);
	if (written !== bytes.byteLength) throw new Error('Probe: Schreiben meldete falsche Größe');
	const back = await backend.read(path);
	if (!back || back.size !== bytes.byteLength)
		throw new Error('Probe: Lesen lieferte falsche Daten');
	const got = new Uint8Array(await back.arrayBuffer());
	for (let i = 0; i < bytes.length; i += 4099) {
		if (got[i] !== bytes[i]) throw new Error('Probe: Lesen lieferte andere Daten');
	}
}

/**
 * Wählt das Backend: zuerst OPFS, mit einer Probe, die dem echten Gebrauch gleicht (verschachtelte
 * Ordner wie bei Seiten, zwei Dateien gleichzeitig im selben Ordner, Größe eines kleinen Bildes, Daten
 * zurücklesen und vergleichen), damit auch ein Browser, der OPFS nur eingeschränkt kann, auf den
 * Rückfall wechselt. Jeder Fehler führt zu IndexedDB.
 */
export async function chooseBackend(
	factories: BackendFactories
): Promise<{ backend: StorageBackend; info: StorageInfo }> {
	if (factories.opfs) {
		try {
			const backend = await factories.opfs();
			try {
				await Promise.all([
					probeFile(backend, `${PROBE_DIR}/chapters/probe/p/0.bin`, 1),
					probeFile(backend, `${PROBE_DIR}/chapters/probe/p/1.bin`, 2)
				]);
			} finally {
				await backend.remove(PROBE_DIR).catch(() => undefined);
			}
			return { backend, info: { kind: 'opfs', fallbackReason: null } };
		} catch (error) {
			return {
				backend: await factories.idb(),
				info: {
					kind: 'idb',
					fallbackReason: error instanceof Error ? `${error.name}: ${error.message}` : 'OPFS fehlt'
				}
			};
		}
	}
	return {
		backend: await factories.idb(),
		info: { kind: 'idb', fallbackReason: 'OPFS nicht verfügbar' }
	};
}

export interface StorageHost {
	handle(request: StorageRequest): Promise<unknown>;
	/** Antwort zu einem Umschlag, fertig zum Versenden. */
	reply(envelope: StorageEnvelope): Promise<StorageReply>;
}

/** Der Host: wählt das Backend beim ersten Aufruf und leitet Anfragen weiter. */
export function createStorageHost(factories: BackendFactories): StorageHost {
	let ready: Promise<{ backend: StorageBackend; info: StorageInfo }> | undefined;
	const backend = () => (ready ??= chooseBackend(factories));

	async function handle(request: StorageRequest): Promise<unknown> {
		const { backend: b, info } = await backend();
		switch (request.op) {
			case 'info':
				return info;
			case 'write':
				try {
					return await b.write(request.path, new Blob([request.data], { type: request.type }));
				} catch (error) {
					throw toStorageError(error);
				}
			case 'read': {
				const blob = await b.read(request.path, request.type);
				if (!blob) return null;
				return { data: await blob.arrayBuffer(), type: blob.type } satisfies StoredBytes;
			}
			case 'remove':
				return b.remove(request.path);
			case 'list':
				return b.list(request.prefix);
			case 'usage':
				return b.usage(request.prefix);
			case 'sweep':
				return b.sweep(request.prefix);
		}
	}

	return {
		handle,
		async reply({ id, request }) {
			try {
				return { id, ok: true, value: await handle(request) };
			} catch (error) {
				return { id, ok: false, error: serializeError(error) };
			}
		}
	};
}
