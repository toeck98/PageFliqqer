import { describe, expect, it } from 'vitest';
import { WakeLockController, type WakeLockSentinelLike } from '#lib/app/wake-lock.ts';
import { startKeepAwake } from './keep-awake.ts';

function fakeSentinel(): WakeLockSentinelLike & { releaseCalls: number } {
	let released = false;
	return {
		get released() {
			return released;
		},
		releaseCalls: 0,
		async release() {
			this.releaseCalls++;
			released = true;
		},
		addEventListener: () => undefined
	};
}

function setup(visible = true) {
	const sentinels: ReturnType<typeof fakeSentinel>[] = [];
	let isVisible = visible;
	const lock = new WakeLockController(
		{
			request: async () => {
				const s = fakeSentinel();
				sentinels.push(s);
				return s;
			},
			isVisible: () => isVisible
		},
		false
	);
	const listeners = new Set<() => void>();
	const target = {
		get visibilityState() {
			return isVisible ? 'visible' : 'hidden';
		},
		addEventListener: (_t: string, fn: () => void) => listeners.add(fn),
		removeEventListener: (_t: string, fn: () => void) => listeners.delete(fn)
	} as never;
	const flush = () => new Promise((r) => setTimeout(r, 0));
	return {
		lock,
		target,
		sentinels,
		listeners,
		flush,
		setVisible(v: boolean) {
			isVisible = v;
			for (const l of listeners) l();
		}
	};
}

describe('Display wach halten im Reader (FR-607)', () => {
	it('fordert die Sperre an, wenn die Einstellung an ist', async () => {
		const t = setup();
		startKeepAwake(t.lock, t.target, true);
		await t.flush();
		expect(t.lock.state).toBe('active');
		expect(t.sentinels).toHaveLength(1);
	});

	it('tut nichts, wenn die Einstellung aus ist', async () => {
		const t = setup();
		startKeepAwake(t.lock, t.target, false);
		await t.flush();
		expect(t.lock.state).toBe('disabled');
		expect(t.sentinels).toHaveLength(0);
	});

	it('gibt die Sperre beim Verlassen des Readers wieder frei', async () => {
		const t = setup();
		const awake = startKeepAwake(t.lock, t.target, true);
		await t.flush();
		await awake.dispose();
		expect(t.sentinels[0]?.released).toBe(true);
		expect(t.lock.state).toBe('disabled');
		expect(t.listeners.size).toBe(0);
	});

	it('dispose ist mehrfach aufrufbar und gibt nur einmal frei', async () => {
		const t = setup();
		const awake = startKeepAwake(t.lock, t.target, true);
		await t.flush();
		await awake.dispose();
		await awake.dispose();
		expect(t.sentinels[0]?.releaseCalls).toBe(1);
	});

	it('schaltet über die Einstellung ein und aus, solange der Reader offen ist', async () => {
		const t = setup();
		const awake = startKeepAwake(t.lock, t.target, false);
		await t.flush();
		await awake.setEnabled(true);
		expect(t.lock.state).toBe('active');
		await awake.setEnabled(false);
		expect(t.sentinels[0]?.released).toBe(true);
	});

	it('holt die Sperre bei der Rückkehr in den Vordergrund neu', async () => {
		const t = setup();
		startKeepAwake(t.lock, t.target, true);
		await t.flush();
		t.setVisible(false);
		await t.flush();
		expect(t.sentinels[0]?.released).toBe(true);
		t.setVisible(true);
		await t.flush();
		expect(t.sentinels).toHaveLength(2);
		expect(t.lock.state).toBe('active');
	});

	it('eine Einstellung nach dem Verlassen ändert nichts mehr', async () => {
		const t = setup();
		const awake = startKeepAwake(t.lock, t.target, true);
		await t.flush();
		await awake.dispose();
		await awake.setEnabled(true);
		expect(t.sentinels).toHaveLength(1);
		expect(t.lock.state).toBe('disabled');
	});
});
