// Alle lokalen Daten löschen (FR-703): IndexedDB 'reader', die Dateiablage (OPFS-Verzeichnis /v1 und
// die IndexedDB-Rückfallablage). Die Shell des Service Workers (Cache Storage) und Design/Sprache bleiben.

import Dexie from 'dexie';
import { DB_NAME, resetSharedDb } from './db.ts';
import { setStorageClient } from './client.ts';
import { deleteFilesDb } from './idb-backend.ts';
import { STORAGE_ROOT } from './opfs-paths.ts';
import { resetSharedRepos } from './repos/index.ts';

/** Wurzelverzeichnis der App in OPFS (plan.yaml: data_model.opfs_layout). */
export const OPFS_ROOT = STORAGE_ROOT;

export async function deleteOpfsData(): Promise<void> {
	if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return;
	const root = await navigator.storage.getDirectory();
	try {
		await root.removeEntry(OPFS_ROOT, { recursive: true });
	} catch (error) {
		// Nichts gespeichert: gibt es nichts zu löschen.
		if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error;
	}
}

export async function deleteAllLocalData(): Promise<void> {
	resetSharedRepos();
	resetSharedDb();
	// Den Worker beenden, bevor seine Dateien verschwinden.
	setStorageClient(undefined);
	await Dexie.delete(DB_NAME);
	await deleteFilesDb();
	await deleteOpfsData();
}
