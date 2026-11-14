<script lang="ts">
	// Quellenverwaltung (T-904, FR-901): zeigt die vom Betreiber freigegebenen OPDS-Quellen (/opds/index.json),
	// aktiviert sie nach einer Prüfung (Abruf des Startkatalogs), nimmt Zugangsdaten entgegen und entfernt sie
	// mit Rückfrage zu heruntergeladenen Inhalten. Zugangsdaten werden nach dem Speichern nie angezeigt.
	import { resolve } from '$app/paths';
	import { online } from '#lib/app/online.svelte.ts';
	import { session } from '#lib/auth/session.svelte.ts';
	import { getDownloadEngine } from '#lib/downloads/service.svelte.ts';
	import { formatBytes } from '#lib/downloads/space.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { OpdsAuth } from '#lib/sources/opds.ts';
	import {
		activateSource,
		downloadsOfSource,
		fetchIndex,
		removeSource,
		type ActivateResult,
		type IndexEntry,
		type SourceDownloads,
		type SourcesDeps
	} from '#lib/sources/opds-sources.ts';
	import { registry } from '#lib/sources/registry.ts';
	import { liveState } from '#lib/storage/live.svelte.ts';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import type { SourceRecord } from '#lib/storage/schema.ts';
	import Button from '#lib/ui/Button.svelte';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import LinkButton from '#lib/ui/LinkButton.svelte';
	import Notice from '#lib/ui/Notice.svelte';

	type Failure = Exclude<ActivateResult, { ok: true }>['reason'];

	let index = $state.raw<
		{ ok: true; entries: IndexEntry[] } | { ok: false; reason: 'offline' | 'failed' }
	>();
	let reload = $state(0);
	/** Eingaben je Quelle; sie werden nach dem Speichern verworfen. */
	let drafts = $state<Record<string, { basic: boolean; username: string; password: string }>>({});
	let busy = $state<string | null>(null);
	let failures = $state<Record<string, Failure>>({});
	let activated = $state<string | null>(null);

	let removeTarget = $state.raw<{ record: SourceRecord; downloads: SourceDownloads }>();
	let removeOpen = $state(false);
	let deleteDownloads = $state(true);

	const stored = liveState(
		async () => (await getRepos().sources.list()).filter((s) => s.kind === 'opds'),
		[] as SourceRecord[]
	);

	const recordOf = (entry: IndexEntry): SourceRecord | undefined =>
		stored.value.find((s) => s.proxyPrefix === `/opds/${entry.name}`);

	$effect(() => {
		void reload;
		void online.browserOnline;
		const controller = new AbortController();
		index = undefined;
		void fetchIndex((input, init) => fetch(input, init), controller.signal)
			.then((result) => {
				if (!controller.signal.aborted) index = result;
			})
			.catch(() => undefined);
		return () => controller.abort();
	});

	function deps(): SourcesDeps {
		return {
			repos: getRepos(),
			createSource: (record) => session.createOpdsSource(record),
			register: (source) => registry.register(source),
			unregister: (id) => registry.unregister(id),
			hasAuthKey: () => session.hasKey,
			removeDownload: (key) => getDownloadEngine().remove(key),
			now: () => Date.now()
		};
	}

	const draftOf = (name: string) => (drafts[name] ??= { basic: false, username: '', password: '' });

	async function activate(entry: IndexEntry): Promise<void> {
		const draft = draftOf(entry.name);
		const auth: OpdsAuth =
			entry.kind === 'kavita'
				? { kind: 'authkey' }
				: draft.basic
					? { kind: 'basic', username: draft.username, password: draft.password }
					: { kind: 'none' };
		busy = entry.name;
		activated = null;
		failures = Object.fromEntries(Object.entries(failures).filter(([name]) => name !== entry.name));
		try {
			const result = await activateSource(deps(), entry, auth);
			if (result.ok) {
				// Die Eingaben werden verworfen: Zugangsdaten bleiben nicht im Formular stehen.
				drafts[entry.name] = { basic: false, username: '', password: '' };
				activated = entry.name;
			} else {
				failures = { ...failures, [entry.name]: result.reason };
			}
		} finally {
			busy = null;
		}
	}

	async function askRemove(record: SourceRecord): Promise<void> {
		const downloads = await downloadsOfSource(getRepos(), record.id);
		removeTarget = { record, downloads };
		deleteDownloads = true;
		removeOpen = true;
	}

	async function confirmRemove(): Promise<void> {
		const target = removeTarget;
		if (!target) return;
		await removeSource(deps(), target.record.id, { deleteDownloads });
		removeTarget = undefined;
	}

	const failureText = (reason: Failure): string => {
		switch (reason) {
			case 'no-key':
				return m.sources_error_no_key();
			case 'unauthorized':
				return m.sources_error_unauthorized();
			case 'offline':
				return m.sources_error_offline();
			default:
				return m.sources_error_failed();
		}
	};
</script>

<svelte:head>
	<title>{m.sources_title()} · {m.app_name()}</title>
</svelte:head>

<h1 class="text-2xl font-semibold">{m.sources_title()}</h1>
<p class="text-muted-foreground">{m.sources_intro()}</p>

{#if !index}
	<p class="text-muted-foreground" role="status">{m.sources_loading()}</p>
{:else if !index.ok}
	<Notice tone="error" role="alert">
		{index.reason === 'offline' ? m.sources_list_offline() : m.sources_list_failed()}
		{#snippet actions()}
			<Button variant="secondary" onclick={() => reload++}>{m.retry()}</Button>
		{/snippet}
	</Notice>
{:else if index.entries.length === 0}
	<p class="text-muted-foreground">{m.sources_none()}</p>
{:else}
	<ul class="flex flex-col gap-4">
		{#each index.entries as entry (entry.name)}
			{@const record = recordOf(entry)}
			{@const draft = draftOf(entry.name)}
			{@const failure = failures[entry.name]}
			<li class="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
				<div class="flex flex-wrap items-baseline justify-between gap-2">
					<h2 class="text-lg font-semibold">{entry.displayName}</h2>
					<span class="text-sm text-muted-foreground">
						{entry.kind === 'kavita' ? m.sources_kind_kavita() : m.sources_kind_opds()} ·
						{record ? m.sources_status_active() : m.sources_status_inactive()}
						{#if record}
							· {record.capabilities.search ? m.sources_search_on() : m.sources_search_off()}
						{/if}
					</span>
				</div>

				{#if record}
					{#if record.authKind === 'basic'}
						<p class="text-sm text-muted-foreground">{m.sources_credentials_saved()}</p>
					{/if}
					<div class="flex flex-wrap gap-2">
						<LinkButton
							href={resolve('/(app)/catalog/[source]', { source: record.id })}
							variant="primary"
						>
							{m.sources_open()}
						</LinkButton>
						<Button variant="destructive" onclick={() => askRemove(record)}>
							{m.sources_remove()}
						</Button>
					</div>
				{:else}
					{#if entry.kind === 'kavita'}
						<p class="text-sm text-muted-foreground">{m.sources_kavita_auth()}</p>
					{:else}
						<fieldset class="flex flex-col gap-2">
							<legend class="text-sm font-medium">{m.sources_auth_label()}</legend>
							<label class="flex min-h-touch items-center gap-3">
								<input
									type="radio"
									class="size-5"
									checked={!draft.basic}
									onchange={() => (draft.basic = false)}
								/>
								<span>{m.sources_auth_none()}</span>
							</label>
							<label class="flex min-h-touch items-center gap-3">
								<input
									type="radio"
									class="size-5"
									checked={draft.basic}
									onchange={() => (draft.basic = true)}
								/>
								<span>{m.sources_auth_basic()}</span>
							</label>
							{#if draft.basic}
								<label class="flex flex-col gap-1">
									<span class="text-sm">{m.sources_username()}</span>
									<input
										type="text"
										autocomplete="off"
										autocapitalize="off"
										bind:value={draft.username}
										class="min-h-touch rounded-md border border-border bg-background px-3 text-foreground"
									/>
								</label>
								<label class="flex flex-col gap-1">
									<span class="text-sm">{m.sources_password()}</span>
									<input
										type="password"
										autocomplete="off"
										bind:value={draft.password}
										class="min-h-touch rounded-md border border-border bg-background px-3 text-foreground"
									/>
								</label>
							{/if}
						</fieldset>
					{/if}

					<div>
						<Button disabled={busy !== null || !online.online} onclick={() => activate(entry)}>
							{busy === entry.name ? m.sources_checking() : m.sources_activate()}
						</Button>
					</div>
				{/if}

				{#if failure}
					<Notice tone="error" role="alert">{failureText(failure)}</Notice>
				{:else if activated === entry.name}
					<Notice>{m.sources_activated()}</Notice>
				{/if}
			</li>
		{/each}
	</ul>
{/if}

<ConfirmDialog
	bind:open={removeOpen}
	title={m.sources_remove_title()}
	description={removeTarget
		? removeTarget.downloads.chapters.length > 0
			? m.sources_remove_body({
					name: removeTarget.record.name,
					count: removeTarget.downloads.chapters.length,
					size: formatBytes(removeTarget.downloads.bytes)
				})
			: m.sources_remove_body_none({ name: removeTarget.record.name })
		: ''}
	confirmLabel={m.sources_remove_confirm()}
	destructive
	onconfirm={confirmRemove}
>
	{#if removeTarget && removeTarget.downloads.chapters.length > 0}
		<label class="flex min-h-touch items-center gap-3">
			<input type="checkbox" bind:checked={deleteDownloads} class="size-6" />
			<span>{m.sources_remove_downloads()}</span>
		</label>
		{#if !deleteDownloads}
			<p class="mt-2 text-sm text-muted-foreground">{m.sources_remove_keep_hint()}</p>
		{/if}
	{/if}
</ConfirmDialog>
