// Vordergrund-Steuerung und Screen Wake Lock für Downloads (T-304, FR-303, FR-304).
//
// Downloads laufen nur im Vordergrund (iPadOS beendet Hintergrund-Webseiten, T-006): attachForeground
// meldet visibilitychange an die Engine, die bei "hidden" sauber anhält und bei "visible" fortsetzt.
// Der Wake Lock hält den Bildschirm wach, solange die Engine arbeitet. Safari gibt ihn beim Verbergen
// der Seite frei; WakeLockController fordert ihn bei der Rückkehr erneut an.
//
// Die Logik hat keine Browser-Globals: Anfrage, Sichtbarkeit und Ereignisse werden eingespeist.

import type { EngineStatus } from '#lib/downloads/engine.ts';

export interface WakeLockSentinelLike {
	readonly released: boolean;
	release(): Promise<void>;
	addEventListener(type: 'release', listener: () => void): void;
}

/**
 * - unsupported: der Browser kennt keinen Wake Lock
 * - disabled:    vom Nutzer abgeschaltet
 * - idle:        eingeschaltet, aber gerade nicht nötig oder nicht sichtbar
 * - active:      der Bildschirm bleibt wach
 * - denied:      die Anfrage wurde abgelehnt (z. B. Stromsparmodus); der nächste Auslöser versucht es erneut
 */
export type WakeLockState = 'unsupported' | 'disabled' | 'idle' | 'active' | 'denied';

export interface WakeLockDeps {
	/** navigator.wakeLock.request('screen'); fehlt, wenn der Browser es nicht kennt. */
	request?: () => Promise<WakeLockSentinelLike>;
	isVisible(): boolean;
}

export class WakeLockController {
	readonly #deps: WakeLockDeps;
	readonly #listeners = new Set<(state: WakeLockState) => void>();
	#enabled: boolean;
	#wanted = false;
	#sentinel: WakeLockSentinelLike | null = null;
	#pending = false;
	#state: WakeLockState;
	/** Zählt Anforderungen, damit eine veraltete Antwort verworfen wird. */
	#generation = 0;

	constructor(deps: WakeLockDeps, enabled = true) {
		this.#deps = deps;
		this.#enabled = enabled;
		this.#state = this.#compute();
	}

	get state(): WakeLockState {
		return this.#state;
	}

	get supported(): boolean {
		return this.#deps.request !== undefined;
	}

	subscribe(listener: (state: WakeLockState) => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	/** Schalter aus den Einstellungen. */
	setEnabled(enabled: boolean): Promise<void> {
		this.#enabled = enabled;
		return this.#sync();
	}

	/** Läuft gerade ein Download (die Engine arbeitet)? */
	setWanted(wanted: boolean): Promise<void> {
		this.#wanted = wanted;
		return this.#sync();
	}

	/** Sichtbarkeit hat sich geändert (visibilitychange). */
	notifyVisibility(): Promise<void> {
		return this.#sync();
	}

	#compute(): WakeLockState {
		if (!this.supported) return 'unsupported';
		if (!this.#enabled) return 'disabled';
		if (this.#sentinel && !this.#sentinel.released) return 'active';
		return this.#state === 'denied' ? 'denied' : 'idle';
	}

	#set(state: WakeLockState): void {
		if (state === this.#state) return;
		this.#state = state;
		for (const listener of [...this.#listeners]) listener(state);
	}

	async #release(): Promise<void> {
		const sentinel = this.#sentinel;
		this.#sentinel = null;
		this.#generation++;
		if (sentinel && !sentinel.released) {
			try {
				await sentinel.release();
			} catch {
				// schon freigegeben
			}
		}
	}

	async #sync(): Promise<void> {
		const { request } = this.#deps;
		if (!request) return this.#set('unsupported');
		const shouldHold = this.#enabled && this.#wanted && this.#deps.isVisible();
		if (!shouldHold) {
			await this.#release();
			return this.#set(this.#enabled ? 'idle' : 'disabled');
		}
		if (this.#sentinel && !this.#sentinel.released) return this.#set('active');
		if (this.#pending) return;
		this.#pending = true;
		const generation = ++this.#generation;
		let stale = false;
		try {
			const sentinel = await request();
			if (generation !== this.#generation) {
				// Zwischenzeitlich nicht mehr gewünscht.
				await sentinel.release().catch(() => undefined);
				stale = true;
				return;
			}
			this.#sentinel = sentinel;
			sentinel.addEventListener('release', () => {
				// Das System hat ihn freigegeben (Seite verborgen, Akku): nur den Zustand nachziehen.
				if (this.#sentinel === sentinel) {
					this.#sentinel = null;
					this.#set(this.#compute());
				}
			});
			this.#set('active');
		} catch {
			this.#set('denied');
		} finally {
			this.#pending = false;
			// Während der Anfrage hat sich der Wunsch geändert: neu bewerten.
			if (stale) void this.#sync();
		}
	}
}

/** Die Teile des Dokuments, die attachForeground braucht. */
export interface VisibilityTarget {
	readonly visibilityState: DocumentVisibilityState;
	addEventListener(type: 'visibilitychange', listener: () => void): void;
	removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

export interface ForegroundEngine {
	setForeground(visible: boolean): void;
}

/**
 * Meldet die Sichtbarkeit an die Engine und den Wake Lock (sofort und bei jedem visibilitychange).
 * Gibt eine Funktion zum Abmelden zurück.
 */
export function attachForeground(
	engine: ForegroundEngine,
	target: VisibilityTarget,
	wakeLock?: Pick<WakeLockController, 'notifyVisibility'>
): () => void {
	const apply = () => {
		engine.setForeground(target.visibilityState === 'visible');
		void wakeLock?.notifyVisibility();
	};
	target.addEventListener('visibilitychange', apply);
	apply();
	return () => target.removeEventListener('visibilitychange', apply);
}

/** Verbindet die Engine mit dem Wake Lock: Er ist gewünscht, solange die Schlange arbeitet und läuft. */
export function bindWakeLockToEngine(
	engine: {
		status(): EngineStatus;
		subscribe(listener: (status: EngineStatus) => void): () => void;
	},
	wakeLock: Pick<WakeLockController, 'setWanted'>
): () => void {
	const apply = (status: EngineStatus) => {
		void wakeLock.setWanted(status.working && status.halts.length === 0);
	};
	apply(engine.status());
	return engine.subscribe(apply);
}

/** Ein WakeLockController auf den Browser-Funktionen. */
export function createBrowserWakeLock(enabled = true): WakeLockController {
	const lock = typeof navigator === 'undefined' ? undefined : navigator.wakeLock;
	return new WakeLockController(
		{
			request: lock ? () => lock.request('screen') : undefined,
			isVisible: () => document.visibilityState === 'visible'
		},
		enabled
	);
}
