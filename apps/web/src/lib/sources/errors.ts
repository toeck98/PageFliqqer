// Fehlerklassen für alle Quellen. Die Klassen stammen aus kavita-api und sind quellenneutral genug
// (nach HTTP-Status gegliedert); weitere Quellen werfen dieselben Klassen. Außerhalb von
// lib/sources/ wird kavita-api nie importiert (ESLint-Regel), deshalb der Umweg über dieses Modul.
//
// Die Oberfläche entscheidet anhand der Klasse (nie anhand des Texts):
//   OfflineError      -> aus dem lokalen Cache bedienen, später erneut versuchen
//   UnauthorizedError -> Key ungültig oder abgelaufen, zur Einrichtung führen
//   NotFoundError     -> Inhalt existiert (nicht mehr) in der Quelle
//   ServerError       -> Quelle oder Proxy meldet einen Fehler (5xx), Wiederholung mit Abstand

export {
	KavitaApiError as SourceError,
	ClientError,
	NotFoundError,
	OfflineError,
	RequestTimeoutError,
	ServerError,
	UnauthorizedError,
	isAbortError
} from '@pagefliqqer/kavita-api';
export { UnsupportedError } from './types.ts';

import { OfflineError } from '@pagefliqqer/kavita-api';

/** Zählt der Fehler als "kein Netz" (Anzeige aus dem Cache statt Fehlermeldung)? */
export function isOfflineError(error: unknown): boolean {
	return error instanceof OfflineError;
}
