<script lang="ts">
	// Cover eines OPDS-Eintrags (T-905): wird per fetch mit den Zugangsdaten der Quelle geladen (der Header
	// x-api-key lässt sich einem img-Element nicht mitgeben). Ohne Netz oder bei einem Fehler bleibt der Platzhalter.
	import { online } from '#lib/app/online.svelte.ts';

	interface Props {
		/** Lädt das Bild; undefined, wenn der Eintrag kein Cover hat. */
		load: ((signal: AbortSignal) => Promise<Blob>) | undefined;
		alt?: string;
		class?: string;
	}

	let { load, alt = '', class: className = '' }: Props = $props();

	let src = $state<string | undefined>(undefined);

	$effect(() => {
		const loader = load;
		// Kommt das Netz zurück, wird ein bisher fehlendes Cover erneut versucht.
		void online.browserOnline;
		if (!loader) return;
		const controller = new AbortController();
		let url: string | undefined;
		void loader(controller.signal)
			.then((blob) => {
				if (controller.signal.aborted) return;
				url = URL.createObjectURL(blob);
				src = url;
			})
			.catch(() => undefined);
		return () => {
			controller.abort();
			if (url) URL.revokeObjectURL(url);
			src = undefined;
		};
	});
</script>

<!-- Seitenverhältnis 2:3 wie bei Comic-Covern; der Platzhalter hält den Platz, bis das Bild da ist. -->
<div class={['aspect-[2/3] w-full overflow-hidden rounded-md bg-muted', className]}>
	{#if src}
		<img {src} {alt} decoding="async" class="size-full object-cover" />
	{/if}
</div>
