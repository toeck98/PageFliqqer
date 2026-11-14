// Live-Abfragen: Das Ergebnis aktualisiert sich, sobald sich die gelesenen Tabellen ändern (Dexie liveQuery).
//
// `live()` liefert ein Objekt mit `subscribe`, das dem Svelte-Store-Vertrag genügt; es funktioniert also
// auch mit `$live` in Komponenten. Für neuen Code ist `liveState` in live.svelte.ts vorgesehen
// (Runes, AGENTS.md).

import { liveQuery } from 'dexie';

export interface Subscribable<T> {
	subscribe(run: (value: T) => void): { unsubscribe(): void };
}

/**
 * Beobachtet `querier`. Fehler der Abfrage gehen an `onError`; ohne Handler werden sie verschluckt,
 * damit ein Lesefehler die Oberfläche nicht abstürzen lässt (der Wert bleibt dann der letzte gültige).
 */
export function live<T>(
	querier: () => T | Promise<T>,
	onError?: (error: unknown) => void
): Subscribable<T> {
	// async: Eine synchron werfende Abfrage wird so zum Fehler der Beobachtung statt zu einer ungefangenen Ausnahme.
	const observable = liveQuery(async () => querier());
	return {
		subscribe(run) {
			const subscription = observable.subscribe({ next: run, error: (e) => onError?.(e) });
			return { unsubscribe: () => subscription.unsubscribe() };
		}
	};
}
