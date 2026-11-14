// Gestenschicht auf Pointer Events (T-203, D-12, FR-205).
//
// Ein Zustandsautomat ohne DOM-Bezug: Er bekommt Zeigerereignisse (Position, Zeit, Kennung) und gibt
// abstrakte Ereignisse aus (next, prev, toggleMenu, zoom, pan). Der Viewer setzt sie um. Zeit kommt aus
// den Ereignissen, Zeitgeber werden eingespeist; so sind alle Folgen deterministisch testbar.
//
// Gesten:
//  - Tippen (kurz, kaum Bewegung) löst je nach Tippzone next, prev oder toggleMenu aus (Zonen hängen von
//    der Leserichtung ab). Ist der Doppeltipp-Zoom aktiv, wird ein Tipp um `doubleTapMs` verzögert, bis
//    klar ist, dass kein zweiter folgt; ohne Doppeltipp-Zoom reagiert er sofort.
//  - Doppeltipp schaltet zwischen Zoomstufe 1 und `doubleTapScale` um den Tippunkt um.
//  - Wischen blättert. Im gezoomten Zustand blättert es nur, wenn der Inhalt zu Beginn der Geste schon am
//    Rand in Wischrichtung stand; sonst verschiebt es den Inhalt (pan).
//  - Pinch (zwei Zeiger) zoomt um den Mittelpunkt und verschiebt mit ihm.
//  - Im Webtoon-Modus bleibt das Scrollen beim Browser (touch-action: pan-y): nur Tippen gibt ein Ereignis.
//  - Übersetzung (T-704, FR-801): Mit `longPress` löst langes Drücken (kaum Bewegung, `longPressMs`) das Ereignis
//    translate aus; danach folgt weder Tippen noch Wischen. Im Übersetzungsmodus (`translateMode`) ersetzt
//    jedes Tippen die Tippzonen und den Doppeltipp-Zoom durch translate (sofort, ohne Wartezeit); Wischen
//    blättert weiter wie sonst. Außerhalb des Modus meldet ein Tipp translate nur, wenn `hitsField` ihn einem
//    Übersetzungsfeld zuordnet (Umschalten Original/Übersetzung, FR-802).
//
// Koordinaten sind Pixel relativ zum Anzeigebereich des Viewers.

import type { ReadingDirection } from './spreads.ts';

export type TapZones = 'sides' | 'l-shaped' | 'off';

export type GestureEvent =
	| { type: 'next' }
	| { type: 'prev' }
	| { type: 'toggleMenu' }
	/** Absolute Zoomstufe (1 = eingepasst) um den Punkt (x, y). */
	| { type: 'zoom'; scale: number; x: number; y: number; source: 'pinch' | 'doubleTap' }
	/** Verschiebung des Inhalts in Pixeln seit dem letzten Ereignis. */
	| { type: 'pan'; dx: number; dy: number }
	/** Übersetzen oder Umschalten an der Stelle (x, y); `source` unterscheidet Tippen und langes Drücken. */
	| { type: 'translate'; x: number; y: number; source: 'tap' | 'longPress' };

export interface PointerSample {
	/** pointerId */
	id: number;
	x: number;
	y: number;
	/** Zeitstempel in Millisekunden (event.timeStamp). */
	time: number;
	/** Nur Mausknopf 0 zählt; undefiniert zählt als primär. */
	button?: number;
}

/** Welche Ränder des gezoomten Inhalts gerade am Rand des Anzeigebereichs anliegen. */
export interface Edges {
	left: boolean;
	right: boolean;
	top: boolean;
	bottom: boolean;
}

export interface GestureConfig {
	direction: ReadingDirection;
	tapZones: TapZones;
	doubleTapZoom: boolean;
	/** Größe des Anzeigebereichs in Pixeln. */
	viewport: { width: number; height: number };
	/** Größte Zoomstufe. */
	maxScale: number;
	/** Zoomstufe nach einem Doppeltipp. */
	doubleTapScale: number;
	/** Größte Bewegung (px) für ein Tippen. */
	tapSlop: number;
	/** Längste Dauer (ms) für ein Tippen. */
	tapMaxMs: number;
	/** Zeitfenster (ms) für den zweiten Tipp. */
	doubleTapMs: number;
	/** Größter Abstand (px) zwischen den Tipps eines Doppeltipps. */
	doubleTapSlop: number;
	/**
	 * Der Inhalt ist auch ohne Zoom größer als der Anzeigebereich (Anpassung "Breite" oder "Original").
	 * Dann verschiebt Ziehen den Inhalt, und Wischen blättert erst am Rand, wie im gezoomten Zustand.
	 */
	overflow: boolean;
	/** Kleinste Strecke (px) eines Wischens. */
	swipeMinDistance: number;
	/** Wie viel länger die Hauptachse als die Nebenachse sein muss. */
	swipeAxisRatio: number;
	/** Langes Drücken meldet translate (nur wenn die Übersetzung verfügbar ist, T-704). */
	longPress: boolean;
	/** Dauer (ms), ab der ein Drücken als langes Drücken zählt. */
	longPressMs: number;
	/** Übersetzungsmodus: Tippen meldet translate statt zu blättern oder das Menü zu zeigen. */
	translateMode: boolean;
}

export const DEFAULT_GESTURE_CONFIG: GestureConfig = {
	direction: 'ltr',
	tapZones: 'sides',
	doubleTapZoom: true,
	viewport: { width: 1000, height: 1000 },
	maxScale: 5,
	doubleTapScale: 2.5,
	tapSlop: 10,
	tapMaxMs: 300,
	doubleTapMs: 250,
	doubleTapSlop: 40,
	overflow: false,
	swipeMinDistance: 40,
	swipeAxisRatio: 1.5,
	longPress: false,
	longPressMs: 500,
	translateMode: false
};

export interface Scheduler {
	setTimeout(callback: () => void, ms: number): unknown;
	clearTimeout(handle: unknown): void;
}

const ZOOM_EPSILON = 0.02;

/** Ob die Zoomstufe als "gezoomt" gilt. */
export function isZoomed(scale: number): boolean {
	return scale > 1 + ZOOM_EPSILON;
}

export type TapAction = 'next' | 'prev' | 'menu' | 'none';

/**
 * Aktion eines Tipps an (x, y). Zonen:
 *  - sides: linkes und rechtes Drittel blättern, die Mitte blendet das Menü ein. Bei 'rtl' bedeutet links
 *    "weiter"; bei 'vertical' blättern das obere und das untere Drittel.
 *  - l-shaped: unteres Drittel und rechtes Drittel blättern vor, linkes Drittel zurück, der Rest ist das
 *    Menü; bei 'rtl' sind links und rechts vertauscht.
 *  - off: jeder Tipp blendet das Menü ein.
 * Im Webtoon-Modus und im gezoomten Zustand wird nie geblättert.
 */
export function tapAction(
	config: Pick<GestureConfig, 'direction' | 'tapZones' | 'viewport'>,
	x: number,
	y: number,
	zoomed: boolean
): TapAction {
	const { direction, tapZones, viewport } = config;
	if (tapZones === 'off' || direction === 'webtoon') return 'menu';
	const fx = viewport.width > 0 ? x / viewport.width : 0.5;
	const fy = viewport.height > 0 ? y / viewport.height : 0.5;
	const flip = direction === 'rtl';
	let action: TapAction;

	if (tapZones === 'sides') {
		if (direction === 'vertical') {
			action = fy < 1 / 3 ? 'prev' : fy > 2 / 3 ? 'next' : 'menu';
		} else {
			const left: TapAction = flip ? 'next' : 'prev';
			const right: TapAction = flip ? 'prev' : 'next';
			action = fx < 1 / 3 ? left : fx > 2 / 3 ? right : 'menu';
		}
	} else if (fy > 2 / 3) {
		action = 'next';
	} else if (fx < 1 / 3) {
		action = flip ? 'next' : 'prev';
	} else if (fx > 2 / 3) {
		action = flip ? 'prev' : 'next';
	} else {
		action = 'menu';
	}
	// Gezoomt verschiebt man den Inhalt; ein versehentlicher Tipp soll nicht blättern.
	return zoomed && action !== 'menu' ? 'none' : action;
}

export interface GestureRecognizer {
	pointerDown(sample: PointerSample): void;
	pointerMove(sample: PointerSample): void;
	pointerUp(sample: PointerSample): void;
	pointerCancel(id?: number): void;
	/** Teilt dem Automaten die tatsächliche Zoomstufe mit (z. B. nach Seitenwechsel: 1). */
	setScale(scale: number): void;
	scale(): number;
	/** Aktualisiert die Konfiguration (Richtung, Zonen, Größe des Anzeigebereichs). */
	configure(changes: Partial<GestureConfig>): void;
	/** Gibt einen verzögerten Tipp sofort aus. */
	flush(): void;
	dispose(): void;
}

export interface GestureDeps {
	emit(event: GestureEvent): void;
	/** Ränder des Inhalts im gezoomten Zustand; ohne Angabe gelten alle als erreicht. */
	edges?: () => Edges;
	scheduler?: Scheduler;
	/** Trifft ein Tipp an (x, y) ein Übersetzungsfeld? Dann meldet er translate statt der Tippzone. */
	hitsField?: (x: number, y: number) => boolean;
}

interface Tracked {
	x: number;
	y: number;
}

interface PendingTap {
	x: number;
	y: number;
	time: number;
	handle: unknown;
}

const ALL_EDGES: Edges = { left: true, right: true, top: true, bottom: true };

export function createGestureRecognizer(
	deps: GestureDeps,
	initial: Partial<GestureConfig> = {}
): GestureRecognizer {
	let config: GestureConfig = { ...DEFAULT_GESTURE_CONFIG, ...initial };
	const scheduler: Scheduler = deps.scheduler ?? {
		setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
		clearTimeout: (handle) => globalThis.clearTimeout(handle as number)
	};
	const pointers = new Map<number, Tracked>();
	let scale = 1;
	/** 'single': ein Zeiger; 'pinch': zwei; 'ignore': Rest einer beendeten Mehrfingergeste. */
	let phase: 'idle' | 'single' | 'pinch' | 'ignore' = 'idle';
	let down: { x: number; y: number; time: number; edges: Edges } | undefined;
	let last: Tracked = { x: 0, y: 0 };
	let moved = false;
	let pinch: { distance: number; scale: number; mid: Tracked } | undefined;
	let pending: PendingTap | undefined;
	/** Zeitgeber des langen Drückens und ob er ausgelöst hat (dann zählt das Loslassen nicht mehr). */
	let longHandle: unknown;
	let longFired = false;

	const webtoon = (): boolean => config.direction === 'webtoon';
	const doubleTapEnabled = (): boolean => config.doubleTapZoom && !webtoon();

	function clampScale(value: number): number {
		return Math.min(Math.max(value, 1), config.maxScale);
	}

	function clearLong(): void {
		if (longHandle !== undefined) scheduler.clearTimeout(longHandle);
		longHandle = undefined;
	}

	function runTap(x: number, y: number): void {
		if (config.translateMode || deps.hitsField?.(x, y)) {
			deps.emit({ type: 'translate', x, y, source: 'tap' });
			return;
		}
		const action = tapAction(config, x, y, isZoomed(scale));
		if (action === 'next') deps.emit({ type: 'next' });
		else if (action === 'prev') deps.emit({ type: 'prev' });
		else if (action === 'menu') deps.emit({ type: 'toggleMenu' });
	}

	function clearPending(): void {
		if (pending) scheduler.clearTimeout(pending.handle);
		pending = undefined;
	}

	function flush(): void {
		const tap = pending;
		if (!tap) return;
		clearPending();
		runTap(tap.x, tap.y);
	}

	function onTap(x: number, y: number, time: number): void {
		// Im Übersetzungsmodus gibt es keinen Doppeltipp-Zoom: Der Tipp wirkt sofort.
		if (!doubleTapEnabled() || config.translateMode) {
			runTap(x, y);
			return;
		}
		const first = pending;
		if (
			first &&
			time - first.time <= config.doubleTapMs &&
			Math.hypot(x - first.x, y - first.y) <= config.doubleTapSlop
		) {
			clearPending();
			const target = isZoomed(scale) ? 1 : clampScale(config.doubleTapScale);
			scale = target;
			deps.emit({ type: 'zoom', scale: target, x, y, source: 'doubleTap' });
			return;
		}
		// Ein früherer, unbeantworteter Tipp zählt jetzt als einzelner Tipp.
		flush();
		const handle = scheduler.setTimeout(() => {
			if (pending?.handle === handle) flush();
		}, config.doubleTapMs);
		pending = { x, y, time, handle };
	}

	/** Blätterrichtung eines Wischens oder undefined, wenn es nicht blättert. */
	function swipeAction(dx: number, dy: number, edges: Edges): 'next' | 'prev' | undefined {
		const { direction, swipeMinDistance: min, swipeAxisRatio: ratio } = config;
		const ax = Math.abs(dx);
		const ay = Math.abs(dy);
		const zoomed = isZoomed(scale) || config.overflow;
		if (direction === 'ltr' || direction === 'rtl') {
			if (ax < min || ax < ratio * ay) return undefined;
			// Finger nach links: der Inhalt wandert nach links und gibt die rechte Seite frei.
			if (zoomed && (dx < 0 ? !edges.right : !edges.left)) return undefined;
			const towardsRight = dx > 0;
			return (direction === 'rtl' ? towardsRight : !towardsRight) ? 'next' : 'prev';
		}
		if (direction === 'vertical') {
			if (ay < min || ay < ratio * ax) return undefined;
			if (zoomed && (dy < 0 ? !edges.bottom : !edges.top)) return undefined;
			return dy < 0 ? 'next' : 'prev';
		}
		return undefined;
	}

	function distance(a: Tracked, b: Tracked): number {
		return Math.hypot(a.x - b.x, a.y - b.y);
	}

	function midpoint(a: Tracked, b: Tracked): Tracked {
		return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
	}

	function twoPointers(): [Tracked, Tracked] | undefined {
		const [a, b] = [...pointers.values()];
		return a && b ? [a, b] : undefined;
	}

	function endPinch(): void {
		pinch = undefined;
		if (scale > 1 && !isZoomed(scale)) {
			scale = 1;
			deps.emit({ type: 'zoom', scale: 1, x: last.x, y: last.y, source: 'pinch' });
		}
	}

	return {
		pointerDown(sample) {
			if (sample.button !== undefined && sample.button !== 0) return;
			pointers.set(sample.id, { x: sample.x, y: sample.y });
			if (pointers.size === 1) {
				phase = 'single';
				down = { x: sample.x, y: sample.y, time: sample.time, edges: deps.edges?.() ?? ALL_EDGES };
				last = { x: sample.x, y: sample.y };
				moved = false;
				longFired = false;
				clearLong();
				if (config.longPress) {
					const handle = scheduler.setTimeout(() => {
						if (longHandle !== handle) return;
						longHandle = undefined;
						if (phase !== 'single' || !down || moved || pointers.size !== 1) return;
						longFired = true;
						// Ein noch offener früherer Tipp zählt zuerst, dann folgt das lange Drücken.
						flush();
						deps.emit({ type: 'translate', x: down.x, y: down.y, source: 'longPress' });
					}, config.longPressMs);
					longHandle = handle;
				}
			} else if (pointers.size === 2 && phase !== 'ignore') {
				// Eine zweite Hand beendet jede Einzelgeste und verwirft einen ausstehenden Tipp.
				clearLong();
				clearPending();
				phase = 'pinch';
				const pair = twoPointers();
				if (pair && !webtoon()) {
					pinch = { distance: Math.max(1, distance(...pair)), scale, mid: midpoint(...pair) };
				}
			}
		},

		pointerMove(sample) {
			const tracked = pointers.get(sample.id);
			if (!tracked) return;
			tracked.x = sample.x;
			tracked.y = sample.y;

			if (phase === 'single' && down) {
				if (!moved && Math.hypot(sample.x - down.x, sample.y - down.y) > config.tapSlop) {
					moved = true;
					clearLong();
				}
				const dx = sample.x - last.x;
				const dy = sample.y - last.y;
				last = { x: sample.x, y: sample.y };
				if (moved && (isZoomed(scale) || config.overflow) && !webtoon() && (dx !== 0 || dy !== 0)) {
					deps.emit({ type: 'pan', dx, dy });
				}
			} else if (phase === 'pinch' && pinch) {
				const pair = twoPointers();
				if (!pair) return;
				const mid = midpoint(...pair);
				const dx = mid.x - pinch.mid.x;
				const dy = mid.y - pinch.mid.y;
				pinch.mid = mid;
				last = mid;
				if (dx !== 0 || dy !== 0) deps.emit({ type: 'pan', dx, dy });
				const next = clampScale(pinch.scale * (distance(...pair) / pinch.distance));
				if (Math.abs(next - scale) > 0.001) {
					scale = next;
					deps.emit({ type: 'zoom', scale: next, x: mid.x, y: mid.y, source: 'pinch' });
				}
			}
		},

		pointerUp(sample) {
			if (!pointers.has(sample.id)) return;
			const wasPhase = phase;
			pointers.delete(sample.id);

			clearLong();
			if (wasPhase === 'single' && down && longFired) {
				// Das lange Drücken hat die Geste schon beantwortet: kein Tippen, kein Wischen.
				longFired = false;
				down = undefined;
				phase = 'idle';
			} else if (wasPhase === 'single' && down) {
				const start = down;
				down = undefined;
				phase = 'idle';
				const dx = sample.x - start.x;
				const dy = sample.y - start.y;
				const quick = sample.time - start.time <= config.tapMaxMs;
				if (!moved && quick) {
					onTap(sample.x, sample.y, sample.time);
				} else if (moved) {
					// Ein Wischen beendet auch einen offenen Tipp: erst auflösen, dann blättern.
					flush();
					const action = swipeAction(dx, dy, start.edges);
					if (action) deps.emit({ type: action });
				}
			} else if (wasPhase === 'pinch') {
				endPinch();
				phase = pointers.size === 0 ? 'idle' : 'ignore';
			} else if (pointers.size === 0) {
				phase = 'idle';
			}
		},

		pointerCancel(id) {
			clearLong();
			longFired = false;
			if (id === undefined) pointers.clear();
			else pointers.delete(id);
			if (phase === 'pinch') endPinch();
			if (pointers.size === 0) {
				phase = 'idle';
				down = undefined;
				pinch = undefined;
			} else if (phase === 'single') {
				phase = 'ignore';
			}
		},

		setScale(value) {
			scale = clampScale(value);
		},
		scale: () => scale,

		configure(changes) {
			config = { ...config, ...changes };
		},

		flush,

		dispose() {
			clearLong();
			longFired = false;
			clearPending();
			pointers.clear();
			phase = 'idle';
			down = undefined;
			pinch = undefined;
		}
	};
}

// ---- DOM-Anbindung ----------------------------------------------------------------------------

/** touch-action für den Anzeigebereich: Webtoon lässt vertikales Scrollen zu, sonst gehört alles uns. */
export function touchActionFor(direction: ReadingDirection): 'none' | 'pan-y' {
	return direction === 'webtoon' ? 'pan-y' : 'none';
}

/** Das Wenige, was die Anbindung vom Element braucht (erleichtert Tests ohne DOM). */
export interface GestureTarget {
	addEventListener(type: string, listener: (event: Event) => void, options?: unknown): void;
	removeEventListener(type: string, listener: (event: Event) => void, options?: unknown): void;
	style: { touchAction: string };
}

/**
 * Unterdrückt Safaris eigene Gesten im Reader: gesturestart/-change/-end (Seitenzoom per Pinch),
 * Doppeltipp-Zoom und das Kontextmenü beim langen Drücken. Zusammen mit touch-action ergibt das eine
 * Oberfläche, die nur uns gehört. Gibt eine Funktion zum Aufräumen zurück.
 */
export function suppressBrowserGestures(
	target: GestureTarget,
	direction: ReadingDirection = 'ltr'
): () => void {
	target.style.touchAction = touchActionFor(direction);
	const prevent = (event: Event): void => {
		if (event.cancelable) event.preventDefault();
	};
	const types = ['gesturestart', 'gesturechange', 'gestureend', 'dblclick', 'contextmenu'];
	for (const type of types) target.addEventListener(type, prevent, { passive: false });
	return () => {
		for (const type of types) target.removeEventListener(type, prevent);
	};
}

/** Ein Element mit Größenabfrage und Zeigererfassung, wie es ein HTMLElement bietet. */
export interface PointerSurface extends GestureTarget {
	getBoundingClientRect(): { left: number; top: number; width: number; height: number };
	setPointerCapture?(id: number): void;
}

interface PointerLike extends Event {
	pointerId: number;
	clientX: number;
	clientY: number;
	button: number;
}

/**
 * Verbindet ein Element mit dem Automaten: übersetzt Pointer Events in Samples, meldet die Größe
 * des Anzeigebereichs und unterdrückt die Safari-Eigenheiten. Gibt eine Funktion zum Aufräumen zurück.
 */
export function attachGestures(
	surface: PointerSurface,
	recognizer: GestureRecognizer,
	direction: ReadingDirection = 'ltr'
): () => void {
	const stopSuppress = suppressBrowserGestures(surface, direction);
	const sample = (event: Event): PointerSample => {
		const e = event as PointerLike;
		const rect = surface.getBoundingClientRect();
		return {
			id: e.pointerId,
			x: e.clientX - rect.left,
			y: e.clientY - rect.top,
			time: e.timeStamp,
			button: e.button
		};
	};
	const sync = (): void => {
		const rect = surface.getBoundingClientRect();
		recognizer.configure({ viewport: { width: rect.width, height: rect.height } });
	};
	const handlers: Record<string, (event: Event) => void> = {
		pointerdown(event) {
			sync();
			const s = sample(event);
			surface.setPointerCapture?.(s.id);
			recognizer.pointerDown(s);
		},
		pointermove: (event) => recognizer.pointerMove(sample(event)),
		pointerup: (event) => recognizer.pointerUp(sample(event)),
		pointercancel: (event) => recognizer.pointerCancel((event as PointerLike).pointerId)
	};
	for (const [type, handler] of Object.entries(handlers)) surface.addEventListener(type, handler);
	return () => {
		for (const [type, handler] of Object.entries(handlers)) {
			surface.removeEventListener(type, handler);
		}
		stopSuppress();
	};
}
