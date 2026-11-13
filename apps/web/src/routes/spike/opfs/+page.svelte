<script lang="ts">
	import { onDestroy } from 'svelte';
	import type {
		BenchEvent,
		BenchRequest,
		BenchResult,
		VerifyResult
	} from '#lib/spike/opfs-bench.types.ts';
	import { stalls } from '#lib/spike/stats.ts';

	const RUNNING_FLAG = 'pf-t007-running';

	let files = $state(2000);
	let sizeMb = $state(1);
	let keep = $state(false);
	let compareIdb = $state(true);

	let running = $state(false);
	let progress = $state('');
	let result = $state<BenchResult | null>(null);
	let verified = $state<VerifyResult | null>(null);
	let blocking = $state<{ maxGapMs: number; over: number } | null>(null);
	let swProbe = $state<unknown>(null);
	let error = $state('');
	/** Der vorige Lauf wurde durch ein Neuladen der Seite beendet (z. B. Speicherdruck). */
	const interrupted = localStorage.getItem(RUNNING_FLAG) !== null;

	let worker: Worker | undefined;
	let beat: ReturnType<typeof setInterval> | undefined;
	let stamps: number[] = [];

	const text = $derived(JSON.stringify({ result, blocking, verified, swProbe }, null, 2));

	function send(msg: BenchRequest) {
		worker ??= new Worker(new URL('../../../lib/spike/opfs-bench.worker.ts', import.meta.url), {
			type: 'module'
		});
		worker.onmessage = (e: MessageEvent<BenchEvent>) => {
			const m = e.data;
			if (m.type === 'progress') progress = `${m.phase}: ${m.done} / ${m.total}`;
			else if (m.type === 'result') finish(() => (result = m.result));
			else if (m.type === 'verified') finish(() => (verified = m.result));
			else if (m.type === 'cleaned') finish(() => (progress = 'Aufgeräumt.'));
			else finish(() => (error = m.message));
		};
		worker.onerror = (e) => finish(() => (error = `Worker-Fehler: ${e.message}`));
		worker.postMessage(msg);
	}

	function begin() {
		running = true;
		error = '';
		localStorage.setItem(RUNNING_FLAG, new Date().toISOString());
		stamps = [];
		beat = setInterval(() => stamps.push(performance.now()), 20);
	}

	function finish(apply: () => void) {
		clearInterval(beat);
		if (stamps.length > 1) blocking = stalls(stamps, 100);
		localStorage.removeItem(RUNNING_FLAG);
		running = false;
		apply();
	}

	function run() {
		result = null;
		begin();
		send({ type: 'run', files, sizeBytes: Math.round(sizeMb * 1_000_000), keep, compareIdb });
	}

	function verify() {
		verified = null;
		begin();
		send({ type: 'verify' });
	}

	function cleanup() {
		begin();
		send({ type: 'cleanup' });
	}

	async function probeServiceWorker() {
		swProbe = 'läuft …';
		const reg = await navigator.serviceWorker.ready;
		const timeout = setTimeout(() => (swProbe = 'keine Antwort des Service Workers'), 15000);
		navigator.serviceWorker.addEventListener(
			'message',
			(e: MessageEvent<{ type?: string; result?: unknown }>) => {
				if (e.data?.type === 'OPFS_PROBE') {
					clearTimeout(timeout);
					swProbe = e.data.result;
				}
			},
			{ once: false }
		);
		(navigator.serviceWorker.controller ?? reg.active)?.postMessage({ type: 'PROBE_OPFS' });
	}

	async function copy() {
		try {
			await navigator.clipboard.writeText(text);
			progress = 'Kopiert.';
		} catch {
			progress = 'Kopieren nicht möglich; Text im Feld markieren.';
		}
	}

	onDestroy(() => {
		clearInterval(beat);
		worker?.terminate();
	});
</script>

<h1>Spike T-007: OPFS</h1>

{#if interrupted && !running}
	<p class="bad" role="alert">
		Der vorige Lauf wurde nicht abgeschlossen: die Seite wurde neu geladen (vermutlich
		Speicherdruck). Das ist ein Messwert für NFR-02, bitte im Protokoll notieren.
	</p>
{/if}

<p>
	<label>Dateien <input type="number" min="1" bind:value={files} disabled={running} /></label>
	<label
		>Größe in MB <input
			type="number"
			min="0.1"
			step="0.1"
			bind:value={sizeMb}
			disabled={running}
		/></label
	>
</p>
<p>
	<label
		><input type="checkbox" bind:checked={keep} disabled={running} /> Dateien behalten (für die Prüfung
		nach App-Neustart)</label
	><br />
	<label
		><input type="checkbox" bind:checked={compareIdb} disabled={running} /> Vergleich mit Blobs in IndexedDB</label
	>
</p>
<p>
	<button disabled={running} onclick={run}>Messung starten</button>
	<button disabled={running} onclick={verify}>Behaltene Dateien prüfen</button>
	<button disabled={running} onclick={cleanup}>Aufräumen</button>
	<button disabled={running} onclick={probeServiceWorker}>OPFS im Service Worker prüfen</button>
</p>

{#if progress}<p role="status">{progress}</p>{/if}
{#if error}<p class="bad" role="alert">{error}</p>{/if}

{#if blocking}
	<p>
		Hauptthread: größte Lücke {blocking.maxGapMs.toFixed(0)} ms, {blocking.over} Lücken über 100 ms.
	</p>
{/if}

<h2>Ergebnis (JSON)</h2>
<textarea readonly value={text}></textarea>
<p><button onclick={copy}>Kopieren</button></p>
