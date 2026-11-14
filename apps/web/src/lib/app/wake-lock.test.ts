import { describe, expect, it, vi } from 'vitest';
import type { EngineStatus } from '#lib/downloads/engine.ts';
import {
	WakeLockController,
	attachForeground,
	bindWakeLockToEngine,
	type VisibilityTarget,
	type WakeLockSentinelLike,
	type WakeLockState
} from './wake-lock.ts';

function sentinel() {
	const listeners: (() => void)[] = [];
	const s = {
		released: false,
		release: vi.fn(async () => {
			s.released = true;
		}),
		addEventListener: (_t: 'release', l: () => void) => void listeners.push(l),
		/** Das System gibt den Lock frei (Seite verborgen). */
		systemRelease() {
			s.released = true;
			for (const l of listeners) l();
		}
	};
	return s satisfies WakeLockSentinelLike & { systemRelease(): void };
}

function setup(options: { enabled?: boolean; visible?: boolean; supported?: boolean } = {}) {
	const state = { visible: options.visible ?? true };
	const granted: ReturnType<typeof sentinel>[] = [];
	const behaviour = { deny: false };
	const request = vi.fn(async () => {
		if (behaviour.deny) throw new DOMException('Stromsparmodus', 'NotAllowedError');
		const s = sentinel();
		granted.push(s);
		return s;
	});
	const lock = new WakeLockController(
		{
			request: options.supported === false ? undefined : request,
			isVisible: () => state.visible
		},
		options.enabled ?? true
	);
	const states: WakeLockState[] = [];
	lock.subscribe((s) => states.push(s));
	return { lock, state, granted, request, behaviour, states };
}

describe('WakeLockController', () => {
	it('fordert den Lock an, solange ein Download läuft, und gibt ihn danach frei', async () => {
		const t = setup();
		expect(t.lock.state).toBe('idle');
		await t.lock.setWanted(true);
		expect(t.lock.state).toBe('active');
		expect(t.request).toHaveBeenCalledTimes(1);
		await t.lock.setWanted(true);
		expect(t.request).toHaveBeenCalledTimes(1);
		await t.lock.setWanted(false);
		expect(t.lock.state).toBe('idle');
		expect(t.granted[0]?.release).toHaveBeenCalled();
		expect(t.states).toEqual(['active', 'idle']);
	});

	it('bleibt aus, wenn der Nutzer ihn abgeschaltet hat, und zeigt das an', async () => {
		const t = setup({ enabled: false });
		expect(t.lock.state).toBe('disabled');
		await t.lock.setWanted(true);
		expect(t.request).not.toHaveBeenCalled();
		expect(t.lock.state).toBe('disabled');
		await t.lock.setEnabled(true);
		expect(t.lock.state).toBe('active');
		await t.lock.setEnabled(false);
		expect(t.lock.state).toBe('disabled');
		expect(t.granted[0]?.released).toBe(true);
	});

	it('meldet "unsupported", wenn der Browser keinen Wake Lock kennt', async () => {
		const t = setup({ supported: false });
		expect(t.lock.supported).toBe(false);
		expect(t.lock.state).toBe('unsupported');
		await t.lock.setWanted(true);
		expect(t.lock.state).toBe('unsupported');
	});

	it('fordert ihn nach der Rückkehr in den Vordergrund erneut an', async () => {
		const t = setup();
		await t.lock.setWanted(true);
		// Hintergrund: Das System gibt den Lock frei.
		t.state.visible = false;
		t.granted[0]?.systemRelease();
		expect(t.lock.state).toBe('idle');
		await t.lock.notifyVisibility();
		expect(t.request).toHaveBeenCalledTimes(1);
		// Vordergrund
		t.state.visible = true;
		await t.lock.notifyVisibility();
		expect(t.request).toHaveBeenCalledTimes(2);
		expect(t.lock.state).toBe('active');
	});

	it('fordert nicht an, solange die Seite verborgen ist', async () => {
		const t = setup({ visible: false });
		await t.lock.setWanted(true);
		expect(t.request).not.toHaveBeenCalled();
	});

	it('merkt eine Ablehnung und versucht es beim nächsten Auslöser erneut', async () => {
		const t = setup();
		t.behaviour.deny = true;
		await t.lock.setWanted(true);
		expect(t.lock.state).toBe('denied');
		t.behaviour.deny = false;
		await t.lock.notifyVisibility();
		expect(t.lock.state).toBe('active');
	});

	it('verwirft eine Antwort, die nach dem Ende des Wunsches eintrifft', async () => {
		let resolve!: (s: WakeLockSentinelLike) => void;
		const late = sentinel();
		const lock = new WakeLockController({
			request: () => new Promise((r) => (resolve = r)),
			isVisible: () => true
		});
		const first = lock.setWanted(true);
		await lock.setWanted(false);
		resolve(late);
		await first;
		expect(late.release).toHaveBeenCalled();
		expect(lock.state).toBe('idle');
	});
});

describe('attachForeground', () => {
	function target(initial: DocumentVisibilityState) {
		const listeners = new Set<() => void>();
		const t = {
			visibilityState: initial,
			addEventListener: (_: 'visibilitychange', l: () => void) => void listeners.add(l),
			removeEventListener: (_: 'visibilitychange', l: () => void) => void listeners.delete(l),
			change(next: DocumentVisibilityState) {
				t.visibilityState = next;
				for (const l of [...listeners]) l();
			},
			listeners
		};
		return t satisfies VisibilityTarget & { change(n: DocumentVisibilityState): void };
	}

	it('meldet die Sichtbarkeit sofort und bei jedem Wechsel an Engine und Wake Lock', () => {
		const engine = { setForeground: vi.fn() };
		const wake = { notifyVisibility: vi.fn(async () => undefined) };
		const doc = target('hidden');
		const detach = attachForeground(engine, doc, wake);
		expect(engine.setForeground).toHaveBeenLastCalledWith(false);
		doc.change('visible');
		expect(engine.setForeground).toHaveBeenLastCalledWith(true);
		doc.change('hidden');
		expect(engine.setForeground).toHaveBeenLastCalledWith(false);
		expect(wake.notifyVisibility).toHaveBeenCalledTimes(3);
		detach();
		expect(doc.listeners.size).toBe(0);
	});
});

describe('bindWakeLockToEngine', () => {
	it('wünscht den Lock nur, solange die Engine arbeitet und nicht angehalten ist', () => {
		let listener: (s: EngineStatus) => void = () => undefined;
		const status: EngineStatus = { halts: [], active: null, working: false };
		const engine = {
			status: () => status,
			subscribe: (l: (s: EngineStatus) => void) => ((listener = l), () => undefined)
		};
		const wake = { setWanted: vi.fn(async () => undefined) };
		bindWakeLockToEngine(engine, wake);
		expect(wake.setWanted).toHaveBeenLastCalledWith(false);
		listener({ halts: [], active: 'kavita:1', working: true });
		expect(wake.setWanted).toHaveBeenLastCalledWith(true);
		listener({ halts: ['foreground'], active: null, working: false });
		expect(wake.setWanted).toHaveBeenLastCalledWith(false);
		listener({ halts: ['offline'], active: null, working: true });
		expect(wake.setWanted).toHaveBeenLastCalledWith(false);
	});
});
