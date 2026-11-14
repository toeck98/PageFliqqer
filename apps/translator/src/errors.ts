// Fehler des Dienstes. Jeder trägt einen HTTP-Status und einen festen Code; die Meldung ist ein fester
// Text und enthält nie Schlüssel, URLs oder Inhalte aus Anfragen (AGENTS.md).

export class HttpError extends Error {
	readonly status: number;
	readonly code: string;

	constructor(status: number, code: string, message: string) {
		super(message);
		this.name = 'HttpError';
		this.status = status;
		this.code = code;
	}
}

export const errors = {
	unauthorized: () => new HttpError(401, 'unauthorized', 'Auth Key fehlt oder ist ungültig.'),
	badRequest: (message: string) => new HttpError(400, 'bad_request', message),
	notFound: () => new HttpError(404, 'page_not_found', 'Seite nicht gefunden.'),
	unprocessable: () =>
		new HttpError(422, 'model_response_invalid', 'Die Antwort des Modells ist nicht verwertbar.'),
	imageTooLarge: () => new HttpError(422, 'image_too_large', 'Das Seitenbild ist zu groß.'),
	imageUnreadable: () => new HttpError(422, 'image_unreadable', 'Das Seitenbild ist nicht lesbar.'),
	limitReached: () => new HttpError(429, 'daily_limit_reached', 'Das Tageslimit ist erreicht.'),
	disabled: () =>
		new HttpError(503, 'translation_disabled', 'Die Übersetzung ist nicht konfiguriert.'),
	providerUnavailable: () =>
		new HttpError(503, 'provider_unavailable', 'Der Übersetzungsanbieter ist nicht erreichbar.'),
	kavitaUnavailable: () => new HttpError(503, 'kavita_unavailable', 'Kavita ist nicht erreichbar.')
};

/** Das Modell hat etwas geliefert, das kein JSON ist; der Dienst wiederholt einmal. */
export class ModelOutputError extends Error {
	constructor() {
		super('Modellantwort ist kein JSON');
		this.name = 'ModelOutputError';
	}
}

/** Der Anbieter war nicht erreichbar oder hat die Anfrage abgelehnt (Netz, Zeitlimit, 4xx/5xx). */
export class ProviderUnavailableError extends Error {
	constructor() {
		super('Anbieter nicht erreichbar');
		this.name = 'ProviderUnavailableError';
	}
}
