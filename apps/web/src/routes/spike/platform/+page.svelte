<script lang="ts">
	import {
		collectReport,
		readMarkers,
		writeMarkers,
		type PlatformReport
	} from '#lib/spike/platform.ts';

	let report = $state<PlatformReport | null>(null);
	let ipadOs = $state('');
	let notes = $state('');
	let busy = $state(false);
	let status = $state('');

	const text = $derived(
		JSON.stringify({ ipadOsVersion: ipadOs || null, notes: notes || null, ...report }, null, 2)
	);

	async function run(persist: boolean, wake: boolean) {
		busy = true;
		status = '';
		try {
			report = await collectReport(persist, wake);
		} catch (e) {
			status = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}

	async function mark() {
		try {
			status = `Marker geschrieben: ${await writeMarkers()}`;
			if (report) report = { ...report, markers: await readMarkers() };
		} catch (e) {
			status = `Marker fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`;
		}
	}

	async function copy() {
		try {
			await navigator.clipboard.writeText(text);
			status = 'In die Zwischenablage kopiert.';
		} catch {
			status = 'Kopieren nicht möglich; Text im Feld markieren und kopieren.';
		}
	}

	async function share() {
		try {
			await navigator.share({ title: 'T-006 Messwerte', text });
		} catch {
			status = 'Teilen abgebrochen oder nicht verfügbar.';
		}
	}
</script>

<h1>Spike T-006: Plattform</h1>
<p>
	Ablauf: (1) <strong>Messen</strong>, (2) <strong>Marker schreiben</strong> (einmalig), (3) später
	und nach dem Löschen der Safari-Websitedaten erneut <strong>Messen</strong> und die Marker
	vergleichen. Das Ergebnis als Text in <code>docs/spikes/T-006-ipad-plattform.md</code> übertragen.
</p>

<p>
	<label
		>iPadOS-Version (Einstellungen › Allgemein › Info):
		<input bind:value={ipadOs} placeholder="z. B. 18.x" />
	</label>
</p>

<p>
	<button disabled={busy} onclick={() => run(false, false)}>Messen</button>
	<button disabled={busy} onclick={() => run(true, false)}>Messen + persist() anfordern</button>
	<button disabled={busy} onclick={() => run(false, true)}>Messen + Wake Lock</button>
	<button disabled={busy} onclick={mark}>Marker schreiben</button>
</p>

{#if status}<p role="status">{status}</p>{/if}

{#if report}
	<table>
		<tbody>
			<tr
				><th>Standalone (navigator.standalone)</th><td
					>{String(report.standalone.navigatorStandalone)}</td
				></tr
			>
			<tr
				><th>Standalone (display-mode)</th><td>{String(report.standalone.displayModeStandalone)}</td
				></tr
			>
			<tr
				><th>persisted() vorher / nachher</th><td
					>{String(report.storage.persistedBefore)} / {String(report.storage.persistedAfter)}</td
				></tr
			>
			<tr><th>persist() Ergebnis</th><td>{String(report.storage.persistResult)}</td></tr>
			<tr>
				<th>estimate()</th>
				<td
					>{report.storage.estimate
						? `${report.storage.estimate.usage} von ${report.storage.estimate.quota} Byte`
						: '–'}</td
				>
			</tr>
			<tr><th>Wake Lock</th><td>{report.wakeLock.result}</td></tr>
			<tr>
				<th>Marker</th>
				<td>
					seit {report.markers.createdAt ?? '–'}; localStorage {report.markers.localStorage
						? 'da'
						: 'weg'}, IndexedDB {report.markers.indexedDB ? 'da' : 'weg'}, Cache {report.markers
						.cacheStorage
						? 'da'
						: 'weg'}, OPFS {report.markers.opfs ? 'da' : 'weg'}
				</td>
			</tr>
		</tbody>
	</table>
{/if}

<h2>Notizen</h2>
<textarea bind:value={notes} placeholder="Beobachtungen, z. B. Start im Standalone-Modus, EU-Region"
></textarea>

<h2>Bericht</h2>
<textarea readonly value={text}></textarea>
<p>
	<button onclick={copy}>Kopieren</button>
	<button onclick={share}>Teilen …</button>
</p>
