// Uhrenabgleich mit dem Server (T-306, D-11): Die Konfliktregel vergleicht lastModifiedUtc des Servers
// mit dem Zeitstempel der Geräteuhr. Geht die Geräteuhr falsch, würde die Regel falsch entscheiden. Die
// Antwortköpfe der Quelle tragen "Date"; daraus schätzt ServerClock den Versatz (Server minus Gerät).
//
// Der Date-Kopf hat nur Sekundenauflösung, und die Anfrage braucht Zeit. Die Schätzung nimmt den
// Mittelpunkt von Anfrage und Antwort und bevorzugt die Messung mit der kürzesten Laufzeit.

export interface ClockSample {
	offsetMs: number;
	/** Laufzeit der Anfrage; je kürzer, desto genauer. */
	roundTripMs: number;
}

/** Versatz aus einem Date-Kopf und den Gerätezeiten von Anfrage und Antwort; null, wenn unlesbar. */
export function sampleFromDateHeader(
	dateHeader: string | null | undefined,
	requestedAt: number,
	respondedAt: number
): ClockSample | null {
	if (!dateHeader) return null;
	const server = Date.parse(dateHeader);
	if (!Number.isFinite(server)) return null;
	const roundTripMs = Math.max(0, respondedAt - requestedAt);
	// Der Server stempelt irgendwo zwischen Anfrage und Antwort, der Kopf rundet auf Sekunden ab:
	// Mittelpunkt plus eine halbe Sekunde ist die beste Schätzung.
	const deviceMid = requestedAt + roundTripMs / 2;
	return { offsetMs: server + 500 - deviceMid, roundTripMs };
}

/** Ab diesem Versatz gilt die Geräteuhr als merklich falsch (Hinweis im Protokoll). */
export const NOTICEABLE_SKEW_MS = 2 * 60_000;

export class ServerClock {
	#best: ClockSample | null = null;
	readonly #now: () => number;

	constructor(now: () => number = () => Date.now()) {
		this.#now = now;
	}

	/** Versatz (Server minus Gerät) in Millisekunden; 0, solange nichts gemessen ist. */
	get offsetMs(): number {
		return this.#best?.offsetMs ?? 0;
	}

	get measured(): boolean {
		return this.#best !== null;
	}

	/** Die Geräteuhr geht merklich falsch. */
	get skewed(): boolean {
		return Math.abs(this.offsetMs) >= NOTICEABLE_SKEW_MS;
	}

	/** Nimmt eine Messung auf; die mit der kürzesten Laufzeit gilt (bei Gleichstand die neuere). */
	observe(sample: ClockSample | null): void {
		if (!sample) return;
		if (!this.#best || sample.roundTripMs <= this.#best.roundTripMs) this.#best = sample;
	}

	/** Zeit der Geräteuhr in Serverzeit. */
	toServerTime(deviceMs: number): number {
		return deviceMs + this.offsetMs;
	}

	/** Serverzeit in Zeit der Geräteuhr. */
	toDeviceTime(serverMs: number): number {
		return serverMs - this.offsetMs;
	}

	/** Jetzt in Serverzeit. */
	nowServer(): number {
		return this.toServerTime(this.#now());
	}
}

/**
 * Umhüllt fetch so, dass jede Antwort den Date-Kopf an die Uhr meldet. Der Kopf wird nur gelesen; weder
 * Adresse noch Anfrageköpfe (x-api-key) werden angefasst.
 */
export function withClockObservation(
	inner: typeof fetch,
	clock: ServerClock,
	now: () => number = () => Date.now()
): typeof fetch {
	return async (input, init) => {
		const requestedAt = now();
		const response = await inner(input, init);
		clock.observe(sampleFromDateHeader(response.headers.get('Date'), requestedAt, now()));
		return response;
	};
}

/** Die gemeinsame Uhr der App. */
export const serverClock = new ServerClock();
