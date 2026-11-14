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

export type StorageRequest =
	| { op: 'info' }
	| { op: 'write'; path: string; data: Blob }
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
	read: Blob | null;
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

const PROBE_PATH = '/v1/.probe/probe.bin';

/**
 * Wählt das Backend: zuerst OPFS, mit einer Probe (schreiben, lesen, löschen), damit auch ein Browser,
 * der OPFS nur vorgibt, auf den Rückfall wechselt. Jeder Fehler führt zu IndexedDB.
 */
export async function chooseBackend(
	factories: BackendFactories
): Promise<{ backend: StorageBackend; info: StorageInfo }> {
	if (factories.opfs) {
		try {
			const backend = await factories.opfs();
			const sample = new Blob(['probe']);
			await backend.write(PROBE_PATH, sample);
			const back = await backend.read(PROBE_PATH);
			await backend.remove('/v1/.probe');
			if (!back || back.size !== sample.size)
				throw new Error('Probe: Lesen lieferte falsche Daten');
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
					return await b.write(request.path, request.data);
				} catch (error) {
					throw toStorageError(error);
				}
			case 'read':
				return b.read(request.path, request.type);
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
