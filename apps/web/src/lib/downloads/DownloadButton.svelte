<script lang="ts">
	// Herunterladen-Knopf (T-303, T-312, FR-302, FR-308, FR-111): schätzt vorab den Platzbedarf gegen den
	// freien Speicher, warnt bei knappem Platz über einen Bestätigungsdialog und reiht anschließend Kapitel,
	// Band, Serie oder Leseliste (auch „ab hier“) in die Download-Engine ein.
	import { online } from '#lib/app/online.svelte.ts';
	import { activeSource, sourceForKey } from '#lib/library/context.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { ContentKey } from '#lib/sources/keys.ts';
	import { registry } from '#lib/sources/registry.ts';
	import type { SizeScope } from '#lib/sources/types.ts';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import Button from '#lib/ui/Button.svelte';
	import { type ButtonVariant } from '#lib/ui/button.ts';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import {
		downloadReadingList,
		estimateListDownload,
		fitsInStorage,
		type ReadingListDeps
	} from './reading-list.ts';
	import { getDownloadEngine } from './service.svelte.ts';
	import { formatBytes, freeStorageBytes } from './space.ts';

	interface Props {
		kind: SizeScope;
		targetKey: ContentKey;
		/** Zu ladende Kapitel bei Band oder Serie. */
		chapterKeys?: readonly ContentKey[];
		/** Bei Leselisten: nur ab diesem Kapitel bis zum Ende der Liste. */
		fromChapterKey?: ContentKey | null;
		label?: string;
		variant?: ButtonVariant;
		class?: string;
		ondone?: () => void;
	}

	let {
		kind,
		targetKey,
		chapterKeys = [],
		fromChapterKey = null,
		label,
		variant = 'secondary',
		class: className = '',
		ondone
	}: Props = $props();

	let busy = $state(false);
	let warnOpen = $state(false);
	let warnSize = $state(0);
	let warnFree = $state(0);

	const defaultLabel = $derived.by(() => {
		if (label) return label;
		if (kind === 'series') return m.dl_series_action();
		if (kind === 'volume') return m.dl_volume_action();
		if (kind === 'readingList') {
			return fromChapterKey ? m.dl_list_from_here() : m.dl_list_action();
		}
		return m.dl_action();
	});

	function listDeps(): ReadingListDeps {
		return {
			repos: getRepos(),
			engine: getDownloadEngine(),
			sourceFor: (key) => {
				try {
					return registry.forKey(key);
				} catch {
					return activeSource();
				}
			},
			isOnline: () => online.online,
			freeBytes: () => freeStorageBytes(),
			now: () => Date.now()
		};
	}

	async function startDownload(): Promise<void> {
		busy = true;
		try {
			if (kind === 'readingList') {
				const est = await estimateListDownload(listDeps(), targetKey, { from: fromChapterKey });
				if (est.fits === false && est.bytes !== null && est.freeBytes !== null) {
					warnSize = est.bytes;
					warnFree = est.freeBytes;
					warnOpen = true;
					return;
				}
				await performEnqueue();
				return;
			}

			const source = sourceForKey(targetKey);
			const [bytes, free] = await Promise.all([
				source && online.online
					? source.estimateSize(kind, targetKey).catch(() => null)
					: Promise.resolve(null),
				freeStorageBytes()
			]);
			if (fitsInStorage(bytes, free) === false && bytes !== null && free !== null) {
				warnSize = bytes;
				warnFree = free;
				warnOpen = true;
				return;
			}
			await performEnqueue();
		} finally {
			busy = false;
		}
	}

	async function performEnqueue(): Promise<void> {
		const engine = getDownloadEngine();
		if (kind === 'readingList') {
			await downloadReadingList(listDeps(), targetKey, { from: fromChapterKey });
		} else if (kind === 'chapter') {
			await engine.enqueue(targetKey, { origin: 'manual' });
		} else {
			await engine.enqueueMany(chapterKeys, { origin: 'manual' });
		}
		ondone?.();
	}
</script>

<Button
	{variant}
	class={className}
	disabled={busy || !online.online}
	onclick={(event) => {
		event.stopPropagation();
		void startDownload();
	}}
>
	{defaultLabel}
</Button>

<ConfirmDialog
	bind:open={warnOpen}
	title={m.dl_space_warning_title()}
	description={m.dl_space_warning_text({
		size: formatBytes(warnSize),
		free: formatBytes(warnFree)
	})}
	confirmLabel={m.dl_action()}
	onconfirm={performEnqueue}
/>
