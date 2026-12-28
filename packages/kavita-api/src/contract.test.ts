import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	diffUsedEndpoints,
	findMissingEndpoints,
	formatReport,
	hasUsedChanges,
	type OpenApiSpec
} from './contract.ts';
import { SPEC_PATH, readPlanContract } from '../scripts/plan-contract.ts';

const spec = JSON.parse(readFileSync(SPEC_PATH, 'utf8')) as OpenApiSpec;
const contract = readPlanContract();

/** Tiefe Kopie, damit Tests die Spezifikation verändern können, ohne sich zu beeinflussen. */
const clone = (): OpenApiSpec => structuredClone(spec);

describe('Vertrag gegen die eingecheckte openapi.json (NFR-12)', () => {
	it('liest alle 53 Endpunkte aus plan.yaml', () => {
		expect(contract).toHaveLength(53);
		expect(contract[0]).toEqual({ id: 'A-01', method: 'GET', path: '/api/Health' });
	});

	it('findet jeden Endpunkt aus architecture.api_contract in der Spezifikation', () => {
		expect(findMissingEndpoints(spec, contract)).toEqual([]);
	});

	it('schlägt fehl, wenn ein genutzter Endpunkt aus der Spezifikation entfernt wird', () => {
		const broken = clone();
		delete broken.paths?.['/api/Reader/progress'];
		expect(findMissingEndpoints(broken, contract).map((e) => e.id)).toEqual(['A-20']);
	});

	it('schlägt fehl, wenn nur die Methode eines Pfads fehlt', () => {
		const broken = clone();
		// Der Pfad bleibt (mit DELETE) erhalten, nur das im Vertrag genutzte GET fehlt.
		const item = broken.paths?.['/api/ReadingList'];
		delete item?.get;
		expect(item?.delete).toBeDefined();
		expect(findMissingEndpoints(broken, contract).map((e) => e.id)).toEqual(['A-37']);
	});

	it('unterscheidet Groß- und Kleinschreibung der Pfade (wie die Allowlist in Caddy)', () => {
		expect(
			findMissingEndpoints(spec, [{ id: 'X', method: 'GET', path: '/api/health' }])
		).toHaveLength(1);
	});
});

describe('Drift-Vergleich (D-14)', () => {
	it('meldet bei gleicher Spezifikation keine Änderung', () => {
		const report = diffUsedEndpoints(spec, clone(), contract);
		expect(hasUsedChanges(report)).toBe(false);
		expect(report.unusedOperationCount).toBeGreaterThan(0);
	});

	it('ignoriert reine Änderungen an Beschreibungen', () => {
		const next = clone();
		const op = next.paths?.['/api/Health']?.get as { description?: string; summary?: string };
		op.description = 'Neuer Text';
		op.summary = 'Neu';
		expect(hasUsedChanges(diffUsedEndpoints(spec, next, contract))).toBe(false);
	});

	it('erkennt einen entfernten und einen geänderten genutzten Endpunkt', () => {
		const next = clone();
		delete next.paths?.['/api/Series/volumes'];
		const op = next.paths?.['/api/Reader/get-progress']?.get as {
			parameters: { name: string }[];
		};
		op.parameters = [...op.parameters, { name: 'neu' }];
		const report = diffUsedEndpoints(spec, next, contract);
		expect(report.removed.map((e) => e.id)).toEqual(['A-11']);
		expect(report.changed.map((e) => e.id)).toEqual(['A-19']);
		expect(hasUsedChanges(report)).toBe(true);
		expect(formatReport(report)).toContain('A-19');
	});

	it('erkennt eine Änderung an einem verwendeten Schema', () => {
		const next = clone();
		const schemas = next.components?.schemas as Record<string, { properties: object }>;
		const dto = schemas.AuthKeyExpiresAtDto;
		if (!dto) throw new Error('Schema fehlt in der Testspezifikation');
		dto.properties = { ...dto.properties, extra: { type: 'string' } };
		expect(diffUsedEndpoints(spec, next, contract).changed.map((e) => e.id)).toContain('A-02');
	});

	it('wird durch Änderungen an nicht genutzten Endpunkten nicht ausgelöst', () => {
		const next = clone();
		const unused = Object.keys(next.paths ?? {}).find(
			(p) => !contract.some((e) => e.path === p)
		) as string;
		delete next.paths?.[unused];
		expect(hasUsedChanges(diffUsedEndpoints(spec, next, contract))).toBe(false);
	});
});
