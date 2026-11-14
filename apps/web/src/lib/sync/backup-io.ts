// Browser-Ein-/Ausgabe für die Sicherungsdatei (T-314, Flow F-09, FR-315): Teilen-Menü (Web Share API
// mit Datei) unter iPadOS/Safari und Datei-Download als Rückfallweg.

import type { Repos } from '#lib/storage/repos/index.ts';
import {
	backupFileName,
	buildBackup,
	resetCounters,
	serializeBackup,
	updateCounters
} from './backup.ts';

export async function exportBackupToUser(
	repos: Pick<Repos, 'progress' | 'outbox' | 'settings'>,
	now: number = Date.now()
): Promise<void> {
	const backup = await buildBackup(repos, now);
	const json = serializeBackup(backup);
	const fileName = backupFileName(now);
	const blob = new Blob([json], { type: 'application/json' });

	let shared = false;
	if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
		try {
			const file = new File([blob], fileName, { type: 'application/json' });
			if (typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] })) {
				await navigator.share({ files: [file], title: fileName });
				shared = true;
			}
		} catch (error) {
			// Bricht der Nutzer das Teilen-Blatt ab (AbortError), gilt die Datei nicht als gesichert.
			if (error instanceof Error && error.name === 'AbortError') return;
		}
	}

	if (!shared && typeof document !== 'undefined') {
		const url = URL.createObjectURL(blob);
		try {
			const anchor = document.createElement('a');
			anchor.href = url;
			anchor.download = fileName;
			anchor.rel = 'noopener';
			document.body.appendChild(anchor);
			anchor.click();
			anchor.remove();
		} finally {
			setTimeout(() => URL.revokeObjectURL(url), 1000);
		}
	}

	await updateCounters(repos, now, () => resetCounters(now));
}
