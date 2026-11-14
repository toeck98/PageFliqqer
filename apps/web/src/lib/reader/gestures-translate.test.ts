import { describe, expect, it } from 'vitest';
import {
	createGestureRecognizer,
	type GestureConfig,
	type GestureDeps,
	type GestureEvent,
	type Scheduler
} from './gestures.ts';

// Abgrenzung von Tippen, langem Drücken und Wischen im Übersetzungsmodus (T-704, FR-801, FR-802).
// Virtuelle Uhr wie in gestures.test.ts: Zeitgeber und Ereigniszeit laufen gemeinsam.

function rig(config: Partial<GestureConfig> = {}, hitsField?: GestureDeps['hitsField']) {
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
		{ emit: (e) => events.push(e), scheduler, hitsField },
		{ viewport: { width: 900, height: 600 }, ...config }
	);
	const advance = (ms: number): void => {
		now += ms;
		for (const [handle, timer] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
			if (timer.at <= now) {
				timers.delete(handle);
				timer.fn();
			}
		}
	};
	const pointer = (id = 1) => ({
		down: (x: number, y: number) => recognizer.pointerDown({ id, x, y, time: now }),
		move: (x: number, y: number) => recognizer.pointerMove({ id, x, y, time: now }),
		up: (x: number, y: number) => recognizer.pointerUp({ id, x, y, time: now })
	});
	const tap = (x: number, y: number, hold = 50): void => {
		const p = pointer();
		p.down(x, y);
		advance(hold);
		p.up(x, y);
	};
	const swipe = (from: [number, number], to: [number, number], ms = 120): void => {
		const p = pointer();
		p.down(...from);
		for (let i = 1; i <= 6; i++) {
			advance(ms / 6);
			p.move(from[0] + ((to[0] - from[0]) * i) / 6, from[1] + ((to[1] - from[1]) * i) / 6);
		}
		p.up(...to);
	};
	return { recognizer, events, advance, pointer, tap, swipe };
}

const RIGHT_ZONE: [number, number] = [800, 300];
const CENTER: [number, number] = [450, 300];

describe('Übersetzungsmodus: Tippen', () => {
	it('ein Tipp meldet translate sofort, auch in der Tippzone, und blättert nicht', () => {
		const { events, tap } = rig({ translateMode: true });
		tap(...RIGHT_ZONE);
		expect(events).toEqual([{ type: 'translate', x: 800, y: 300, source: 'tap' }]);
	});

	it('ein Tipp in der Mitte blendet das Menü nicht ein', () => {
		const { events, tap } = rig({ translateMode: true });
		tap(...CENTER);
		expect(events.map((e) => e.type)).toEqual(['translate']);
	});

	it('es gibt keinen Doppeltipp-Zoom und keine Wartezeit: zwei Tipps sind zwei Anfragen', () => {
		const { events, tap, advance } = rig({ translateMode: true, doubleTapZoom: true });
		tap(...CENTER);
		advance(80);
		tap(...CENTER);
		expect(events.map((e) => e.type)).toEqual(['translate', 'translate']);
	});

	it('außerhalb des Modus bleibt alles beim Alten: Tippzone blättert', () => {
		const { events, tap, advance } = rig({ doubleTapZoom: false });
		tap(...RIGHT_ZONE);
		advance(400);
		expect(events).toEqual([{ type: 'next' }]);
	});
});

describe('Übersetzungsmodus: Wischen', () => {
	it('Wischen blättert weiter wie sonst und übersetzt nicht', () => {
		const { events, swipe } = rig({ translateMode: true });
		swipe([700, 300], [200, 300]);
		expect(events).toEqual([{ type: 'next' }]);
	});

	it('Wischen nach rechts blättert zurück', () => {
		const { events, swipe } = rig({ translateMode: true });
		swipe([200, 300], [700, 300]);
		expect(events).toEqual([{ type: 'prev' }]);
	});

	it('ein Zug, der langsam beginnt, löst kein langes Drücken aus, sobald er sich bewegt', () => {
		const { events, pointer, advance } = rig({ translateMode: true, longPress: true });
		const p = pointer();
		p.down(700, 300);
		advance(200);
		p.move(500, 300);
		advance(600); // länger als longPressMs, aber der Finger hat sich bewegt
		p.up(200, 300);
		expect(events).toEqual([{ type: 'next' }]);
	});
});

describe('Langes Drücken', () => {
	it('meldet translate nach longPressMs, schon beim Halten', () => {
		const { events, pointer, advance } = rig({ longPress: true, longPressMs: 500 });
		const p = pointer();
		p.down(300, 200);
		advance(499);
		expect(events).toEqual([]);
		advance(2);
		expect(events).toEqual([{ type: 'translate', x: 300, y: 200, source: 'longPress' }]);
		p.up(300, 200);
	});

	it('wirkt auch außerhalb des Übersetzungsmodus', () => {
		const { events, pointer, advance } = rig({ longPress: true, translateMode: false });
		const p = pointer();
		p.down(800, 300);
		advance(600);
		p.up(800, 300);
		expect(events.map((e) => e.type)).toEqual(['translate']);
	});

	it('nach dem langen Drücken folgt beim Loslassen weder Tippen noch Blättern', () => {
		const { events, pointer, advance } = rig({ longPress: true, doubleTapZoom: false });
		const p = pointer();
		p.down(800, 300); // rechte Tippzone: sonst "next"
		advance(700);
		p.up(800, 300);
		advance(400);
		expect(events.map((e) => e.type)).toEqual(['translate']);
	});

	it('ein kurzer Tipp löst kein langes Drücken aus', () => {
		const { events, tap, advance } = rig({ longPress: true, doubleTapZoom: false });
		tap(...RIGHT_ZONE, 120);
		advance(1000);
		expect(events).toEqual([{ type: 'next' }]);
	});

	it('Bewegung über die Tippschwelle bricht das lange Drücken ab', () => {
		const { events, pointer, advance } = rig({ longPress: true });
		const p = pointer();
		p.down(300, 200);
		advance(200);
		p.move(300 + 30, 200);
		advance(600);
		p.up(330, 200);
		expect(events.some((e) => e.type === 'translate')).toBe(false);
	});

	it('kleines Zittern innerhalb der Tippschwelle zählt noch als Halten', () => {
		const { events, pointer, advance } = rig({ longPress: true, tapSlop: 10 });
		const p = pointer();
		p.down(300, 200);
		advance(200);
		p.move(305, 203);
		advance(400);
		expect(events).toEqual([{ type: 'translate', x: 300, y: 200, source: 'longPress' }]);
		p.up(305, 203);
	});

	it('eine zweite Hand (Pinch) bricht das lange Drücken ab', () => {
		const { events, pointer, advance } = rig({ longPress: true });
		const a = pointer(1);
		const b = pointer(2);
		a.down(300, 200);
		advance(200);
		b.down(500, 200);
		advance(700);
		a.up(300, 200);
		b.up(500, 200);
		expect(events.some((e) => e.type === 'translate')).toBe(false);
	});

	it('Abbruch des Zeigers (pointercancel) verwirft das lange Drücken', () => {
		const { events, pointer, advance, recognizer } = rig({ longPress: true });
		pointer().down(300, 200);
		advance(200);
		recognizer.pointerCancel(1);
		advance(700);
		expect(events).toEqual([]);
	});

	it('ohne die Option longPress gibt es kein langes Drücken', () => {
		const { events, pointer, advance } = rig({ longPress: false });
		const p = pointer();
		p.down(300, 200);
		advance(900);
		p.up(300, 200);
		expect(events).toEqual([]);
	});

	it('nach einem langen Drücken ist die nächste Geste wieder normal', () => {
		const { events, pointer, advance, tap } = rig({ longPress: true, doubleTapZoom: false });
		const p = pointer();
		p.down(300, 200);
		advance(700);
		p.up(300, 200);
		events.length = 0;
		tap(...RIGHT_ZONE);
		advance(400);
		expect(events).toEqual([{ type: 'next' }]);
	});
});

describe('Tippen auf ein Übersetzungsfeld außerhalb des Modus', () => {
	it('ein Tipp auf ein Feld meldet translate statt der Tippzone', () => {
		const { events, tap, advance } = rig({ doubleTapZoom: false }, (x) => x > 700);
		tap(...RIGHT_ZONE);
		advance(400);
		expect(events).toEqual([{ type: 'translate', x: 800, y: 300, source: 'tap' }]);
	});

	it('ein Tipp neben dem Feld verhält sich wie sonst', () => {
		const { events, tap, advance } = rig({ doubleTapZoom: false }, (x) => x > 700);
		tap(...CENTER);
		advance(400);
		expect(events).toEqual([{ type: 'toggleMenu' }]);
	});
});
