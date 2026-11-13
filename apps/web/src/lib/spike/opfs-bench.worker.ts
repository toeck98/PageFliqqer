/// <reference lib="webworker" />
// Spike T-007: OPFS-Messung in einem Dedicated Worker (createSyncAccessHandle) mit
// Vergleichsmessung gegen Blobs in IndexedDB. Läuft nur im Spike, nicht in der App.

import type {
	BenchEvent,
	BenchRequest,
	BenchResult,
	PhaseResult,
	StoreResult,
	VerifyResult
} from './opfs-bench.types.ts';
import { fillPattern, fnv1a, mbPerSecond, summarize } from './stats.ts';

declare const self: DedicatedWorkerGlobalScope;

const DIR = 'spike-t007';
const MANIFEST = 'manifest.json';
const name = (i: number) => `f${String(i).padStart(5, '0')}.bin`;
const post = (e: BenchEvent) => self.postMessage(e);

const phase = (times: number[], totalMs: number, bytes: number): PhaseResult => ({
	totalMs,
	mbPerSecond: mbPerSecond(bytes, totalMs),
	perFileMs: summarize(times)
});

async function estimate() {
	const e = await navigator.storage.estimate();
	return { usage: e.usage ?? 0, quota: e.quota ?? 0 };
}

async function opfsDir(create: boolean): Promise<FileSystemDirectoryHandle> {
	const root = await navigator.storage.getDirectory();
	return root.getDirectoryHandle(DIR, { create });
}

async function writeSync(
	dir: FileSystemDirectoryHandle,
	file: string,
	data: Uint8Array
): Promise<void> {
	const h = await (await dir.getFileHandle(file, { create: true })).createSyncAccessHandle();
	try {
		h.truncate(0);
		h.write(data, { at: 0 });
		h.flush();
	} finally {
		h.close();
	}
}

async function readSync(dir: FileSystemDirectoryHandle, file: string): Promise<Uint8Array> {
	const h = await (await dir.getFileHandle(file)).createSyncAccessHandle();
	try {
		const out = new Uint8Array(h.getSize());
		h.read(out, { at: 0 });
		return out;
	} finally {
		h.close();
	}
}

async function runOpfs(files: number, size: number, keep: boolean): Promise<StoreResult> {
	const dir = await opfsDir(true);
	const buf = new Uint8Array(size);
	const sums: number[] = [];

	const w: number[] = [];
	let timed = 0;
	for (let i = 0; i < files; i++) {
		fillPattern(buf, i);
		sums.push(fnv1a(buf)); // Vorbereitung, nicht Teil der Zeit
		const a = performance.now();
		await writeSync(dir, name(i), buf);
		const d = performance.now() - a;
		w.push(d);
		timed += d;
		if (i % 20 === 0) post({ type: 'progress', phase: 'OPFS schreiben', done: i, total: files });
	}
	const write = phase(w, timed, files * size);
	await writeSync(dir, MANIFEST, new TextEncoder().encode(JSON.stringify({ files, size, sums })));

	const r: number[] = [];
	let mismatches = 0;
	timed = 0;
	for (let i = 0; i < files; i++) {
		const a = performance.now();
		const data = await readSync(dir, name(i));
		const d = performance.now() - a;
		r.push(d);
		timed += d;
		if (data.length !== size || fnv1a(data) !== sums[i]) mismatches++;
		if (i % 20 === 0) post({ type: 'progress', phase: 'OPFS lesen', done: i, total: files });
	}
	const read = phase(r, timed, files * size);

	let remove: PhaseResult | undefined;
	if (!keep) {
		const x: number[] = [];
		timed = 0;
		for (let i = 0; i < files; i++) {
			const a = performance.now();
			await dir.removeEntry(name(i));
			const d = performance.now() - a;
			x.push(d);
			timed += d;
		}
		await dir.removeEntry(MANIFEST);
		remove = phase(x, timed, files * size);
	}
	return { write, read, remove, mismatches };
}

// ---- Vergleich: Blobs in IndexedDB --------------------------------------------------------

function openDb(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const req = indexedDB.open('spike-t007', 1);
		req.onupgradeneeded = () => req.result.createObjectStore('b');
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}

const tx = <T>(
	db: IDBDatabase,
	mode: IDBTransactionMode,
	fn: (s: IDBObjectStore) => IDBRequest<T>
): Promise<T> =>
	new Promise((resolve, reject) => {
		const t = db.transaction('b', mode);
		const req = fn(t.objectStore('b'));
		t.oncomplete = () => resolve(req.result);
		t.onerror = () => reject(t.error);
		t.onabort = () => reject(t.error);
	});

async function runIdb(files: number, size: number): Promise<StoreResult> {
	const db = await openDb();
	try {
		const buf = new Uint8Array(size);
		const sums: number[] = [];
		const w: number[] = [];
		let timed = 0;
		for (let i = 0; i < files; i++) {
			fillPattern(buf, i);
			sums.push(fnv1a(buf));
			const blob = new Blob([buf]);
			const a = performance.now();
			await tx(db, 'readwrite', (s) => s.put(blob, i));
			const d = performance.now() - a;
			w.push(d);
			timed += d;
			if (i % 20 === 0)
				post({ type: 'progress', phase: 'IndexedDB schreiben', done: i, total: files });
		}
		const write = phase(w, timed, files * size);

		const r: number[] = [];
		let mismatches = 0;
		timed = 0;
		for (let i = 0; i < files; i++) {
			const a = performance.now();
			const blob = await tx<Blob>(db, 'readonly', (s) => s.get(i));
			const data = new Uint8Array(await blob.arrayBuffer());
			const d = performance.now() - a;
			r.push(d);
			timed += d;
			if (data.length !== size || fnv1a(data) !== sums[i]) mismatches++;
			if (i % 20 === 0) post({ type: 'progress', phase: 'IndexedDB lesen', done: i, total: files });
		}
		const read = phase(r, timed, files * size);

		const x: number[] = [];
		timed = 0;
		for (let i = 0; i < files; i++) {
			const a = performance.now();
			await tx(db, 'readwrite', (s) => s.delete(i));
			const d = performance.now() - a;
			x.push(d);
			timed += d;
		}
		return { write, read, remove: phase(x, timed, files * size), mismatches };
	} finally {
		db.close();
		indexedDB.deleteDatabase('spike-t007');
	}
}

// ---- Nachprüfung nach App-Neustart --------------------------------------------------------

async function verify(): Promise<VerifyResult> {
	let dir: FileSystemDirectoryHandle;
	try {
		dir = await opfsDir(false);
		const manifest = JSON.parse(new TextDecoder().decode(await readSync(dir, MANIFEST))) as {
			files: number;
			size: number;
			sums: number[];
		};
		let missing = 0;
		let mismatches = 0;
		for (let i = 0; i < manifest.files; i++) {
			try {
				const data = await readSync(dir, name(i));
				if (data.length !== manifest.size || fnv1a(data) !== manifest.sums[i]) mismatches++;
			} catch {
				missing++;
			}
			if (i % 50 === 0) post({ type: 'progress', phase: 'Prüfen', done: i, total: manifest.files });
		}
		return { found: true, files: manifest.files, sizeBytes: manifest.size, missing, mismatches };
	} catch {
		return { found: false, files: 0, sizeBytes: 0, missing: 0, mismatches: 0 };
	}
}

async function cleanup(): Promise<void> {
	const root = await navigator.storage.getDirectory();
	await root.removeEntry(DIR, { recursive: true }).catch(() => undefined);
	indexedDB.deleteDatabase('spike-t007');
}

self.onmessage = async (event: MessageEvent<BenchRequest>) => {
	const msg = event.data;
	try {
		if (msg.type === 'run') {
			const estimateBefore = await estimate().catch(() => null);
			const result: BenchResult = {
				files: msg.files,
				sizeBytes: msg.sizeBytes,
				kept: msg.keep,
				opfs: await runOpfs(msg.files, msg.sizeBytes, msg.keep),
				estimateBefore,
				estimateAfter: null
			};
			if (msg.compareIdb) {
				try {
					result.idb = await runIdb(msg.files, msg.sizeBytes);
				} catch (e) {
					result.idbError = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
				}
			}
			result.estimateAfter = await estimate().catch(() => null);
			post({ type: 'result', result });
		} else if (msg.type === 'verify') {
			post({ type: 'verified', result: await verify() });
		} else {
			await cleanup();
			post({ type: 'cleaned' });
		}
	} catch (e) {
		post({ type: 'error', message: e instanceof Error ? `${e.name}: ${e.message}` : String(e) });
	}
};
