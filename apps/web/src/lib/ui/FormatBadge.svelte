<script lang="ts">
	// Dezentes Kennzeichen für PDF und EPUB, damit sie in Bibliothek, Suche und Startseite auffallen (T-401).
	// Bilder (Comics, Manga) bekommen keins.
	import { m } from '#lib/paraglide/messages.js';
	import type { ContentFormat } from '#lib/sources/types.ts';

	interface Props {
		format: ContentFormat;
		class?: string;
	}

	let { format, class: className = '' }: Props = $props();

	const label = $derived(
		format === 'pdf' ? m.format_pdf() : format === 'epub' ? m.format_epub() : ''
	);
</script>

{#if label}
	<span
		data-format={format}
		class="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground {className}"
	>
		{label}
	</span>
{/if}
