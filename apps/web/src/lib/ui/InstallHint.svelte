<script lang="ts">
	import { detectStandalone, showInstallHint } from '#lib/app/install.ts';
	import { PREF_KEYS, readPref, writePref } from '#lib/app/local-prefs.ts';
	import { m } from '#lib/paraglide/messages.js';
	import Button from './Button.svelte';
	import Notice from './Notice.svelte';

	// Nur im Browser-Tab (FR-108); als installierte App oder nach dem Ausblenden erscheint nichts.
	let dismissed = $state(readPref(PREF_KEYS.installHintDismissed) === '1');
	const standalone = detectStandalone();

	function dismiss() {
		dismissed = true;
		writePref(PREF_KEYS.installHintDismissed, '1');
	}
</script>

{#if showInstallHint({ standalone, dismissed })}
	<Notice tone="info">
		<strong class="block">{m.install_hint_title()}</strong>
		{m.install_hint_text()}
		{#snippet actions()}
			<Button variant="secondary" onclick={dismiss}>{m.install_hint_dismiss()}</Button>
		{/snippet}
	</Notice>
{/if}
