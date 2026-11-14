// Download-Dienst der App (T-302 bis T-304, T-309): verbindet die Engine mit Quellenregister, Netzzustand,
// Sichtbarkeit und Wake Lock und stellt ihren Zustand als Runes-Zustand bereit. Eine Instanz je Seite.
//
//   downloadService.start();           // einmal beim Start der App (nach dem Laden der Sitzung)
//   downloadService.engine.enqueue(…); // Einreihen
//   downloadService.status             // { halts, active, working }, reaktiv

import { online } from '#lib/app/online.svelte.ts';
import { SETTINGS, readSetting, writeSetting } from '#lib/app/settings.ts';
import { appUpdate } from '#lib/app/update.svelte.ts';
import {
	attachForeground,
	bindWakeLockToEngine,
	createBrowserWakeLock,
	type WakeLockState
} from '#lib/app/wake-lock.ts';
import { appLogger } from '#lib/app/log.ts';
import type { ContentKey } from '#lib/sources/keys.ts';
import { registry } from '#lib/sources/registry.ts';
import { getStorageClient } from '#lib/storage/client.ts';
import { checkIntegrity } from '#lib/storage/integrity.ts';
import { getRepos } from '#lib/storage/repos/index.ts';
import { DownloadEngine, timeoutSleep, type EngineStatus } from './engine.ts';
import {
	beforeDownload,
	createMaintenanceRunner,
	type MaintenanceDeps,
	type MaintenanceReason,
	type MaintenanceRunner
} from './maintenance.ts';
import { freeStorageBytes } from './space.ts';

/** Wartezeit nach dem Start, bevor die Integritätsprüfung im Hintergrund läuft. */
const STARTUP_CHECK_DELAY_MS = 4000;

class DownloadService {
	status = $state<EngineStatus>({ halts: [], active: null, working: false });
	wakeLockState = $state<WakeLockState>('idle');
	wakeLockSupported = $state(false);
	wakeLockEnabled = $state(true);

	#engine: DownloadEngine | undefined;
	#wakeLock: ReturnType<typeof createBrowserWakeLock> | undefined;
	#started = false;
	#maintenance: MaintenanceRunner | undefined;
	/** Das Kapitel, das gerade im Reader offen ist: wird nie automatisch gelöscht. */
	#open: ContentKey | null = null;

	/** Die Engine (wird beim ersten Zugriff angelegt). */
	get engine(): DownloadEngine {
		this.#engine ??= new DownloadEngine({
			repos: getRepos(),
			storage: getStorageClient(),
			sourceFor: (key) => registry.forKey(key),
			isOnline: () => online.online,
			now: () => Date.now(),
			sleep: timeoutSleep,
			// Speicherbudget (T-611): vor jedem Download Platz schaffen, sonst anhalten und melden.
			beforeJob: async (record) => {
				const estimate = await registry
					.forKey(record.chapterId)
					.estimateSize('chapter', record.chapterId)
					.catch(() => null);
				return beforeDownload(this.#maintenanceDeps(), record, estimate);
			}
		});
		return this.#engine;
	}

	#maintenanceDeps(): MaintenanceDeps {
		const repos = getRepos();
		const logger = appLogger(repos);
		return {
			repos,
			engine: this.engine,
			isOnline: () => online.online,
			freeBytes: () => freeStorageBytes(),
			protectedKeys: () => new Set(this.#open ? [this.#open] : []),
			log: (level, message, context) => void logger[level]('downloads', message, context)
		};
	}

	/**
	 * Pflege der Downloads: Regeln auswerten (online), Gelesenes löschen, Speicherbudget einhalten
	 * (T-602, T-611). Nach jedem Abgleich, beim Start und beim Auslesen eines Kapitels; Aufrufe während eines
	 * Laufs werden zusammengefasst.
	 */
	runMaintenance(reason: MaintenanceReason): Promise<void> {
		this.#maintenance ??= createMaintenanceRunner(this.#maintenanceDeps());
		return this.#maintenance.run(reason);
	}

	/** Der Reader meldet, welches Kapitel offen ist (null beim Verlassen). */
	setOpenChapter(key: ContentKey | null): void {
		this.#open = key;
	}

	/** Beim Start der App: Warteschlange fortsetzen, Vordergrund und Netz verfolgen, Wake Lock einrichten. */
	async start(): Promise<void> {
		if (this.#started) return;
		this.#started = true;
		const engine = this.engine;
		engine.subscribe((status) => (this.status = status));

		const repos = getRepos();
		this.wakeLockEnabled = await readSetting(repos, SETTINGS.wakeLock);
		const wakeLock = createBrowserWakeLock(this.wakeLockEnabled);
		this.#wakeLock = wakeLock;
		this.wakeLockSupported = wakeLock.supported;
		this.wakeLockState = wakeLock.state;
		wakeLock.subscribe((state) => (this.wakeLockState = state));

		bindWakeLockToEngine(engine, wakeLock);
		attachForeground(engine, document, wakeLock);
		appUpdate.setDownloadProbe(async () => {
			const [running, queued] = await Promise.all([
				repos.downloads.byState('running'),
				repos.downloads.byState('queued')
			]);
			return running.length + queued.length;
		});

		// Der Netzzustand der App ist ein Runes-Zustand; ein Wurzel-Effekt reicht ihn an die Engine.
		$effect.root(() => {
			$effect(() => {
				engine.setOnline(online.online);
			});
		});

		await engine.start();
		// Regeln und Speicherbudget beim Start auswerten (online; sonst wartet es auf den Abgleich).
		void this.runMaintenance('start');

		// Integritätsprüfung im Hintergrund (T-309): erst, wenn die App zur Ruhe gekommen ist.
		setTimeout(() => {
			void checkIntegrity({ repos, storage: getStorageClient() }).catch(() => undefined);
		}, STARTUP_CHECK_DELAY_MS);
	}

	/** Schalter "Display wach halten" (FR-304). */
	async setWakeLockEnabled(enabled: boolean): Promise<void> {
		this.wakeLockEnabled = enabled;
		await writeSetting(getRepos(), SETTINGS.wakeLock, enabled);
		await this.#wakeLock?.setEnabled(enabled);
	}
}

export const downloadService = new DownloadService();

/** Die Engine der App. */
export const getDownloadEngine = (): DownloadEngine => downloadService.engine;
