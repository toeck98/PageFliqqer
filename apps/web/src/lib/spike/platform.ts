// Spike T-006: Messungen zu Installation, Speicher und Standalone-Verhalten auf dem Zielgerät.
// Alle Funktionen liefern Rohdaten; die Bewertung steht im Protokoll docs/spikes/T-006-ipad-plattform.md.

export interface PlatformReport {
	takenAt: string;
	userAgent: string;
	standalone: { navigatorStandalone: boolean | null; displayModeStandalone: boolean };
	screen: { width: number; height: number; dpr: number };
	storage: {
		persistApi: boolean;
		persistedBefore: boolean | null;
		persistResult: boolean | null;
		persistedAfter: boolean | null;
		estimate: { usage: number; quota: number } | null;
		error?: string;
	};
	wakeLock: { api: boolean; result: string };
	apis: Record<string, boolean>;
	markers: MarkerState;
}

const errMsg = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));

export async function collectReport(
	requestPersist: boolean,
	requestWakeLock: boolean
): Promise<PlatformReport> {
	const nav = navigator as Navigator & { standalone?: boolean };
	const storage: PlatformReport['storage'] = {
		persistApi: typeof navigator.storage?.persist === 'function',
		persistedBefore: null,
		persistResult: null,
		persistedAfter: null,
		estimate: null
	};
	try {
		storage.persistedBefore = (await navigator.storage?.persisted?.()) ?? null;
		if (requestPersist) storage.persistResult = (await navigator.storage?.persist?.()) ?? null;
		storage.persistedAfter = (await navigator.storage?.persisted?.()) ?? null;
		const e = await navigator.storage?.estimate?.();
		if (e) storage.estimate = { usage: e.usage ?? 0, quota: e.quota ?? 0 };
	} catch (e) {
		storage.error = errMsg(e);
	}

	const wakeLock: PlatformReport['wakeLock'] = {
		api: 'wakeLock' in navigator,
		result: 'nicht angefordert'
	};
	if (!wakeLock.api) wakeLock.result = 'API fehlt';
	else if (requestWakeLock) {
		try {
			const lock = await navigator.wakeLock.request('screen');
			wakeLock.result = `gewährt (released=${lock.released})`;
			await lock.release();
		} catch (e) {
			wakeLock.result = `abgelehnt: ${errMsg(e)}`;
		}
	}

	return {
		takenAt: new Date().toISOString(),
		userAgent: navigator.userAgent,
		standalone: {
			navigatorStandalone: typeof nav.standalone === 'boolean' ? nav.standalone : null,
			displayModeStandalone: matchMedia('(display-mode: standalone)').matches
		},
		screen: { width: screen.width, height: screen.height, dpr: devicePixelRatio },
		storage,
		wakeLock,
		apis: {
			serviceWorker: 'serviceWorker' in navigator,
			cacheStorage: typeof caches !== 'undefined',
			indexedDB: typeof indexedDB !== 'undefined',
			opfsGetDirectory: typeof navigator.storage?.getDirectory === 'function',
			worker: typeof Worker !== 'undefined',
			share: typeof navigator.share === 'function',
			clipboardWrite: typeof navigator.clipboard?.writeText === 'function'
		},
		markers: await readMarkers()
	};
}

// ---- Marker für die Langzeit- und Löschprüfung --------------------------------------------
// Beim ersten Öffnen werden Marker in vier Speicherarten abgelegt. Bei jedem späteren Öffnen
// zeigt readMarkers(), welche noch vorhanden sind (nach 7 Tagen, nach Löschen der Websitedaten).

export interface MarkerState {
	createdAt: string | null;
	localStorage: boolean;
	indexedDB: boolean;
	cacheStorage: boolean;
	opfs: boolean;
}

const MARKER = 'pf-spike-marker';

function idb(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const req = indexedDB.open('pf-spike-t006', 1);
		req.onupgradeneeded = () => req.result.createObjectStore('kv');
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}

async function idbGet(): Promise<string | null> {
	const db = await idb();
	try {
		return await new Promise((resolve, reject) => {
			const r = db.transaction('kv').objectStore('kv').get(MARKER);
			r.onsuccess = () => resolve((r.result as string | undefined) ?? null);
			r.onerror = () => reject(r.error);
		});
	} finally {
		db.close();
	}
}

async function idbPut(value: string): Promise<void> {
	const db = await idb();
	try {
		await new Promise<void>((resolve, reject) => {
			const tx = db.transaction('kv', 'readwrite');
			tx.objectStore('kv').put(value, MARKER);
			tx.oncomplete = () => resolve();
			tx.onerror = () => reject(tx.error);
		});
	} finally {
		db.close();
	}
}

export async function writeMarkers(): Promise<string> {
	const stamp = new Date().toISOString();
	localStorage.setItem(MARKER, stamp);
	await idbPut(stamp);
	const cache = await caches.open(MARKER);
	await cache.put('/__marker', new Response(stamp));
	const root = await navigator.storage.getDirectory();
	const file = await root.getFileHandle(`${MARKER}.txt`, { create: true });
	const writable = await (
		file as unknown as {
			createWritable(): Promise<{ write(s: string): Promise<void>; close(): Promise<void> }>;
		}
	).createWritable();
	await writable.write(stamp);
	await writable.close();
	return stamp;
}

export async function readMarkers(): Promise<MarkerState> {
	const safe = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
		try {
			return await fn();
		} catch {
			return fallback;
		}
	};
	const ls = localStorage.getItem(MARKER);
	return {
		createdAt: ls,
		localStorage: ls !== null,
		indexedDB: await safe(async () => (await idbGet()) !== null, false),
		cacheStorage: await safe(async () => await caches.has(MARKER), false),
		opfs: await safe(async () => {
			const root = await navigator.storage.getDirectory();
			await root.getFileHandle(`${MARKER}.txt`);
			return true;
		}, false)
	};
}
