// Zähler am App-Symbol (T-612, FR-617): zeigt die Zahl der Lesestände (Outbox-Einträge), die noch auf den
// Abgleich warten, über navigator.setAppBadge.
//
// Laut WebKit gibt es das Badging für Web-Apps auf dem Home-Bildschirm ab iPadOS 16.4, sichtbar nur mit
// erteilter Mitteilungs-Erlaubnis. Die App fragt diese Erlaubnis nie von selbst, sondern erst nach einer
// Erklärung auf Knopfdruck (askPermission, aufgerufen aus einem Tipp). Ohne Unterstützung, Erlaubnis oder
// Einschalten bleibt alles andere unverändert; Fehler werden still geschluckt. Nach vollständigem Abgleich
// (Zahl 0) verschwindet der Zähler.
//
// Alles hier bekommt Browser-Funktionen eingespeist und ist ohne Browser testbar.

export interface BadgeNavigator {
	setAppBadge?(contents?: number): Promise<void>;
	clearAppBadge?(): Promise<void>;
}

export type PermissionState = 'default' | 'granted' | 'denied';

export interface NotificationApi {
	readonly permission: PermissionState;
	requestPermission(): Promise<PermissionState>;
}

/**
 * - unsupported:      Gerät oder Browser kennt Badging oder Mitteilungen nicht
 * - off:              vom Nutzer nicht eingeschaltet
 * - needs-permission: eingeschaltet, aber die Erlaubnis fehlt noch (wird auf Knopfdruck angefragt)
 * - denied:           die Erlaubnis wurde verweigert; ohne sie erscheint kein Zähler
 * - on:               der Zähler ist aktiv
 */
export type BadgeState = 'unsupported' | 'off' | 'needs-permission' | 'denied' | 'on';

export function badgeSupported(
	nav: BadgeNavigator | undefined,
	notification: Pick<NotificationApi, 'permission'> | undefined
): boolean {
	return typeof nav?.setAppBadge === 'function' && notification !== undefined;
}

export function badgeState(input: {
	supported: boolean;
	enabled: boolean;
	permission: PermissionState | undefined;
}): BadgeState {
	if (!input.supported) return 'unsupported';
	if (!input.enabled) return 'off';
	if (input.permission === 'granted') return 'on';
	return input.permission === 'denied' ? 'denied' : 'needs-permission';
}

/** Zahl für das Symbol: ganze Zahl ab 0; Ungültiges wird zu 0. */
export function badgeCount(pending: number): number {
	return Number.isFinite(pending) ? Math.max(0, Math.trunc(pending)) : 0;
}

export type ApplyResult = 'set' | 'cleared' | 'skipped' | 'failed';

/**
 * Setzt oder löscht den Zähler. Nur im Zustand 'on' wird etwas angezeigt; in jedem anderen wird ein
 * vorhandener Zähler gelöscht (z. B. nach Ausschalten).
 */
export async function applyBadge(
	nav: BadgeNavigator | undefined,
	state: BadgeState,
	pending: number
): Promise<ApplyResult> {
	if (!nav) return 'skipped';
	const count = badgeCount(pending);
	try {
		if (state === 'on' && count > 0 && nav.setAppBadge) {
			await nav.setAppBadge(count);
			return 'set';
		}
		if (nav.clearAppBadge) {
			await nav.clearAppBadge();
			return 'cleared';
		}
		// Ohne clearAppBadge setzt setAppBadge(0) den Zähler zurück.
		if (nav.setAppBadge) {
			await nav.setAppBadge(0);
			return 'cleared';
		}
		return 'skipped';
	} catch {
		return 'failed';
	}
}

/**
 * Fragt die Mitteilungs-Erlaubnis an. Nur aus einem Tipp des Nutzers aufrufen, nachdem die App erklärt
 * hat, wofür sie gebraucht wird (FR-617). Eine schon erteilte oder verweigerte Erlaubnis bleibt wie sie ist.
 */
export async function askPermission(
	notification: NotificationApi | undefined
): Promise<PermissionState | 'unsupported'> {
	if (!notification) return 'unsupported';
	if (notification.permission !== 'default') return notification.permission;
	try {
		return await notification.requestPermission();
	} catch {
		return 'denied';
	}
}

/** Verbindet Zahl, Einstellung und Erlaubnis; wird die Erlaubnis später entzogen, erscheint nichts mehr. */
export interface BadgeController {
	/** Neue Zahl offener Einträge; setzt oder löscht den Zähler je nach Zustand. */
	update(pending: number): Promise<ApplyResult>;
	/** Zustand aus Einstellung und aktueller Erlaubnis. */
	state(): BadgeState;
	/** Nutzer schaltet ein: Erlaubnis anfragen (nur hier!) und Ergebnis zurückgeben. */
	enable(): Promise<BadgeState>;
	/** Nutzer schaltet aus: Zähler löschen. */
	disable(): Promise<BadgeState>;
}

export interface BadgeControllerDeps {
	nav: BadgeNavigator | undefined;
	notification: NotificationApi | undefined;
	/** Ist der Zähler vom Nutzer eingeschaltet (gespeicherte Einstellung)? */
	isEnabled(): boolean;
	/** Speichert die Einstellung. */
	setEnabled(enabled: boolean): Promise<void> | void;
}

export function createBadgeController(deps: BadgeControllerDeps): BadgeController {
	let lastPending = 0;
	const state = (): BadgeState =>
		badgeState({
			supported: badgeSupported(deps.nav, deps.notification),
			enabled: deps.isEnabled(),
			permission: deps.notification?.permission
		});

	return {
		state,
		update(pending) {
			lastPending = pending;
			return applyBadge(deps.nav, state(), pending);
		},
		async enable() {
			if (!badgeSupported(deps.nav, deps.notification)) return 'unsupported';
			await deps.setEnabled(true);
			await askPermission(deps.notification);
			await applyBadge(deps.nav, state(), lastPending);
			return state();
		},
		async disable() {
			await deps.setEnabled(false);
			await applyBadge(deps.nav, state(), 0);
			return state();
		}
	};
}
