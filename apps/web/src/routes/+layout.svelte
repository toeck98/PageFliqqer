<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { dev, version } from '$app/env';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { i18n } from '#lib/app/i18n.svelte.ts';
	import { appLogger, installErrorCapture } from '#lib/app/log.ts';
	import { online } from '#lib/app/online.svelte.ts';
	import { theme } from '#lib/app/theme.svelte.ts';
	import { appUpdate } from '#lib/app/update.svelte.ts';
	import { session } from '#lib/auth/session.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import { translateService } from '#lib/translate/service.svelte.ts';
	import UpdateBanner from '#lib/ui/UpdateBanner.svelte';
	import './layout.css';

	let { children } = $props();

	// Die App ist eine reine Client-App (ssr = false): Der Browser steht beim Erzeugen schon bereit.
	online.init();
	theme.init();
	i18n.init();

	onMount(() => {
		void appUpdate.init();
		// Unbehandelte Fehler landen im Protokoll der Diagnose-Seite (T-605); der Key wird dabei geschwärzt.
		const logger = appLogger(getRepos(), dev);
		void logger.info('app', 'start', { version });
		return installErrorCapture(window, logger);
	});

	// Übersetzungsdienst beim Start abfragen (T-704, FR-801): nur mit Key und Netz, ein Aufruf an den eigenen
	// Ursprung. Ist der Dienst nicht eingerichtet (404), bleibt die Funktion unsichtbar (NFR-09).
	$effect(() => {
		if (session.hasKey && online.browserOnline) {
			void translateService.loadPrefs();
			void translateService.probe();
		}
	});

	// Lehnt der Server den Key ab (401), geht es zur Einrichtung; lokale Daten bleiben erhalten.
	$effect(() => {
		if (session.rejected && page.url.pathname !== resolve('/setup')) {
			void goto(resolve('/setup'));
		}
	});
</script>

<svelte:head>
	<title>{m.app_name()}</title>
</svelte:head>

<!-- Safe-Area-Abstände für den Standalone-Modus (Notch, Home-Indikator). -->
<div
	class="min-h-dvh pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]"
>
	<a
		href="#main"
		class="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:rounded-lg focus:bg-card focus:p-3"
	>
		{m.skip_to_content()}
	</a>
	<UpdateBanner />
	<!-- Ein Sprachwechsel baut den Baum neu auf, damit alle Texte sofort die neue Sprache zeigen. -->
	{#key i18n.locale}
		{@render children()}
	{/key}
</div>
