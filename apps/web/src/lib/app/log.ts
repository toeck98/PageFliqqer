// Zentrales Protokoll (T-605, FR-702, NFR-04): schreibt in die Tabelle `log` (Ringpuffer mit 2.000
// Einträgen) und schwärzt Geheimnisse, bevor etwas gespeichert oder exportiert wird.
//
// Geschwärzt werden
//   - der Auth Key selbst (jede Fundstelle in Texten und Kontextwerten),
//   - Parameter apiKey in Adressen, der Header x-api-key und "Bearer"-Angaben,
//   - Werte unter Schlüsselnamen wie authKey, apiKey, credential, password, token, authorization.
// Die Funktionen sind rein und bekommen ihre Abhängigkeiten eingespeist (NFR-07); `log` unten ist die
// Instanz der App.

import type { Repos } from '#lib/storage/repos/index.ts';
import type { LogLevel, LogRecord } from '#lib/storage/schema.ts';
import { LOG_LIMIT } from '#lib/storage/repos/log.ts';

export const REDACTED = '[geschwärzt]';

/** Geheimnisse kürzer als dies werden nicht als Text gesucht (zu viele Fehlgriffe, z. B. "a"). */
const MIN_SECRET_LENGTH = 6;

/** Schlüsselnamen, deren Wert nie ins Protokoll gehört (ohne Beachtung der Schreibweise). */
const SECRET_KEY_PATTERN =
	/(auth[-_]?key|api[-_]?key|credential|password|passwort|secret|token|authorization)/i;

/** Nach so vielen Schreibvorgängen wird der Ringpuffer gekürzt (spart Abfragen). */
export const TRIM_EVERY = 50;
const MAX_DEPTH = 6;
const MAX_STRING = 2000;

/** Schwärzt bekannte Geheimnisse und typische Fundstellen in einem Text, ohne ihn zu kürzen. */
export function scrubSecrets(text: string, secrets: readonly string[] = []): string {
	let out = text;
	for (const secret of secrets) {
		if (secret.length >= MIN_SECRET_LENGTH) out = out.split(secret).join(REDACTED);
	}
	// ?apiKey=…, &apikey=… in Adressen und Meldungen
	out = out.replace(/([?&;\s"']api[-_]?key=)[^&\s"'#]*/gi, `$1${REDACTED}`);
	// x-api-key: …, x-api-key=…
	out = out.replace(/(x-api-key["']?\s*[:=]\s*["']?)[^\s"',;}]+/gi, `$1${REDACTED}`);
	// Authorization: Bearer …
	out = out.replace(/(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, `$1${REDACTED}`);
	return out;
}

/** Wie scrubSecrets, kürzt aber überlange Texte (Einträge im Protokoll bleiben klein). */
export function redactString(text: string, secrets: readonly string[] = []): string {
	const out = scrubSecrets(text, secrets);
	return out.length > MAX_STRING ? `${out.slice(0, MAX_STRING)}…` : out;
}

/** Schwärzt rekursiv: Werte unter Geheimnis-Schlüsseln entfallen, Texte werden durchsucht. */
export function redactValue(value: unknown, secrets: readonly string[] = [], depth = 0): unknown {
	if (typeof value === 'string') return redactString(value, secrets);
	if (value === null || typeof value !== 'object') {
		return typeof value === 'function' || typeof value === 'symbol' ? undefined : value;
	}
	if (depth >= MAX_DEPTH) return '[…]';
	if (value instanceof Error) {
		return {
			name: value.name,
			message: redactString(value.message, secrets)
		};
	}
	if (Array.isArray(value)) return value.map((item) => redactValue(item, secrets, depth + 1));
	const out: Record<string, unknown> = {};
	for (const [key, item] of Object.entries(value)) {
		out[key] = SECRET_KEY_PATTERN.test(key) ? REDACTED : redactValue(item, secrets, depth + 1);
	}
	return out;
}

export interface LogDeps {
	repos: Pick<Repos, 'log'>;
	/** Bekannte Geheimnisse (Auth Key); wird bei jedem Eintrag gelesen. */
	secrets(): readonly string[] | Promise<readonly string[]>;
	now(): number;
	/** Zusätzlich auf der Konsole ausgeben (nur im Entwicklungsmodus). */
	echo?: (level: LogLevel, line: string) => void;
}

export interface Logger {
	debug(area: string, message: string, context?: Record<string, unknown>): Promise<void>;
	info(area: string, message: string, context?: Record<string, unknown>): Promise<void>;
	warn(area: string, message: string, context?: Record<string, unknown>): Promise<void>;
	error(area: string, message: string, context?: Record<string, unknown>): Promise<void>;
}

/** Ein Logger auf Basis der Tabelle `log`. Schreibfehler werden verschluckt (Protokoll darf nie stören). */
export function createLogger(deps: LogDeps): Logger {
	let sinceTrim = 0;

	async function write(
		level: LogLevel,
		area: string,
		message: string,
		context?: Record<string, unknown>
	): Promise<void> {
		try {
			const secrets = await deps.secrets();
			const safeMessage = redactString(message, secrets);
			const safeContext = context
				? (redactValue(context, secrets) as Record<string, unknown>)
				: undefined;
			await deps.repos.log.add(
				level,
				redactString(area, secrets),
				safeMessage,
				safeContext,
				deps.now()
			);
			deps.echo?.(level, `[${area}] ${safeMessage}`);
			if (++sinceTrim >= TRIM_EVERY) {
				sinceTrim = 0;
				await deps.repos.log.trim(LOG_LIMIT);
			}
		} catch {
			// Das Protokoll ist Zubehör: Ein Fehler beim Schreiben darf die App nie beeinträchtigen.
		}
	}

	return {
		debug: (area, message, context) => write('debug', area, message, context),
		info: (area, message, context) => write('info', area, message, context),
		warn: (area, message, context) => write('warn', area, message, context),
		error: (area, message, context) => write('error', area, message, context)
	};
}

// ---- Unbehandelte Fehler -----------------------------------------------------------------------

interface ErrorTarget {
	addEventListener(type: 'error', listener: (event: ErrorEvent) => void): void;
	addEventListener(
		type: 'unhandledrejection',
		listener: (event: PromiseRejectionEvent) => void
	): void;
	removeEventListener(type: 'error', listener: (event: ErrorEvent) => void): void;
	removeEventListener(
		type: 'unhandledrejection',
		listener: (event: PromiseRejectionEvent) => void
	): void;
}

/** Beschreibung einer abgelehnten Zusage ohne Stapelspur und ohne Inhalte. */
export function describeReason(reason: unknown): { name: string; message: string } {
	if (reason instanceof Error) return { name: reason.name, message: reason.message };
	return { name: 'Rejection', message: typeof reason === 'string' ? reason : String(reason) };
}

/**
 * Fängt unbehandelte Fehler und abgelehnte Zusagen ab und schreibt sie ins Protokoll (Bereich "app").
 * Gibt eine Funktion zurück, die die Beobachter wieder entfernt.
 */
export function installErrorCapture(target: ErrorTarget, logger: Logger): () => void {
	const onError = (event: ErrorEvent) => {
		void logger.error('app', 'uncaught', {
			message: event.message,
			source: event.filename ? event.filename.split('/').pop() : undefined,
			line: event.lineno
		});
	};
	const onRejection = (event: PromiseRejectionEvent) => {
		void logger.error('app', 'unhandled-rejection', describeReason(event.reason));
	};
	target.addEventListener('error', onError);
	target.addEventListener('unhandledrejection', onRejection);
	return () => {
		target.removeEventListener('error', onError);
		target.removeEventListener('unhandledrejection', onRejection);
	};
}

// ---- Export ------------------------------------------------------------------------------------

export interface DiagnosticsInfo {
	appVersion: string;
	serviceWorker: { controlled: boolean; updateWaiting: boolean; cache: string | null };
	online: boolean;
	storage: {
		persisted: boolean | null;
		usageBytes: number | null;
		quotaBytes: number | null;
		downloadedBytes: number;
		downloads: number;
		backend: string | null;
	};
	kavitaVersion: string | null;
	device: {
		userAgent: string;
		language: string;
		standalone: boolean;
		touchPoints: number;
		viewport: string;
	};
	outbox: { pending: number; failing: number };
}

export interface DiagnosticsExport {
	format: 'pagefliqqer-diagnostics';
	version: 1;
	createdAt: string;
	info: DiagnosticsInfo;
	log: Pick<LogRecord, 'ts' | 'level' | 'area' | 'message' | 'context'>[];
}

/**
 * Stellt den Export zusammen. Alles, was hinein soll, geht ein zweites Mal durch die Schwärzung, auch
 * wenn der Eintrag beim Schreiben schon geprüft wurde (Gürtel und Hosenträger, NFR-04). Der Auth Key
 * ist nie Teil von `info`; `secrets` dient nur der Schwärzung.
 */
export function buildDiagnosticsExport(input: {
	info: DiagnosticsInfo;
	entries: readonly LogRecord[];
	secrets: readonly string[];
	now: number;
}): DiagnosticsExport {
	const { secrets } = input;
	return {
		format: 'pagefliqqer-diagnostics',
		version: 1,
		createdAt: new Date(input.now).toISOString(),
		info: redactValue(input.info, secrets) as DiagnosticsInfo,
		log: input.entries.map((entry) => ({
			ts: entry.ts,
			level: entry.level,
			area: redactString(entry.area, secrets),
			message: redactString(entry.message, secrets),
			context: entry.context
				? (redactValue(entry.context, secrets) as Record<string, unknown>)
				: undefined
		}))
	};
}

/** Der Export als Text. */
export function serializeExport(data: DiagnosticsExport, secrets: readonly string[]): string {
	// Die Schwärzung läuft über den fertigen Text noch einmal (ohne Kürzung, das JSON bleibt gültig):
	// Sie findet auch Geheimnisse, die in unerwarteten Feldern stehen.
	return scrubSecrets(JSON.stringify(data, null, 2), secrets);
}

// ---- Instanz der App --------------------------------------------------------------------------

let shared: Logger | undefined;

/** Das Protokoll der App; Geheimnis ist der Auth Key aus der Tabelle auth. */
export function appLogger(repos: Repos, dev = false): Logger {
	shared ??= createLogger({
		repos,
		secrets: async () => {
			const key = await repos.auth.key().catch(() => undefined);
			return key ? [key] : [];
		},
		now: () => Date.now(),
		echo: dev ? (level, line) => console[level === 'debug' ? 'log' : level](line) : undefined
	});
	return shared;
}
