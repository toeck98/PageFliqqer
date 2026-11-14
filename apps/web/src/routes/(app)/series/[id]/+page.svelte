<script lang="ts">
	import { page } from '$app/state';
	import { m } from '#lib/paraglide/messages.js';
	import Placeholder from '#lib/ui/Placeholder.svelte';
</script>

<Placeholder title={m.series_title()} detail={page.params.id} />
