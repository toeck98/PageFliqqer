import { describe, expect, it } from 'vitest';
import {
	DEFAULT_GESTURE_CONFIG,
	attachGestures,
	createGestureRecognizer,
	suppressBrowserGestures,
	tapAction,
	touchActionFor,
	type Edges,
	type GestureConfig,
	type GestureEvent,
	type PointerSurface,
	type Scheduler
} from './gestures.ts';

/** Virtuelle Uhr: Zeitgeber und Ereigniszeit laufen gemeinsam. */
function rig(config: Partial<GestureConfig> = {}, edges?: () => Edges) {
	let now = 0;
	let nextHandle = 1;
	const timers = new Map<number, { at: number; fn: () => void }>();
	const scheduler: Scheduler = {
		setTimeout(fn, ms) {
			const handle = nextHandle++;
			timers.set(handle, { at: now + ms, fn });
			return handle;
		},
		clearTimeout(handle) {
			timers.delete(handle as number);
		}
	};
	const events: GestureEvent[] = [];
	const recognizer = createGestureRecognizer(
		{ emit: (e) => events.push(e), scheduler, edges },
		{ viewport: { width: 900, height: 600 }, ...config }
	);
	const advance = (ms: number): void => {
		now += ms;
		for (const [handle, timer] of [...timers]) {
			if (timer.at <= now) {
				timers.delete(handle);
				timer.fn();
			}
		}
	};
	const at = (id = 1) => ({
		down: (x: number, y: number) => recognizer.pointerDown({ id, x, y, time: now }),
		move: (x: number, y: number) => recognizer.pointerMove({ id, x, y, time: now }),
		up: (x: number, y: number) => recognizer.pointerUp({ id, x, y, time: now })
	});
	/** Tippen: Druck und Loslassen nach `hold` ms. */
	const tap = (x: number, y: number, hold = 50, id = 1): void => {
		const p = at(id);
		p.down(x, y);
		advance(hold);
		p.up(x, y);
	};
	/** Wischen in Schritten. */
	const swipe = (from: [number, number], to: [number, number], ms = 120, id = 1): void => {
		const p = at(id);
		p.down(...from);
		const steps = 6;
		for (let i = 1; i <= steps; i++) {
			advance(ms / steps);
			p.move(from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps);
		}
		p.up(...to);
	};
	const drain = (): GestureEvent[] => events.splice(0);
	return { recognizer, events, drain, advance, at, tap, swipe, now: () => now };
}

const LEFT = 100;
const CENTER = 450;
const RIGHT = 800;
const MIDDLE_Y = 300;

describe('tapAction (Zonen)', () => {
	const view = { width: 900, height: 600 };
	const act = (
		direction: GestureConfig['direction'],
		tapZones: GestureConfig['tapZones'],
		x: number,
		y: number,
		zoomed = false
	) => tapAction({ direction, tapZones, viewport: view }, x, y, zoomed);

	it('sides, ltr: links zurück, rechts vor, Mitte Menü', () => {
		expect(act('ltr', 'sides', LEFT, MIDDLE_Y)).toBe('prev');
		expect(act('ltr', 'sides', RIGHT, MIDDLE_Y)).toBe('next');
		expect(act('ltr', 'sides', CENTER, MIDDLE_Y)).toBe('menu');
	});

	it('sides, rtl: links vor, rechts zurück', () => {
		expect(act('rtl', 'sides', LEFT, MIDDLE_Y)).toBe('next');
		expect(act('rtl', 'sides', RIGHT, MIDDLE_Y)).toBe('prev');
		expect(act('rtl', 'sides', CENTER, MIDDLE_Y)).toBe('menu');
	});

	it('sides, vertikal: oben zurück, unten vor, Mitte Menü', () => {
		expect(act('vertical', 'sides', CENTER, 50)).toBe('prev');
		expect(act('vertical', 'sides', CENTER, 550)).toBe('next');
		expect(act('vertical', 'sides', CENTER, MIDDLE_Y)).toBe('menu');
		expect(act('vertical', 'sides', LEFT, MIDDLE_Y)).toBe('menu');
	});

	it('l-shaped: unten und rechts vor, links zurück, sonst Menü; bei rtl gespiegelt', () => {
		expect(act('ltr', 'l-shaped', CENTER, 550)).toBe('next');
		expect(act('ltr', 'l-shaped', LEFT, 550)).toBe('next');
		expect(act('ltr', 'l-shaped', RIGHT, MIDDLE_Y)).toBe('next');
		expect(act('ltr', 'l-shaped', LEFT, MIDDLE_Y)).toBe('prev');
		expect(act('ltr', 'l-shaped', CENTER, MIDDLE_Y)).toBe('menu');
		expect(act('rtl', 'l-shaped', LEFT, MIDDLE_Y)).toBe('next');
		expect(act('rtl', 'l-shaped', RIGHT, MIDDLE_Y)).toBe('prev');
		expect(act('rtl', 'l-shaped', CENTER, 550)).toBe('next');
	});

	it('off und Webtoon: jeder Tipp ist das Menü', () => {
		expect(act('ltr', 'off', LEFT, MIDDLE_Y)).toBe('menu');
		expect(act('webtoon', 'sides', RIGHT, MIDDLE_Y)).toBe('menu');
	});

	it('gezoomt blättert kein Tipp, nur die Mitte zeigt das Menü', () => {
		expect(act('ltr', 'sides', RIGHT, MIDDLE_Y, true)).toBe('none');
		expect(act('ltr', 'sides', CENTER, MIDDLE_Y, true)).toBe('menu');
	});
});

describe('Tippen', () => {
	it('löst ohne Doppeltipp-Zoom sofort die Zonenaktion aus', () => {
		const r = rig({ doubleTapZoom: false });
		r.tap(RIGHT, MIDDLE_Y);
		expect(r.drain()).toEqual([{ type: 'next' }]);
		r.tap(LEFT, MIDDLE_Y);
		expect(r.drain()).toEqual([{ type: 'prev' }]);
		r.tap(CENTER, MIDDLE_Y);
		expect(r.drain()).toEqual([{ type: 'toggleMenu' }]);
	});

	it('wartet mit Doppeltipp-Zoom das Zeitfenster ab und löst dann genau einmal aus', () => {
		const r = rig();
		r.tap(RIGHT, MIDDLE_Y);
		expect(r.events).toEqual([]);
		r.advance(249);
		expect(r.events).toEqual([]);
		r.advance(2);
		expect(r.drain()).toEqual([{ type: 'next' }]);
		r.advance(1000);
		expect(r.drain()).toEqual([]);
	});

	it('berücksichtigt die Leserichtung', () => {
		const r = rig({ direction: 'rtl', doubleTapZoom: false });
		r.tap(LEFT, MIDDLE_Y);
		expect(r.drain()).toEqual([{ type: 'next' }]);
	});

	it('zählt langes Drücken nicht als Tippen', () => {
		const r = rig({ doubleTapZoom: false });
		r.tap(RIGHT, MIDDLE_Y, 700);
		expect(r.drain()).toEqual([]);
	});

	it('toleriert kleine Bewegung, aber nicht große', () => {
		const r = rig({ doubleTapZoom: false });
		const p = r.at();
		p.down(RIGHT, MIDDLE_Y);
		p.move(RIGHT + 5, MIDDLE_Y + 4);
		p.up(RIGHT + 5, MIDDLE_Y + 4);
		expect(r.drain()).toEqual([{ type: 'next' }]);
		// Große Bewegung ohne genügend Wischstrecke: weder Tippen noch Wischen
		p.down(RIGHT, MIDDLE_Y);
		p.move(RIGHT, MIDDLE_Y + 25);
		p.up(RIGHT, MIDDLE_Y + 25);
		expect(r.drain()).toEqual([]);
	});

	it('ignoriert andere Mausknöpfe', () => {
		const r = rig({ doubleTapZoom: false });
		r.recognizer.pointerDown({ id: 1, x: RIGHT, y: MIDDLE_Y, time: 0, button: 2 });
		r.recognizer.pointerUp({ id: 1, x: RIGHT, y: MIDDLE_Y, time: 20, button: 2 });
		expect(r.drain()).toEqual([]);
	});

	it('gibt einen verzögerten Tipp bei flush sofort aus', () => {
		const r = rig();
		r.tap(RIGHT, MIDDLE_Y);
		r.recognizer.flush();
		expect(r.drain()).toEqual([{ type: 'next' }]);
		r.advance(1000);
		expect(r.drain()).toEqual([]);
	});
});

describe('Doppeltipp', () => {
	it('zoomt auf den Tippunkt und löst keinen Seitenwechsel aus', () => {
		const r = rig();
		r.tap(RIGHT, MIDDLE_Y);
		r.advance(100);
		r.tap(RIGHT + 10, MIDDLE_Y + 5);
		r.advance(1000);
		expect(r.drain()).toEqual([
			{ type: 'zoom', scale: 2.5, x: RIGHT + 10, y: MIDDLE_Y + 5, source: 'doubleTap' }
		]);
		expect(r.recognizer.scale()).toBe(2.5);
	});

	it('zoomt im gezoomten Zustand zurück auf 1', () => {
		const r = rig();
		r.recognizer.setScale(3);
		r.tap(CENTER, MIDDLE_Y);
		r.advance(100);
		r.tap(CENTER, MIDDLE_Y);
		expect(r.drain()).toEqual([
			{ type: 'zoom', scale: 1, x: CENTER, y: MIDDLE_Y, source: 'doubleTap' }
		]);
		expect(r.recognizer.scale()).toBe(1);
	});

	it('wird bei zu langem Abstand zu zwei einzelnen Tipps', () => {
		const r = rig();
		r.tap(RIGHT, MIDDLE_Y);
		r.advance(400);
		r.tap(RIGHT, MIDDLE_Y);
		r.advance(400);
		expect(r.drain()).toEqual([{ type: 'next' }, { type: 'next' }]);
	});

	it('wird bei zu weit auseinanderliegenden Tipps zu zwei einzelnen Tipps', () => {
		const r = rig();
		r.tap(LEFT, MIDDLE_Y);
		r.advance(50);
		r.tap(RIGHT, MIDDLE_Y);
		r.advance(1000);
		expect(r.drain()).toEqual([{ type: 'prev' }, { type: 'next' }]);
	});

	it('ist im Webtoon-Modus aus: Tipp reagiert sofort', () => {
		const r = rig({ direction: 'webtoon' });
		r.tap(RIGHT, MIDDLE_Y);
		expect(r.drain()).toEqual([{ type: 'toggleMenu' }]);
	});

	it('begrenzt die Zoomstufe auf maxScale', () => {
		const r = rig({ doubleTapScale: 9, maxScale: 4 });
		r.tap(CENTER, MIDDLE_Y);
		r.advance(50);
		r.tap(CENTER, MIDDLE_Y);
		expect(r.drain()).toMatchObject([{ type: 'zoom', scale: 4 }]);
	});
});

describe('Wischen', () => {
	it('ltr: Wischen nach links blättert vor, nach rechts zurück', () => {
		const r = rig();
		r.swipe([700, MIDDLE_Y], [300, MIDDLE_Y]);
		expect(r.drain()).toEqual([{ type: 'next' }]);
		r.swipe([300, MIDDLE_Y], [700, MIDDLE_Y]);
		expect(r.drain()).toEqual([{ type: 'prev' }]);
	});

	it('rtl: Wischen nach rechts blättert vor, nach links zurück', () => {
		const r = rig({ direction: 'rtl' });
		r.swipe([300, MIDDLE_Y], [700, MIDDLE_Y]);
		expect(r.drain()).toEqual([{ type: 'next' }]);
		r.swipe([700, MIDDLE_Y], [300, MIDDLE_Y]);
		expect(r.drain()).toEqual([{ type: 'prev' }]);
	});

	it('vertikal: Wischen nach oben blättert vor, nach unten zurück; horizontal tut nichts', () => {
		const r = rig({ direction: 'vertical' });
		r.swipe([CENTER, 500], [CENTER, 100]);
		expect(r.drain()).toEqual([{ type: 'next' }]);
		r.swipe([CENTER, 100], [CENTER, 500]);
		expect(r.drain()).toEqual([{ type: 'prev' }]);
		r.swipe([700, MIDDLE_Y], [300, MIDDLE_Y]);
		expect(r.drain()).toEqual([]);
	});

	it('horizontale Richtungen ignorieren vertikales Wischen und schräge Züge', () => {
		const r = rig();
		r.swipe([CENTER, 500], [CENTER, 100]);
		expect(r.drain()).toEqual([]);
		r.swipe([700, 100], [500, 500]); // eher senkrecht
		expect(r.drain()).toEqual([]);
	});

	it('verlangt eine Mindeststrecke', () => {
		const r = rig();
		r.swipe([500, MIDDLE_Y], [470, MIDDLE_Y]); // 30 px
		expect(r.drain()).toEqual([]);
		r.swipe([500, MIDDLE_Y], [450, MIDDLE_Y]); // 50 px
		expect(r.drain()).toEqual([{ type: 'next' }]);
	});

	it('ist im Webtoon-Modus dem Browser überlassen', () => {
		const r = rig({ direction: 'webtoon' });
		r.swipe([CENTER, 500], [CENTER, 100]);
		r.swipe([700, MIDDLE_Y], [300, MIDDLE_Y]);
		expect(r.drain()).toEqual([]);
	});

	it('löst bei einem Wischen keinen Tipp aus', () => {
		const r = rig({ doubleTapZoom: false });
		r.swipe([700, MIDDLE_Y], [300, MIDDLE_Y]);
		expect(r.drain()).toEqual([{ type: 'next' }]);
	});

	it('löst einen davor offenen Tipp auf, bevor es blättert', () => {
		const r = rig();
		r.tap(CENTER, MIDDLE_Y);
		r.advance(50);
		r.swipe([700, MIDDLE_Y], [300, MIDDLE_Y]);
		expect(r.drain()).toEqual([{ type: 'toggleMenu' }, { type: 'next' }]);
	});

	it('bricht bei pointercancel ohne Ergebnis ab', () => {
		const r = rig();
		const p = r.at();
		p.down(700, MIDDLE_Y);
		p.move(300, MIDDLE_Y);
		r.recognizer.pointerCancel(1);
		p.up(300, MIDDLE_Y);
		expect(r.drain()).toEqual([]);
	});
});

describe('Pinch', () => {
	function pinchOut(r: ReturnType<typeof rig>, factor: number) {
		const a = r.at(1);
		const b = r.at(2);
		a.down(400, 300);
		b.down(500, 300); // Abstand 100, Mittelpunkt (450, 300)
		r.advance(16);
		a.move(450 - 50 * factor, 300);
		b.move(450 + 50 * factor, 300);
		return { a, b, factor };
	}

	it('zoomt um den Mittelpunkt', () => {
		const r = rig();
		pinchOut(r, 2);
		const zooms = r.drain().filter((e) => e.type === 'zoom');
		expect(zooms.length).toBeGreaterThan(0);
		const last = zooms.at(-1);
		expect(last).toMatchObject({ type: 'zoom', source: 'pinch', x: 450, y: 300 });
		expect((last as { scale: number }).scale).toBeCloseTo(2, 5);
		expect(r.recognizer.scale()).toBeCloseTo(2, 5);
	});

	it('begrenzt die Zoomstufe nach oben und unten', () => {
		const r = rig({ maxScale: 3 });
		pinchOut(r, 10);
		expect(r.recognizer.scale()).toBe(3);
		const r2 = rig();
		const a = r2.at(1);
		const b = r2.at(2);
		a.down(300, 300);
		b.down(600, 300);
		a.move(440, 300);
		b.move(460, 300);
		expect(r2.recognizer.scale()).toBe(1);
	});

	it('verschiebt mit dem Mittelpunkt (pan)', () => {
		const r = rig();
		const a = r.at(1);
		const b = r.at(2);
		a.down(400, 300);
		b.down(500, 300);
		a.move(430, 320);
		b.move(530, 320);
		const pans = r.drain().filter((e) => e.type === 'pan');
		const sum = pans.reduce(
			(acc, e) => ({
				dx: acc.dx + (e as { dx: number }).dx,
				dy: acc.dy + (e as { dy: number }).dy
			}),
			{ dx: 0, dy: 0 }
		);
		expect(sum).toEqual({ dx: 30, dy: 20 });
	});

	it('rastet beim Loslassen knapp über 1 auf 1 ein', () => {
		const r = rig();
		const a = r.at(1);
		const b = r.at(2);
		a.down(400, 300);
		b.down(500, 300);
		a.move(399, 300);
		b.move(501, 300); // 1,02-fach: knapp über der Schwelle
		r.drain();
		r.recognizer.setScale(1.01);
		a.up(399, 300);
		expect(r.drain()).toEqual([
			{ type: 'zoom', scale: 1, x: expect.any(Number), y: expect.any(Number), source: 'pinch' }
		]);
		b.up(501, 300);
		expect(r.recognizer.scale()).toBe(1);
	});

	it('löst nach dem Loslassen eines Fingers keine Tipp- oder Wischgeste aus', () => {
		const r = rig({ doubleTapZoom: false });
		const a = r.at(1);
		const b = r.at(2);
		a.down(400, 300);
		b.down(500, 300);
		a.move(300, 300);
		b.move(600, 300);
		r.drain();
		a.up(300, 300);
		b.move(200, 300); // Restfinger zieht weiter
		b.up(200, 300);
		expect(r.drain()).toEqual([]);
		// danach funktioniert Tippen wieder (gezoomt: Mitte zeigt das Menü, die Seite blättert nicht)
		r.tap(RIGHT, MIDDLE_Y);
		expect(r.drain()).toEqual([]);
		r.tap(CENTER, MIDDLE_Y);
		expect(r.drain()).toEqual([{ type: 'toggleMenu' }]);
	});

	it('verwirft einen ausstehenden Tipp, wenn ein zweiter Finger dazukommt', () => {
		const r = rig();
		r.tap(RIGHT, MIDDLE_Y);
		const a = r.at(1);
		const b = r.at(2);
		a.down(400, 300);
		b.down(500, 300);
		r.advance(1000);
		expect(r.drain().filter((e) => e.type === 'next')).toEqual([]);
	});
});

describe('Verschieben (Pan) und Blättern am Rand im Zoom', () => {
	const none: Edges = { left: false, right: false, top: false, bottom: false };

	it('meldet im gezoomten Zustand die Bewegung als pan', () => {
		const r = rig({}, () => none);
		r.recognizer.setScale(2);
		const p = r.at();
		p.down(500, 300);
		p.move(520, 290); // erst Bewegung > tapSlop? 22 px: ja
		p.move(560, 280);
		const pans = r.drain();
		expect(pans).toEqual([
			{ type: 'pan', dx: 20, dy: -10 },
			{ type: 'pan', dx: 40, dy: -10 }
		]);
	});

	it('meldet ohne Zoom kein pan', () => {
		const r = rig();
		const p = r.at();
		p.down(500, 300);
		p.move(520, 290);
		p.move(560, 280);
		expect(r.drain()).toEqual([]);
	});

	it('verschiebt bei überstehendem Inhalt auch ohne Zoom und blättert erst am Rand', () => {
		const r = rig({ overflow: true }, () => none);
		r.swipe([700, MIDDLE_Y], [300, MIDDLE_Y]);
		const events = r.drain();
		expect(events.some((e) => e.type === 'pan')).toBe(true);
		expect(events.some((e) => e.type === 'next')).toBe(false);
		const atEdge = rig({ overflow: true }, () => ({ ...none, right: true }));
		atEdge.swipe([700, MIDDLE_Y], [300, MIDDLE_Y]);
		expect(atEdge.drain().filter((e) => e.type !== 'pan')).toEqual([{ type: 'next' }]);
	});

	it('blättert im Zoom nicht, solange der Inhalt noch nicht am Rand steht', () => {
		const r = rig({}, () => none);
		r.recognizer.setScale(2);
		r.swipe([700, MIDDLE_Y], [300, MIDDLE_Y]);
		expect(r.drain().filter((e) => e.type !== 'pan')).toEqual([]);
	});

	it('blättert im Zoom, wenn der Inhalt zu Beginn der Geste am Rand in Wischrichtung stand', () => {
		const r = rig({}, () => ({ ...none, right: true }));
		r.recognizer.setScale(2);
		r.swipe([700, MIDDLE_Y], [300, MIDDLE_Y]); // nach links: rechte Kante erreicht → weiter
		expect(r.drain().filter((e) => e.type !== 'pan')).toEqual([{ type: 'next' }]);
		// Wischen nach rechts verlangt die linke Kante
		r.swipe([300, MIDDLE_Y], [700, MIDDLE_Y]);
		expect(r.drain().filter((e) => e.type !== 'pan')).toEqual([]);
	});

	it('blättert im Zoom bei rtl am linken Rand zurück beziehungsweise rechten vor', () => {
		const r = rig({ direction: 'rtl' }, () => ({ ...none, left: true }));
		r.recognizer.setScale(2);
		r.swipe([300, MIDDLE_Y], [700, MIDDLE_Y]); // nach rechts, linke Kante: rtl → weiter
		expect(r.drain().filter((e) => e.type !== 'pan')).toEqual([{ type: 'next' }]);
	});

	it('wertet den Rand zu Beginn der Geste, nicht danach', () => {
		let edges = none;
		const r = rig({}, () => edges);
		r.recognizer.setScale(2);
		const p = r.at();
		p.down(700, MIDDLE_Y);
		edges = { ...none, right: true }; // während der Geste erreicht
		p.move(500, MIDDLE_Y);
		p.move(300, MIDDLE_Y);
		p.up(300, MIDDLE_Y);
		expect(r.drain().filter((e) => e.type !== 'pan')).toEqual([]);
	});

	it('vertikal: im Zoom blättert Wischen nach oben nur an der unteren Kante', () => {
		const r = rig({ direction: 'vertical' }, () => ({ ...none, bottom: true }));
		r.recognizer.setScale(2);
		r.swipe([CENTER, 500], [CENTER, 100]);
		expect(r.drain().filter((e) => e.type !== 'pan')).toEqual([{ type: 'next' }]);
		r.swipe([CENTER, 100], [CENTER, 500]);
		expect(r.drain().filter((e) => e.type !== 'pan')).toEqual([]);
	});

	it('Tippen im Zoom blättert nicht', () => {
		const r = rig({ doubleTapZoom: false }, () => none);
		r.recognizer.setScale(2);
		r.tap(RIGHT, MIDDLE_Y);
		expect(r.drain()).toEqual([]);
		r.tap(CENTER, MIDDLE_Y);
		expect(r.drain()).toEqual([{ type: 'toggleMenu' }]);
	});
});

describe('Konfiguration und Aufräumen', () => {
	it('übernimmt neue Richtung und Zonen sofort', () => {
		const r = rig({ doubleTapZoom: false });
		r.recognizer.configure({ direction: 'rtl' });
		r.tap(LEFT, MIDDLE_Y);
		r.recognizer.configure({ tapZones: 'off' });
		r.tap(LEFT, MIDDLE_Y);
		expect(r.drain()).toEqual([{ type: 'next' }, { type: 'toggleMenu' }]);
	});

	it('setScale begrenzt auf den gültigen Bereich', () => {
		const r = rig();
		r.recognizer.setScale(0.2);
		expect(r.recognizer.scale()).toBe(1);
		r.recognizer.setScale(99);
		expect(r.recognizer.scale()).toBe(DEFAULT_GESTURE_CONFIG.maxScale);
	});

	it('dispose verwirft einen ausstehenden Tipp', () => {
		const r = rig();
		r.tap(RIGHT, MIDDLE_Y);
		r.recognizer.dispose();
		r.advance(1000);
		expect(r.drain()).toEqual([]);
	});
});

describe('Safari-Gesten unterdrücken', () => {
	function fakeSurface() {
		const target = new EventTarget();
		const surface = {
			style: { touchAction: '' },
			addEventListener: (t: string, l: (e: Event) => void, o?: unknown) =>
				target.addEventListener(t, l, o as AddEventListenerOptions),
			removeEventListener: (t: string, l: (e: Event) => void) => target.removeEventListener(t, l),
			getBoundingClientRect: () => ({ left: 10, top: 20, width: 900, height: 600 }),
			setPointerCapture: () => undefined
		} satisfies PointerSurface;
		return { target, surface };
	}

	it('liefert touch-action je nach Richtung', () => {
		expect(touchActionFor('ltr')).toBe('none');
		expect(touchActionFor('rtl')).toBe('none');
		expect(touchActionFor('vertical')).toBe('none');
		expect(touchActionFor('webtoon')).toBe('pan-y');
	});

	it('verhindert gesturestart, gesturechange, gestureend, dblclick und contextmenu', () => {
		const { target, surface } = fakeSurface();
		const stop = suppressBrowserGestures(surface);
		expect(surface.style.touchAction).toBe('none');
		for (const type of ['gesturestart', 'gesturechange', 'gestureend', 'dblclick', 'contextmenu']) {
			const event = new Event(type, { cancelable: true });
			target.dispatchEvent(event);
			expect(event.defaultPrevented, type).toBe(true);
		}
		stop();
		const after = new Event('gesturestart', { cancelable: true });
		target.dispatchEvent(after);
		expect(after.defaultPrevented).toBe(false);
	});

	it('übersetzt Pointer Events relativ zum Element und räumt auf', () => {
		const { target, surface } = fakeSurface();
		const events: GestureEvent[] = [];
		const recognizer = createGestureRecognizer(
			{ emit: (e) => events.push(e) },
			{ doubleTapZoom: false }
		);
		const detach = attachGestures(surface, recognizer);
		const fire = (type: string, clientX: number, clientY: number, timeStamp: number) => {
			const event = Object.assign(new Event(type), {
				pointerId: 1,
				clientX,
				clientY,
				button: 0
			});
			Object.defineProperty(event, 'timeStamp', { value: timeStamp });
			target.dispatchEvent(event);
		};
		// Rechte Zone des 900 px breiten Elements (Element beginnt bei x = 10)
		fire('pointerdown', 10 + 800, 20 + 300, 0);
		fire('pointerup', 10 + 800, 20 + 300, 40);
		expect(events).toEqual([{ type: 'next' }]);
		detach();
		fire('pointerdown', 10 + 800, 20 + 300, 100);
		fire('pointerup', 10 + 800, 20 + 300, 140);
		expect(events).toHaveLength(1);
	});
});
