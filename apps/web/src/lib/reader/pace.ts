// Lesetempo (T-610, FR-615): Seiten pro Stunde aus den lokalen Lesezeiten.
//
// Der Reader meldet bei jedem Seitenwechsel die Zeit seit dem vorigen. Zeiten, die zu kurz (Durchblättern)
// oder zu lang sind (das iPad lag zur Seite), zählen nicht. Aus der Summe ergibt sich das Tempo; solange
// zu wenig gemessen ist, gilt ein Standardwert. Alles bleibt lokal (Tabelle settings, "reading.pace").

import type { Repos } from '#lib/storage/repos/index.ts';

export const PACE_KEY = 'reading.pace';

/** Standardtempo, solange nicht genug gemessen ist (Comicseiten, grob eine Seite je 45 Sekunden). */
export const DEFAULT_PAGES_PER_HOUR = 80;
export const MIN_PAGES_PER_HOUR = 10;
export const MAX_PAGES_PER_HOUR = 600;

/** Kürzere Abstände zwischen zwei Seitenwechseln gelten als Durchblättern und zählen nicht. */
export const MIN_PAGE_MS = 1_500;
/** Längere Abstände gelten als Pause und zählen nicht. */
export const MAX_PAGE_MS = 3 * 60_000;
/** Mindestens so viel Messung, bevor das Tempo vom Standard abweicht. */
export const MIN_SAMPLE_PAGES = 20;
export const MIN_SAMPLE_MS = 5 * 60_000;
/** Ab dieser Menge wird die Messung gestaucht, damit neues Verhalten schnell Gewicht bekommt. */
const WINDOW_PAGES = 2_000;

export interface PaceState {
	/** Gezählte Seiten. */
	pages: number;
	/** Gelesene Zeit dafür in ms. */
	ms: number;
}

export const EMPTY_PACE: PaceState = { pages: 0, ms: 0 };

/** Bucht einen Seitenwechsel nach `deltaMs` Millisekunden seit dem vorigen. */
export function recordPage(state: PaceState, deltaMs: number): PaceState {
	if (!Number.isFinite(deltaMs) || deltaMs < MIN_PAGE_MS || deltaMs > MAX_PAGE_MS) return state;
	let pages = state.pages + 1;
	let ms = state.ms + deltaMs;
	if (pages > WINDOW_PAGES) {
		// Älteres Gewicht halbieren (gleitendes Fenster).
		pages = Math.round(pages / 2);
		ms = Math.round(ms / 2);
	}
	return { pages, ms };
}

/** Seiten pro Stunde: gemessen, sonst der Standard; immer im Bereich 10 bis 600. */
export function pagesPerHour(state: PaceState, fallback = DEFAULT_PAGES_PER_HOUR): number {
	if (state.pages < MIN_SAMPLE_PAGES || state.ms < MIN_SAMPLE_MS) return fallback;
	const measured = (state.pages / state.ms) * 3_600_000;
	return Math.round(Math.min(MAX_PAGES_PER_HOUR, Math.max(MIN_PAGES_PER_HOUR, measured)));
}

/** Woher das Tempo stammt (für die Anzeige "gemessen" oder "geschätzt"). */
export function paceIsMeasured(state: PaceState): boolean {
	return state.pages >= MIN_SAMPLE_PAGES && state.ms >= MIN_SAMPLE_MS;
}

export function parsePace(raw: unknown): PaceState {
	if (typeof raw !== 'object' || raw === null) return { ...EMPTY_PACE };
	const r = raw as Record<string, unknown>;
	const ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
	return ok(r.pages) && ok(r.ms) ? { pages: r.pages, ms: r.ms } : { ...EMPTY_PACE };
}

export async function loadPace(repos: Pick<Repos, 'settings'>): Promise<PaceState> {
	return parsePace(await repos.settings.get(PACE_KEY));
}

export async function savePace(repos: Pick<Repos, 'settings'>, state: PaceState): Promise<void> {
	await repos.settings.set(PACE_KEY, state);
}

/** Merkt sich die Zeit seit dem vorigen Seitenwechsel (Reader). */
export interface PaceRecorder {
	/** Beim Seitenwechsel aufrufen. */
	turn(): void;
	/** Beim Verlassen des Kapitels: der nächste Wechsel beginnt ohne Vorgänger. */
	reset(): void;
}

export function createPaceRecorder(deps: {
	now(): number;
	load(): Promise<PaceState>;
	save(state: PaceState): Promise<void>;
}): PaceRecorder {
	let last: number | undefined;
	let state: PaceState | undefined;
	let chain: Promise<void> = Promise.resolve();

	return {
		turn() {
			const now = deps.now();
			const delta = last === undefined ? NaN : now - last;
			last = now;
			if (!Number.isFinite(delta)) return;
			// Hintereinander ausführen, damit zwei schnelle Wechsel sich nicht überschreiben.
			chain = chain
				.then(async () => {
					state ??= await deps.load();
					const next = recordPage(state, delta);
					if (next !== state) {
						state = next;
						await deps.save(next);
					}
				})
				.catch(() => undefined);
		},
		reset() {
			last = undefined;
		}
	};
}
