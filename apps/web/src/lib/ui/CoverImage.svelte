<script lang="ts">
	import { online } from '#lib/app/online.svelte.ts';
	import { getCoverLoader } from '#lib/covers/index.ts';
	import type { CoverRef } from '#lib/sources/types.ts';

	interface Props {
		cover: CoverRef | null;
		alt?: string;
		class?: string;
	}

	let { cover, alt = '', class: className = '' }: Props = $props();

	let src = $state<string | undefined>(undefined);

	$effect(() => {
		const ref = cover;
		// Kommt das Netz zurück, wird ein bisher fehlendes Cover erneut versucht.
		void online.browserOnline;
		if (!ref) return;
		let url: string | undefined;
		let cancelled = false;
		void getCoverLoader()
			.load(ref)
			.then((blob) => {
				if (cancelled || !blob) return;
				url = URL.createObjectURL(blob);
				src = url;
			});
		return () => {
			cancelled = true;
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
