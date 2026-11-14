// Tageslimit pro Auth Key und kurzer Zwischenspeicher für die Schlüsselprüfung (T-702).
//
// Beide Strukturen kennen nur den SHA-256 des Schlüssels, nie den Klartext. Der Stand liegt im
// Arbeitsspeicher: Ein Neustart des Dienstes setzt das Tageslimit zurück (bewusst einfach; das Limit
// schützt vor Kosten durch Versehen, nicht vor einem Angreifer mit gültigem Schlüssel).

export interface DailyLimiter {
	readonly limit: number;
	/** Verbraucht eine Einheit. false: Limit erreicht. */
	tryConsume(id: string): boolean;
	/** Gibt eine Einheit zurück (der Anbieter hat nichts geliefert). */
	refund(id: string): void;
	remaining(id: string): number;
}

/** Tageswechsel um 00:00 UTC. */
export function dayOf(date: Date): string {
	return date.toISOString().slice(0, 10);
}

export function createDailyLimiter(
	limit: number,
	now: () => Date = () => new Date()
): DailyLimiter {
	let day = dayOf(now());
	const used = new Map<string, number>();

	function roll(): void {
		const today = dayOf(now());
		if (today !== day) {
			day = today;
			used.clear();
		}
	}

	return {
		limit,
		tryConsume(id) {
			roll();
			const count = used.get(id) ?? 0;
			if (count >= limit) return false;
			used.set(id, count + 1);
			return true;
		},
		refund(id) {
			roll();
			const count = used.get(id) ?? 0;
			if (count > 0) used.set(id, count - 1);
		},
		remaining(id) {
			roll();
			return Math.max(0, limit - (used.get(id) ?? 0));
		}
	};
}

export interface KeyVerdictCache {
	isKnownValid(id: string): boolean;
	markValid(id: string): void;
}

/** Merkt sich geprüfte Schlüssel für höchstens `ttlMs` (Standard 60 s). Nur Treffer, nie Ablehnungen. */
export function createKeyVerdictCache(
	ttlMs = 60_000,
	now: () => number = () => Date.now()
): KeyVerdictCache {
	const valid = new Map<string, number>();
	return {
		isKnownValid(id) {
			const until = valid.get(id);
			if (until === undefined) return false;
			if (until <= now()) {
				valid.delete(id);
				return false;
			}
			return true;
		},
		markValid(id) {
			if (valid.size > 1000) {
				const t = now();
				for (const [key, until] of valid) if (until <= t) valid.delete(key);
				if (valid.size > 1000) valid.clear();
			}
			valid.set(id, now() + ttlMs);
		}
	};
}
