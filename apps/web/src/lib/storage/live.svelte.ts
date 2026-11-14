// Live-Abfrage als Runes-Zustand. Nur während der Komponenteninitialisierung aufrufen (benutzt $effect).
//
//   const lists = liveState(() => repos.readingLists.list(), []);
//   {#each lists.value as list} …
//
// Hängt die Abfrage von reaktiven Werten ab, diese über `deps` angeben: `deps` wird im Effekt gelesen
// und löst bei Änderung ein neues Abonnement aus; der Rückgabewert geht an `querier`.

import { live } from './live.ts';

export interface LiveState<T> {
	readonly value: T;
	/** false, bis die erste Antwort da ist. */
	readonly ready: boolean;
	readonly error: unknown;
}

export function liveState<T, D = void>(
	querier: (deps: D) => T | Promise<T>,
	initial: T,
	deps?: () => D
): LiveState<T> {
	let value = $state(initial);
	let ready = $state(false);
	let error = $state<unknown>(undefined);

	$effect(() => {
		const d = deps ? deps() : (undefined as D);
		const subscription = live(
			() => querier(d),
			(e) => {
				error = e;
			}
		).subscribe((v) => {
			value = v;
			ready = true;
			error = undefined;
		});
		return () => subscription.unsubscribe();
	});

	return {
		get value() {
			return value;
		},
		get ready() {
			return ready;
		},
		get error() {
			return error;
		}
	};
}
