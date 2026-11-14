<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { candidateSource } from '#lib/auth/candidate.ts';
	import { session } from '#lib/auth/session.svelte.ts';
	import { verifyAuthKey, type VerifyFailure, type VerifyResult } from '#lib/auth/verify.ts';
	import { m } from '#lib/paraglide/messages.js';
	import AppearanceSettings from '#lib/ui/AppearanceSettings.svelte';
	import Button from '#lib/ui/Button.svelte';
	import InstallHint from '#lib/ui/InstallHint.svelte';
	import Notice from '#lib/ui/Notice.svelte';

	type Verified = Extract<VerifyResult, { ok: true }>;

	let key = $state('');
	let checking = $state(false);
	let failure = $state<VerifyFailure | null>(null);
	let clipboardFailed = $state(false);
	/** Geprüft, aber Kavita ist älter als die Mindestversion: Nutzer entscheidet. */
	let oldVersion = $state<Verified | null>(null);

	const failureText = $derived(
		failure === null
			? ''
			: {
					empty: m.setup_error_empty(),
					unauthorized: m.setup_error_unauthorized(),
					offline: m.setup_error_offline(),
					server: m.setup_error_server(),
					unknown: m.setup_error_unknown()
				}[failure]
	);

	async function paste() {
		clipboardFailed = false;
		try {
			key = await navigator.clipboard.readText();
		} catch {
			clipboardFailed = true;
		}
	}

	async function finish(verified: Verified) {
		await session.signIn(verified);
		// Nach dem Speichern erscheint der Key nirgends mehr im Klartext (FR-101).
		key = '';
		oldVersion = null;
		await goto(resolve('/(app)'));
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (checking) return;
		checking = true;
		failure = null;
		oldVersion = null;
		try {
			const result = await verifyAuthKey(key, (k) => candidateSource(k), Date.now());
			if (!result.ok) {
				failure = result.reason;
			} else if (!result.versionOk) {
				oldVersion = result;
			} else {
				await finish(result);
			}
		} finally {
			checking = false;
		}
	}
</script>

<svelte:head>
	<title>{m.setup_title()} · {m.app_name()}</title>
</svelte:head>

<main id="main" class="mx-auto flex max-w-xl flex-col gap-5 px-4 py-8">
	<h1 class="text-3xl font-semibold">{m.setup_title()}</h1>

	<InstallHint />

	<section class="flex flex-col gap-3">
		<p>{m.setup_intro()}</p>
		<ol class="list-decimal space-y-1 pl-6">
			<li>{m.setup_step_1()}</li>
			<li>{m.setup_step_2()}</li>
			<li>{m.setup_step_3()}</li>
		</ol>
	</section>

	<form class="flex flex-col gap-3" onsubmit={submit}>
		<label for="auth-key" class="font-medium">{m.setup_key_label()}</label>
		<!-- type=password: der Key steht nie im Klartext auf dem Bildschirm; kein Autofill, keine Rechtschreibung. -->
		<input
			id="auth-key"
			type="password"
			bind:value={key}
			placeholder={m.setup_key_placeholder()}
			autocomplete="off"
			autocapitalize="off"
			autocorrect="off"
			spellcheck="false"
			class="min-h-touch w-full rounded-lg border border-border bg-card px-3 text-base text-foreground"
			aria-invalid={failure !== null}
			aria-describedby={failure !== null ? 'auth-key-error' : undefined}
		/>
		<div class="flex flex-wrap gap-2">
			<Button variant="secondary" onclick={paste}>{m.setup_paste()}</Button>
			<Button type="submit" disabled={checking}>
				{checking ? m.setup_checking() : m.setup_submit()}
			</Button>
		</div>
		{#if clipboardFailed}
			<p class="text-sm text-muted-foreground">{m.setup_paste_failed()}</p>
		{/if}
		{#if failure !== null}
			<div id="auth-key-error">
				<Notice tone="error" role="alert">{failureText}</Notice>
			</div>
		{/if}
	</form>

	{#if oldVersion}
		{@const verified = oldVersion}
		<Notice tone="warning" role="alert">
			<p>
				{m.setup_success({
					username: verified.status.username ?? '–',
					version: verified.status.version ?? '–'
				})}
			</p>
			<p>
				{m.setup_old_version({
					version: verified.status.version ?? '–',
					minimum: verified.minimumVersion
				})}
			</p>
			{#snippet actions()}
				<Button onclick={() => finish(verified)}>{m.setup_continue_anyway()}</Button>
			{/snippet}
		</Notice>
	{/if}

	<section class="border-t border-border pt-5">
		<AppearanceSettings />
	</section>
</main>
