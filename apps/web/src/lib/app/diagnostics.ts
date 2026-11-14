// Angaben der Diagnose-Seite (T-605, FR-702) und Weitergabe des Exports über die Teilen-Funktion.
// Alles hier liest nur; der Auth Key kommt in keiner Angabe vor.

import type { StorageClient } from '#lib/storage/client.ts';
import type { Repos } from '#lib/storage/repos/index.ts';
import { summarizeOutbox } from '#lib/sync/outbox.ts';
import type { DiagnosticsInfo } from './log.ts';

export interface DiagnosticsEnv {
	appVersion: string;
	serviceWorker: { controlled: boolean; updateWaiting: boolean; cache: string | null };
	online: boolean;
	/** Browser-Angaben; in Tests ersetzbar. */
	nav?: Pick<Navigator, 'userAgent' | 'language' | 'maxTouchPoints'> & {
		standalone?: boolean;
		storage?: Pick<StorageManager, 'persisted' | 'estimate'>;
	};
	viewport?: { width: number; height: number };
	standalone?: boolean;
}

/** Läuft die App im Standalone-Modus (zum Home-Bildschirm hinzugefügt)? */
export function isStandalone(
	nav: { standalone?: boolean } | undefined,
	matchMedia: ((query: string) => { matches: boolean }) | undefined
): boolean {
	return nav?.standalone === true || matchMedia?.('(display-mode: standalone)').matches === true;
}

/** Stellt die Angaben der Diagnose-Seite zusammen. Einzelne fehlende Angaben werden null. */
export async function collectDiagnostics(
	deps: {
		repos: Pick<Repos, 'auth' | 'downloads' | 'outbox' | 'progress'>;
		storage: Pick<StorageClient, 'info'>;
	},
	env: DiagnosticsEnv
): Promise<DiagnosticsInfo> {
	const nav = env.nav;
	const [persisted, estimate, auth, downloads, backend, outbox] = await Promise.all([
		nav?.storage?.persisted?.().catch(() => null) ?? null,
		nav?.storage?.estimate?.().catch(() => undefined),
		deps.repos.auth.get().catch(() => undefined),
		deps.repos.downloads.list().catch(() => []),
		deps.storage
			.info()
			.then((info) => info.kind as string)
			.catch(() => null),
		summarizeOutbox(deps.repos).catch(() => ({ total: 0, failing: 0, chapters: 0 }))
	]);
	const complete = downloads.filter((d) => d.state === 'complete');
	return {
		appVersion: env.appVersion,
		serviceWorker: env.serviceWorker,
		online: env.online,
		storage: {
			persisted: persisted ?? null,
			usageBytes: estimate?.usage ?? null,
			quotaBytes: estimate?.quota ?? null,
			downloadedBytes: complete.reduce((sum, d) => sum + d.bytes, 0),
			downloads: complete.length,
			backend
		},
		kavitaVersion: auth?.kavitaVersion ?? null,
		device: {
			userAgent: nav?.userAgent ?? '',
			language: nav?.language ?? '',
			standalone: env.standalone ?? false,
			touchPoints: nav?.maxTouchPoints ?? 0,
			viewport: env.viewport ? `${env.viewport.width}x${env.viewport.height}` : ''
		},
		outbox: { pending: outbox.total, failing: outbox.failing }
	};
}

export type ShareResult = 'shared' | 'downloaded' | 'cancelled' | 'failed';

export interface ShareDeps {
	nav?: Pick<Navigator, 'share' | 'canShare'>;
	/** Löst einen Download aus (Anker mit Blob-Adresse), wenn Teilen nicht möglich ist. */
	download(file: File): void;
}

/**
 * Gibt eine JSON-Datei über die Teilen-Funktion weiter (iPad: Blatt "Teilen"); ohne diese Funktion
 * wird sie als Datei geladen.
 */
export async function shareJsonFile(
	deps: ShareDeps,
	filename: string,
	text: string
): Promise<ShareResult> {
	const file = new File([text], filename, { type: 'application/json' });
	const nav = deps.nav;
	try {
		if (nav?.canShare?.({ files: [file] }) && nav.share) {
			await nav.share({ files: [file], title: filename });
			return 'shared';
		}
	} catch (error) {
		if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
		// Teilen gescheitert (z. B. keine Berechtigung): auf den Download ausweichen.
	}
	try {
		deps.download(file);
		return 'downloaded';
	} catch {
		return 'failed';
	}
}

/** Download über einen Anker mit Blob-Adresse (Rückfall ohne Teilen-Funktion). */
export function downloadFile(file: File): void {
	const url = URL.createObjectURL(file);
	const anchor = document.createElement('a');
	anchor.href = url;
	anchor.download = file.name;
	document.body.append(anchor);
	anchor.click();
	anchor.remove();
	setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
