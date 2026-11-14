// Einheitliche Fehlerklassen des Kavita-Clients (T-104).
// Die Oberfläche entscheidet anhand der Klasse (nie anhand des Texts), was sie anzeigt oder tut:
//   OfflineError       -> aus dem lokalen Cache bedienen, später erneut versuchen
//   UnauthorizedError  -> Key ungültig oder abgelaufen, zur Einrichtung führen
//   NotFoundError      -> Inhalt existiert (nicht mehr) auf dem Server
//   ServerError        -> Kavita oder der Proxy meldet einen Fehler (5xx), Wiederholung mit Abstand
//
// Fehlertexte enthalten weder Auth Key noch Query-Parameter noch Antwortinhalte (AGENTS.md).

export class KavitaApiError extends Error {
	/** HTTP-Status, falls eine Antwort vorlag. */
	readonly status: number | undefined;

	constructor(message: string, status?: number, options?: ErrorOptions) {
		super(message, options);
		this.name = new.target.name;
		this.status = status;
	}
}

/** Keine Antwort erhalten: Gerät offline, Server nicht erreichbar oder Zeitlimit überschritten. */
export class OfflineError extends KavitaApiError {}

/** Das Zeitlimit lief ab. Zählt als OfflineError, weil der Server praktisch nicht erreichbar war. */
export class RequestTimeoutError extends OfflineError {}

/** 401 oder 403: Key fehlt, ist ungültig oder abgelaufen. */
export class UnauthorizedError extends KavitaApiError {}

/** 404: Der Inhalt existiert nicht (mehr). */
export class NotFoundError extends KavitaApiError {}

/** 5xx oder eine nicht auswertbare Antwort. */
export class ServerError extends KavitaApiError {}

/** Übrige 4xx-Antworten (400, 409, 429 ...): die Anfrage wurde abgelehnt. */
export class ClientError extends KavitaApiError {}

/** Wurde die Anfrage vom Aufrufer abgebrochen? (kein Fehler des Servers, daher keine eigene Klasse) */
export function isAbortError(error: unknown): boolean {
	return error instanceof DOMException && error.name === 'AbortError';
}

/** Wählt die Fehlerklasse zu einem HTTP-Status ab 400. `where` ist z. B. "GET /api/Health". */
export function errorForStatus(status: number, where: string): KavitaApiError {
	const text = `${where} lieferte Status ${status}`;
	if (status === 401 || status === 403) return new UnauthorizedError(text, status);
	if (status === 404) return new NotFoundError(text, status);
	if (status >= 500) return new ServerError(text, status);
	return new ClientError(text, status);
}
