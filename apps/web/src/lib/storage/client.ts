// Client der Dateiablage (T-301): typisierte Schnittstelle zum Storage-Worker.
//
//   const storage = getStorageClient();
//   await storage.write(pagePath(chapter, 0), blob);
//   const blob = await storage.read(pagePath(chapter, 0), 'image/png');
//
// Download-Engine, Seitenlader, Integritätsprüfung und Speicherverwaltung sprechen nur mit dieser
// Schnittstelle. Hinter ihr steckt je nach Umgebung der Worker (OPFS, Rückfall IndexedDB) oder, ohne
// Worker (Tests, alte Browser), ein Backend im selben Thread.

import type { BackendKind, StorageBackend, StorageEntry } from './backend.ts';
import {
	createStorageHost,
	deserializeError,
	requestTransferables,
	type StorageEnvelope,
	type StorageInfo,
	type StorageReply,
	type StorageRequest,
	type StoredBytes
} from './host.ts';
import { createIdbBackend } from './idb-backend.ts';

export { QuotaExceededError, isQuotaError } from './backend.ts';
export type { BackendKind, StorageEntry } from './backend.ts';
export type { StorageInfo } from './host.ts';

export interface StorageClient {
	/** Gewähltes Backend und, falls nicht OPFS, der Grund. */
	info(): Promise<StorageInfo>;
	/** Schreibt vollständig oder gar nicht; gibt die Größe zurück. Wirft QuotaExceededError. */
	write(path: string, data: Blob): Promise<number>;
	/** Der Inhalt oder null; `type` setzt den MIME-Typ des Ergebnisses. */
	read(path: string, type?: string): Promise<Blob | null>;
	/** Entfernt eine Datei oder alles unterhalb eines Pfades; gibt die Zahl entfernter Dateien zurück. */
	remove(pathOrPrefix: string): Promise<number>;
	list(prefix: string): Promise<StorageEntry[]>;
	/** Belegter Platz unterhalb des Präfixes in Byte. */
	usage(prefix: string): Promise<number>;
	/** Räumt Reste abgebrochener Schreibvorgänge auf. */
	sweep(prefix: string): Promise<number>;
	/** Beendet den Worker. */
	close(): void;
}

/** Was der Client vom Worker braucht (Worker und Test-Attrappen erfüllen es). */
export interface WorkerLike {
	postMessage(message: StorageEnvelope, transfer: Transferable[]): void;
	addEventListener(type: 'message', listener: (event: MessageEvent<StorageReply>) => void): void;
	addEventListener(type: 'error', listener: (event: ErrorEvent) => void): void;
	terminate(): void;
}

function clientOver(send: (request: StorageRequest) => Promise<unknown>, close: () => void) {
	const call = <T>(request: StorageRequest) => send(request) as Promise<T>;
	const client: StorageClient = {
		info: () => call<StorageInfo>({ op: 'info' }),
		// Nur Bytes überqueren die Worker-Grenze (siehe StoredBytes in host.ts), nie Blob oder File.
		write: async (path, data) =>
			call<number>({ op: 'write', path, data: await data.arrayBuffer(), type: data.type }),
		read: async (path, type) => {
			const stored = await call<StoredBytes | null>({ op: 'read', path, type });
			return stored ? new Blob([stored.data], { type: stored.type }) : null;
		},
		remove: (path) => call<number>({ op: 'remove', path }),
		list: (prefix) => call<StorageEntry[]>({ op: 'list', prefix }),
		usage: (prefix) => call<number>({ op: 'usage', prefix }),
		sweep: (prefix) => call<number>({ op: 'sweep', prefix }),
		close
	};
	return client;
}

/** Client über einen Worker mit der Schnittstelle aus host.ts. */
export function createWorkerStorageClient(worker: WorkerLike): StorageClient {
	let nextId = 1;
	const pending = new Map<number, { resolve(v: unknown): void; reject(e: unknown): void }>();

	worker.addEventListener('message', (event) => {
		const reply = event.data;
		const waiting = pending.get(reply.id);
		if (!waiting) return;
		pending.delete(reply.id);
		if (reply.ok) waiting.resolve(reply.value);
		else waiting.reject(deserializeError(reply.error));
	});
	worker.addEventListener('error', (event) => {
		const error = new Error(event.message || 'Storage-Worker ist ausgefallen');
		for (const waiting of pending.values()) waiting.reject(error);
		pending.clear();
	});

	return clientOver(
		(request) =>
			new Promise((resolve, reject) => {
				const id = nextId++;
				pending.set(id, { resolve, reject });
				worker.postMessage({ id, request }, requestTransferables(request));
			}),
		() => {
			for (const waiting of pending.values())
				waiting.reject(new Error('Storage-Client geschlossen'));
			pending.clear();
			worker.terminate();
		}
	);
}

/** Client ohne Worker, direkt auf einem Backend (Tests, Umgebungen ohne Worker). */
export function createDirectStorageClient(
	backend: StorageBackend | Promise<StorageBackend>,
	kind?: BackendKind
): StorageClient {
	const host = createStorageHost({
		idb: () => backend,
		opfs: undefined
	});
	return clientOver(
		async (request) => {
			const b = await backend;
			if (request.op === 'info')
				return { kind: kind ?? b.kind, fallbackReason: null } satisfies StorageInfo;
			return host.handle(request);
		},
		() => undefined
	);
}

let shared: StorageClient | undefined;

/** Der Speicher-Client der App (eine Instanz je Seite): Worker, sonst IndexedDB im Hauptthread. */
export function getStorageClient(): StorageClient {
	if (shared) return shared;
	if (typeof Worker === 'undefined') {
		shared = createDirectStorageClient(createIdbBackend());
	} else {
		const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
		shared = createWorkerStorageClient(worker);
	}
	return shared;
}

/** Ersetzt oder vergisst den gemeinsamen Client (Tests, "Alle Daten löschen"). */
export function setStorageClient(client: StorageClient | undefined): void {
	shared?.close();
	shared = client;
}
