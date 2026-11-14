/// <reference lib="webworker" />
// Dedicated Worker der Dateiablage (T-301): OPFS mit createSyncAccessHandle, Rückfall IndexedDB.
// Die Logik steckt in host.ts, opfs-backend.ts und idb-backend.ts; hier ist nur die Verdrahtung.

import { createIdbBackend } from './idb-backend.ts';
import { createStorageHost, replyTransferables, type StorageEnvelope } from './host.ts';
import { createOpfsBackend, type DirectoryHandleLike } from './opfs-backend.ts';

declare const self: DedicatedWorkerGlobalScope;

const host = createStorageHost({
	opfs: async () => {
		if (typeof navigator.storage?.getDirectory !== 'function') {
			throw new Error('navigator.storage.getDirectory fehlt');
		}
		const root = await navigator.storage.getDirectory();
		// Die DOM-Typen kennen entries() und createSyncAccessHandle je nach lib nur teilweise.
		return createOpfsBackend(root as unknown as DirectoryHandleLike);
	},
	idb: () => createIdbBackend()
});

self.onmessage = (event: MessageEvent<StorageEnvelope>) => {
	void host.reply(event.data).then((reply) => self.postMessage(reply, replyTransferables(reply)));
};
