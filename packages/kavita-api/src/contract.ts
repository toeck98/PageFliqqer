// Vertragsprüfung gegen die eingecheckte openapi.json (NFR-12, T-104) und Drift-Vergleich (D-14).
// Reine Funktionen ohne Ein-/Ausgabe, damit sie ohne Netz und Dateien testbar sind.

/** Ein Eintrag aus plan.yaml (architecture.api_contract.endpoints). */
export interface ContractEndpoint {
	id: string;
	method: string;
	path: string;
}

/** Der für uns relevante Ausschnitt einer OpenAPI-Spezifikation. */
export interface OpenApiSpec {
	info?: { version?: string };
	paths?: Record<string, Record<string, unknown> | undefined>;
	components?: { schemas?: Record<string, unknown> };
}

const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options'];

/** Liefert die Operation zu Methode und Pfad (Pfade vergleichen Groß-/Kleinschreibung, wie Caddy). */
export function findOperation(spec: OpenApiSpec, method: string, path: string): unknown {
	return spec.paths?.[path]?.[method.toLowerCase()];
}

/** Endpunkte des Vertrags, die in der Spezifikation fehlen. */
export function findMissingEndpoints(
	spec: OpenApiSpec,
	endpoints: readonly ContractEndpoint[]
): ContractEndpoint[] {
	return endpoints.filter((e) => findOperation(spec, e.method, e.path) === undefined);
}

// ---- Drift ---------------------------------------------------------------------------------

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Schlüssel, die nur Dokumentation tragen und keinen Einfluss auf den Vertrag haben. */
const DOC_KEYS = new Set(['description', 'summary', 'example', 'examples', 'externalDocs', 'tags']);

/**
 * Ersetzt $ref-Verweise durch den Inhalt, damit sich auch Änderungen an verwendeten Schemas zeigen.
 * Zyklische Verweise werden an der zweiten Stelle als {$cycle: Name} belassen.
 */
function expand(spec: OpenApiSpec, node: unknown, stack: readonly string[] = []): Json {
	if (Array.isArray(node)) return node.map((n) => expand(spec, n, stack));
	if (node === null || typeof node !== 'object') return node as Json;
	const obj = node as Record<string, unknown>;
	const ref = obj.$ref;
	if (typeof ref === 'string' && ref.startsWith('#/')) {
		if (stack.includes(ref)) return { $cycle: ref };
		const target = ref
			.slice(2)
			.split('/')
			.reduce<unknown>((cur, part) => (cur as Record<string, unknown> | undefined)?.[part], spec);
		return { $ref: ref, ...{ value: expand(spec, target, [...stack, ref]) } };
	}
	const out: Record<string, Json> = {};
	for (const key of Object.keys(obj).sort()) {
		if (DOC_KEYS.has(key) || key.startsWith('x-')) continue;
		out[key] = expand(spec, obj[key], stack);
	}
	return out;
}

/** Stabiler Fingerabdruck einer Operation samt verwendeter Schemas. */
export function operationFingerprint(spec: OpenApiSpec, method: string, path: string): string {
	const op = findOperation(spec, method, path);
	return op === undefined ? '' : JSON.stringify(expand(spec, op));
}

export interface DriftReport {
	oldVersion: string;
	newVersion: string;
	/** Genutzte Endpunkte, die in der neuen Spezifikation fehlen. */
	removed: ContractEndpoint[];
	/** Genutzte Endpunkte, deren Parameter, Rumpf oder Antwort sich geändert haben. */
	changed: ContractEndpoint[];
	/** Pfade der neuen Spezifikation, die der Vertrag nicht nutzt (zur Information). */
	unusedOperationCount: number;
}

export function diffUsedEndpoints(
	oldSpec: OpenApiSpec,
	newSpec: OpenApiSpec,
	endpoints: readonly ContractEndpoint[]
): DriftReport {
	const removed: ContractEndpoint[] = [];
	const changed: ContractEndpoint[] = [];
	for (const e of endpoints) {
		const next = operationFingerprint(newSpec, e.method, e.path);
		if (next === '') {
			removed.push(e);
			continue;
		}
		if (operationFingerprint(oldSpec, e.method, e.path) !== next) changed.push(e);
	}
	let operations = 0;
	for (const item of Object.values(newSpec.paths ?? {})) {
		operations += Object.keys(item ?? {}).filter((k) => METHODS.includes(k)).length;
	}
	return {
		oldVersion: oldSpec.info?.version ?? '?',
		newVersion: newSpec.info?.version ?? '?',
		removed,
		changed,
		unusedOperationCount: Math.max(0, operations - (endpoints.length - removed.length))
	};
}

/** Ob der Bericht einen Pull Request rechtfertigt. */
export function hasUsedChanges(report: DriftReport): boolean {
	return report.removed.length > 0 || report.changed.length > 0;
}

/** Bericht als Markdown für die Beschreibung des Pull Requests. */
export function formatReport(report: DriftReport): string {
	const line = (e: ContractEndpoint) => `- ${e.id}: \`${e.method} ${e.path}\``;
	const lines = [
		`Kavita-Spezifikation ${report.oldVersion} → ${report.newVersion}`,
		'',
		`Entfernte genutzte Endpunkte: ${report.removed.length}`,
		...report.removed.map(line),
		'',
		`Geänderte genutzte Endpunkte: ${report.changed.length}`,
		...report.changed.map(line),
		'',
		'Der Contract-Test und `pnpm check` zeigen, ob der Client noch passt. Die Typen wurden neu erzeugt.'
	];
	return lines.join('\n');
}
