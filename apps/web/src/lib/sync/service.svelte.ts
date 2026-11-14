// Sync-Dienst der App (T-306, T-307, T-314): verbindet die Sync-Engine mit Quellenregister, Netzzustand,
// Sichtbarkeit und Uhr. Auslöser nach D-11: App-Start, Ereignis online, Rückkehr in den Vordergrund, alle
// 60 Sekunden, auf Knopfdruck. Eine Instanz je Seite.

import { liveQuery } from 'dexie';
import { online } from '#lib/app/online.svelte.ts';
import { session } from '#lib/auth/session.svelte.ts';
import { downloadService } from '#lib/downloads/service.svelte.ts';
import { registry } from '#lib/sources/registry.ts';
import { getRepos } from '#lib/storage/repos/index.ts';
import { resetCounters, updateCounters } from './backup.ts';
import { serverClock } from './clock.ts';
import { SyncEngine, logClockSkew, type SyncStatus } from './engine.ts';
import { summarizeOutbox } from './outbox.ts';

class SyncService {
	status = $state<SyncStatus>({
		state: 'idle',
		pending: 0,
		failing: 0,
		lastSyncAt: null,
		lastError: null
	});
	/** Die Geräteuhr geht merklich falsch (Hinweis in der Sync-Anzeige). */
	clockSkewed = $state(false);

	#engine: SyncEngine | undefined;
	#started = false;

	get engine(): SyncEngine {
		this.#engine ??= new SyncEngine({
			repos: getRepos(),
			sourceFor: (key) => {
				try {
					return registry.forKey(key);
				} catch {
					return undefined;
				}
			},
			clock: serverClock,
			isOnline: () => online.online,
			isVisible: () => document.visibilityState === 'visible',
			now: () => Date.now(),
			scheduler: {
				setInterval: (cb, ms) => setInterval(cb, ms),
				clearInterval: (h) => clearInterval(h as number)
			},
			onUnauthorized: () => session.invalidate(),
			// Nach erfolgreichem Abgleich beginnen beide Zähler der Sicherung neu (FR-315).
			onSynced: () => {
				const now = Date.now();
				void updateCounters(getRepos(), now, () => resetCounters(now)).catch(() => undefined);
				this.#noteClock();
				// Nach jedem vollständigen Abgleich: Download-Regeln auswerten, Gelesenes löschen, Budget prüfen.
				void downloadService.runMaintenance('sync');
			}
		});
		return this.#engine;
	}

	#noteClock(): void {
		const skewed = serverClock.skewed;
		if (skewed && !this.clockSkewed) {
			void logClockSkew(getRepos(), serverClock.offsetMs, Date.now()).catch(() => undefined);
		}
		this.clockSkewed = skewed;
	}

	/** Beim Start der App (nach dem Laden der Sitzung). */
	start(): void {
		if (this.#started) return;
		this.#started = true;
		const engine = this.engine;
		engine.subscribe((status) => (this.status = status));
		void engine.refresh();

		// Zähler aktuell halten, sobald sich Outbox oder Lesestände ändern.
		liveQuery(() => summarizeOutbox(getRepos())).subscribe({
			next: () => void engine.refresh(),
			error: () => undefined
		});

		// Netzwechsel: online → abgleichen, offline → Anzeige aktualisieren.
		$effect.root(() => {
			$effect(() => {
				if (online.online) void engine.handleOnline();
				else void engine.refresh();
			});
		});
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'visible') void engine.handleVisible();
		});
		void engine.start();
	}

	/** Knopf "Jetzt abgleichen". */
	syncNow() {
		return this.engine.syncNow();
	}
}

export const syncService = new SyncService();
