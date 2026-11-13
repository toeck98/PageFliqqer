<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
</script>

<h1>Dynamische Route</h1>
<p>Parameter <code>id</code>: <strong>{page.params.id}</strong></p>
<p>Direkt aufgerufen: <code>{page.url.pathname}</code></p>
<p><a href={resolve('/')}>Zurück</a></p>
