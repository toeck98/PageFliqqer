// Strukturierte Logs ohne Schlüssel (T-702, AGENTS.md: Auth Key nie loggen).
//
// Jede Zeile ist ein JSON-Objekt. Zwei Schutzschichten:
//  1. Felder, deren Name nach Geheimnis klingt (key, token, secret, authorization, password), werden ersetzt.
//  2. Bekannte Geheimnisse (z. B. TRANSLATOR_API_KEY) werden in der fertigen Zeile überall ersetzt.
// Der Auth Key eines Nutzers wird nie übergeben; zur Zuordnung dient `keyId` (Anfang seines SHA-256).

import { createHash } from 'node:crypto';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };
const SENSITIVE_NAME = /key|token|secret|authorization|password|cookie/i;
const REDACTED = '[redacted]';

export interface Logger {
	debug(msg: string, fields?: Record<string, unknown>): void;
	info(msg: string, fields?: Record<string, unknown>): void;
	warn(msg: string, fields?: Record<string, unknown>): void;
	error(msg: string, fields?: Record<string, unknown>): void;
}

export interface LoggerOptions {
	write?: (line: string) => void;
	level?: LogLevel;
	/** Zeichenketten, die in keiner Zeile vorkommen dürfen. */
	secrets?: string[];
	now?: () => Date;
}

function scrub(value: unknown, depth = 0): unknown {
	if (depth > 4) return '[…]';
	if (value instanceof Error) return { name: value.name };
	if (Array.isArray(value)) return value.slice(0, 20).map((item) => scrub(item, depth + 1));
	if (value && typeof value === 'object') {
		const out: Record<string, unknown> = {};
		for (const [name, inner] of Object.entries(value)) {
			out[name] = SENSITIVE_NAME.test(name) ? REDACTED : scrub(inner, depth + 1);
		}
		return out;
	}
	return value;
}

export function createLogger(options: LoggerOptions = {}): Logger {
	const write = options.write ?? ((line: string) => process.stdout.write(`${line}\n`));
	const threshold = ORDER[options.level ?? 'info'];
	const secrets = (options.secrets ?? []).filter((s) => s.length >= 4);
	const now = options.now ?? (() => new Date());

	function emit(level: LogLevel, msg: string, fields: Record<string, unknown> = {}): void {
		if (ORDER[level] < threshold) return;
		let line = JSON.stringify({
			ts: now().toISOString(),
			level,
			msg,
			...(scrub(fields) as Record<string, unknown>)
		});
		for (const secret of secrets) line = line.split(secret).join(REDACTED);
		write(line);
	}

	return {
		debug: (msg, fields) => emit('debug', msg, fields),
		info: (msg, fields) => emit('info', msg, fields),
		warn: (msg, fields) => emit('warn', msg, fields),
		error: (msg, fields) => emit('error', msg, fields)
	};
}

/** Kurze Kennung eines Auth Keys für Logs und Limits; der Schlüssel ist daraus nicht ableitbar. */
export function keyDigest(authKey: string): string {
	return createHash('sha256').update(authKey).digest('hex');
}

export function keyId(authKey: string): string {
	return keyDigest(authKey).slice(0, 8);
}
