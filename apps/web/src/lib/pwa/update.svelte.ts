// Update-Ablauf der App-Shell (F-05, D-04): neue Version erkennen, Nutzer fragen, aktivieren.
// Spike-Fassung für T-003; die vollständige Fassung folgt in T-102.

class AppUpdate {
	/** Ein neuer Service Worker ist installiert und wartet auf Bestätigung. */
	waiting = $state(false);
	/** Der Service Worker steuert diese Seite (Voraussetzung für Offline-Start). */
	controlled = $state(false);
	/** Version des aktiven Service Workers (Cache-Name), sobald bekannt. */
	activeCache = $state<string | null>(null);

	#registration: ServiceWorkerRegistration | undefined;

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
		try {
			await this.#registration?.update();
		} catch {
			// offline: nichts zu tun
		}
	}

	/** Aktiviert die wartende Version; die Seite lädt danach neu. */
	apply(): void {
		const waiting = this.#registration?.waiting;
		if (!waiting) return;
		this.#applying = true;
		waiting.postMessage({ type: 'SKIP_WAITING' });
	}

	#applying = false;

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
