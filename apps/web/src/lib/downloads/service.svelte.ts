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
import { registry } from '#lib/sources/registry.ts';
import { getStorageClient } from '#lib/storage/client.ts';
import { checkIntegrity } from '#lib/storage/integrity.ts';
import { getRepos } from '#lib/storage/repos/index.ts';
import { DownloadEngine, timeoutSleep, type EngineStatus } from './engine.ts';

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

	/** Die Engine (wird beim ersten Zugriff angelegt). */
	get engine(): DownloadEngine {
		this.#engine ??= new DownloadEngine({
			repos: getRepos(),
			storage: getStorageClient(),
			sourceFor: (key) => registry.forKey(key),
			isOnline: () => online.online,
			now: () => Date.now(),
			sleep: timeoutSleep
		});
		return this.#engine;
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
