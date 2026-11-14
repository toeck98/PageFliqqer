<script lang="ts">
	import { version } from '$app/env';
	import { resolve } from '$app/paths';
	import { online } from '#lib/app/online.svelte.ts';
	import { appUpdate } from '#lib/app/update.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
</script>

<svelte:head>
	<title>{m.diagnostics_title()} · {m.app_name()}</title>
</svelte:head>

<h1 class="text-2xl font-semibold">{m.diagnostics_title()}</h1>

<!-- Basisangaben; die vollständige Diagnose (Speicher, Log, Export) folgt in einer späteren Aufgabe (FR-702). -->
<dl class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
	<dt class="text-muted-foreground">{m.diag_app_version()}</dt>
	<dd><code>{version}</code></dd>
	<dt class="text-muted-foreground">{m.diag_service_worker()}</dt>
	<dd>
		{appUpdate.controlled ? m.diag_active() : m.diag_inactive()}{appUpdate.waiting
			? ` (${m.diag_update_waiting()})`
			: ''}
	</dd>
	<dt class="text-muted-foreground">{m.diag_cache()}</dt>
	<dd><code>{appUpdate.activeCache ?? '–'}</code></dd>
	<dt class="text-muted-foreground">{m.diag_network()}</dt>
	<dd>{online.online ? m.diag_online() : m.diag_offline()}</dd>
</dl>

<h2 class="text-lg font-semibold">{m.diag_spikes()}</h2>
<ul class="list-disc pl-6">
	<li><a href={resolve('/spike/platform')}>T-006</a></li>
	<li><a href={resolve('/spike/opfs')}>T-007</a></li>
</ul>
