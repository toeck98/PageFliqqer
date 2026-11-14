<script lang="ts">
	// Erinnerung an die Zwischensicherung (T-314, Flow F-09, FR-315): erscheint ausschließlich an den drei
	// erlaubten Stellen (App-Start, Kapitelende, Verlassen des Readers), nie mitten auf einer Seite.
	import { m } from '#lib/paraglide/messages.js';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import { exportBackupToUser } from './backup-io.ts';
	import {
		checkReminder,
		snoozeReminders,
		updateCounters,
		type ReminderDecision,
		type ReminderMoment
	} from './backup.ts';

	interface Props {
		/** Wenn gesetzt, wird beim Einbinden sofort für diesen Zeitpunkt geprüft. */
		checkOnMount?: ReminderMoment;
	}

	let { checkOnMount }: Props = $props();

	let open = $state(false);
	let decision = $state<ReminderDecision>({
		due: false,
		reason: null,
		minutes: 0,
		chapters: 0
	});

	export async function check(moment: ReminderMoment): Promise<boolean> {
		const res = await checkReminder(getRepos(), moment, Date.now());
		decision = res;
		if (res.due) {
			open = true;
			return true;
		}
		return false;
	}

	$effect(() => {
		if (checkOnMount) {
			void check(checkOnMount).catch(() => undefined);
		}
	});

	const description = $derived(
		decision.reason === 'minutes'
			? m.backup_reminder_minutes({ minutes: decision.minutes })
			: m.backup_reminder_chapters({ chapters: decision.chapters })
	);

	let confirming = false;

	async function onConfirm(): Promise<void> {
		confirming = true;
		try {
			await exportBackupToUser(getRepos(), Date.now());
			open = false;
		} finally {
			confirming = false;
		}
	}

	function onOpenChange(next: boolean): void {
		if (!next && open && !confirming) {
			const now = Date.now();
			void updateCounters(getRepos(), now, (c) => snoozeReminders(c, now)).catch(() => undefined);
		}
		open = next;
	}
</script>

<ConfirmDialog
	bind:open={() => open, onOpenChange}
	title={m.backup_reminder_title()}
	{description}
	confirmLabel={m.backup_export()}
	cancelLabel={m.backup_reminder_later()}
	onconfirm={onConfirm}
/>
