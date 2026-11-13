// Spike T-007: Prüft, was im Service Worker mit OPFS möglich ist. Jede Fähigkeit wird einzeln
// ausprobiert und das Ergebnis (nicht nur Ja/Nein, sondern auch die Fehlermeldung) zurückgegeben.

export interface OpfsProbeResult {
	getDirectory: Step;
	createFile: Step;
	createWritable: Step;
	createSyncAccessHandle: Step;
	readBack: Step;
	cleanup: Step;
}

type Step = { ok: boolean; detail?: string };

const message = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));

async function step<T>(fn: () => Promise<T>): Promise<[Step, T | undefined]> {
	try {
		return [{ ok: true }, await fn()];
	} catch (e) {
		return [{ ok: false, detail: message(e) }, undefined];
	}
}

export async function probeOpfs(): Promise<OpfsProbeResult> {
	const skipped: Step = { ok: false, detail: 'übersprungen' };
	const result: OpfsProbeResult = {
		getDirectory: skipped,
		createFile: skipped,
		createWritable: skipped,
		createSyncAccessHandle: skipped,
		readBack: skipped,
		cleanup: skipped
	};

	if (typeof navigator.storage?.getDirectory !== 'function') {
		result.getDirectory = {
			ok: false,
			detail: 'navigator.storage.getDirectory fehlt im Service Worker'
		};
		return result;
	}
	const [rootStep, root] = await step(() => navigator.storage.getDirectory());
	result.getDirectory = rootStep;
	if (!root) return result;

	const [fileStep, file] = await step(() => root.getFileHandle('sw-probe.bin', { create: true }));
	result.createFile = fileStep;
	if (!file) return result;

	// createWritable ist asynchron und nicht auf Dedicated Workers beschränkt.
	const writable = (
		file as unknown as {
			createWritable?: () => Promise<
				WritableStream & { write(d: BufferSource): Promise<void>; close(): Promise<void> }
			>;
		}
	).createWritable;
	if (typeof writable === 'function') {
		const [s] = await step(async () => {
			const w = await writable.call(file);
			await w.write(new Uint8Array([1, 2, 3, 4]));
			await w.close();
		});
		result.createWritable = s;
	} else {
		result.createWritable = { ok: false, detail: 'createWritable nicht vorhanden' };
	}

	// createSyncAccessHandle ist laut Spezifikation nur in Dedicated Workers verfügbar.
	const syncOpen = (
		file as unknown as { createSyncAccessHandle?: () => Promise<{ close(): void }> }
	).createSyncAccessHandle;
	if (typeof syncOpen === 'function') {
		const [s] = await step(async () => {
			const h = await syncOpen.call(file);
			h.close();
		});
		result.createSyncAccessHandle = s;
	} else {
		result.createSyncAccessHandle = { ok: false, detail: 'createSyncAccessHandle nicht vorhanden' };
	}

	const [readStep, bytes] = await step(
		async () => new Uint8Array(await (await file.getFile()).arrayBuffer())
	);
	result.readBack = readStep.ok
		? { ok: true, detail: `${bytes?.length ?? 0} Byte gelesen` }
		: readStep;

	result.cleanup = (await step(() => root.removeEntry('sw-probe.bin')))[0];
	return result;
}
