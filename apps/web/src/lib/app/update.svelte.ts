// Update-Ablauf der App-Shell (F-05, D-04, FR-701): neue Version erkennen, Nutzer fragen, aktivieren.
//
//  1. Ein neuer Service Worker wird installiert und wartet (kein skipWaiting, siehe service-worker).
//  2. Die App zeigt "Neue Version verfügbar". Läuft ein Download, fragt sie vor dem Aktualisieren nach.
//  3. Nach Bestätigung übernimmt der Service Worker, die Seite lädt neu; Dexie-Migrationen laufen beim Start.
//
// Ohne Service Worker (Entwicklung, Browser ohne Unterstützung) genügt ein Neuladen, sobald SvelteKit
// über version.json eine neue Version meldet.

import { updated } from '$app/state';
import { decideApply, updateAvailable, type ApplyDecision } from './update.ts';

type DownloadProbe = () => number | Promise<number>;

class AppUpdate {
	/** Ein neuer Service Worker ist installiert und wartet auf Bestätigung. */
	waiting = $state(false);
	/** Der Service Worker steuert diese Seite (Voraussetzung für Offline-Start). */
	controlled = $state(false);
	/** Version des aktiven Service Workers (Cache-Name), sobald bekannt. */
	activeCache = $state<string | null>(null);
	/** Die letzte Prüfung (manuell) hat nichts Neues gefunden. */
	upToDate = $state(false);

	/** Gibt es etwas zu aktualisieren? */
	get available(): boolean {
		return updateAvailable({ workerWaiting: this.waiting, serverHasNewVersion: updated.current });
	}

	#registration: ServiceWorkerRegistration | undefined;
	#applying = false;
	#activeDownloads: DownloadProbe = () => 0;

	/** Die Download-Engine meldet hier die Zahl laufender Downloads (ab P3); bis dahin immer 0. */
	setDownloadProbe(probe: DownloadProbe): void {
		this.#activeDownloads = probe;
	}

	async init(): Promise<void> {
		if (!('serviceWorker' in navigator)) return;
		this.controlled = navigator.serviceWorker.controller !== null;

		navigator.serviceWorker.addEventListener('controllerchange', () => {
			this.controlled = navigator.serviceWorker.controller !== null;
			// Nach bestätigtem Update die Seite mit der neuen Version neu laden.
			if (this.#applying) location.reload();
		});
		navigator.serviceWorker.addEventListener('message', (event: MessageEvent<unknown>) => {
			const d = event.data as { type?: string; cache?: string } | null;
			if (d?.type === 'VERSION' && typeof d.cache === 'string') this.activeCache = d.cache;
		});

		this.#registration = await navigator.serviceWorker.ready;
		this.#track(this.#registration);
		navigator.serviceWorker.controller?.postMessage({ type: 'GET_VERSION' });

		// Browser prüfen auf neue Service Worker nur bei Seitenaufrufen; zusätzlich beim Sichtbarwerden.
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'visible') void this.check();
		});
	}

	/** Sucht aktiv nach einer neuen Version (schlägt offline still fehl). */
	async check(): Promise<void> {
		this.upToDate = false;
		try {
			await this.#registration?.update();
			await updated.check();
			this.upToDate = !this.available;
		} catch {
			// offline: nichts zu tun
		}
	}

	/** Entscheidet, ob sofort aktualisiert werden darf oder erst nachgefragt werden muss. */
	async decide(): Promise<ApplyDecision> {
		return decideApply(await this.#activeDownloads());
	}

	/** Aktiviert die wartende Version; die Seite lädt danach neu. */
	apply(): void {
		const waiting = this.#registration?.waiting;
		if (!waiting) {
			// Kein wartender Worker (z. B. ohne Service Worker): neu laden holt die neue Version.
			location.reload();
			return;
		}
		this.#applying = true;
		waiting.postMessage({ type: 'SKIP_WAITING' });
	}

	#track(reg: ServiceWorkerRegistration): void {
		const sync = () => {
			// "waiting" zählt nur, wenn schon ein Service Worker die Seite steuert (sonst ist es die Erstinstallation).
			this.waiting = reg.waiting !== null && navigator.serviceWorker.controller !== null;
		};
		sync();
		reg.addEventListener('updatefound', () => {
			const installing = reg.installing;
			installing?.addEventListener('statechange', sync);
			sync();
		});
	}
}

export const appUpdate = new AppUpdate();
