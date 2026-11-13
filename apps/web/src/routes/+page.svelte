<script lang="ts">
	import { version } from '$app/env';
	import { appUpdate } from '#lib/pwa/update.svelte.ts';

	let online = $state(navigator.onLine);
	const standalone = $derived(
		matchMedia('(display-mode: standalone)').matches ||
			(navigator as Navigator & { standalone?: boolean }).standalone === true
	);

	$effect(() => {
		const on = () => (online = true);
		const off = () => (online = false);
		addEventListener('online', on);
		addEventListener('offline', off);
		return () => {
			removeEventListener('online', on);
			removeEventListener('offline', off);
		};
	});
</script>

<h1>PageFliqqer (Spike T-003)</h1>
<p>
	Leere App-Shell zur Prüfung des Offline-Starts. Diese Seiten sind Wegwerf-Code für die Spikes.
</p>

<table>
	<tbody>
		<tr><th>Build-Version</th><td><code>{version}</code></td></tr>
		<tr>
			<th>Service Worker steuert die Seite</th>
			<td class={appUpdate.controlled ? 'ok' : 'bad'}>{appUpdate.controlled ? 'ja' : 'nein'}</td>
		</tr>
		<tr><th>Aktiver Cache</th><td><code>{appUpdate.activeCache ?? '–'}</code></td></tr>
		<tr><th>Wartende neue Version</th><td>{appUpdate.waiting ? 'ja' : 'nein'}</td></tr>
		<tr>
			<th>Netz</th>
			<td class={online ? 'ok' : 'bad'}>{online ? 'online' : 'offline'}</td>
		</tr>
		<tr><th>Vollbild-Modus (Standalone)</th><td>{standalone ? 'ja' : 'nein'}</td></tr>
	</tbody>
</table>

<p><button onclick={() => appUpdate.check()}>Nach neuer Version suchen</button></p>
