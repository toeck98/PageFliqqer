// Liest die Endpunktliste aus plan/plan.yaml (architecture.api_contract.endpoints).
// plan.yaml ist die maßgebliche Aufzählung genutzter Endpunkte (D-14).

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import type { ContractEndpoint } from '../src/contract.ts';

export const PLAN_PATH = fileURLToPath(new URL('../../../plan/plan.yaml', import.meta.url));
export const SPEC_PATH = fileURLToPath(new URL('../openapi.json', import.meta.url));

export function readPlanContract(planPath: string = PLAN_PATH): ContractEndpoint[] {
	const plan = parse(readFileSync(planPath, 'utf8')) as {
		architecture?: { api_contract?: { endpoints?: ContractEndpoint[] } };
	};
	const endpoints = plan.architecture?.api_contract?.endpoints;
	if (!Array.isArray(endpoints) || endpoints.length === 0) {
		throw new Error('plan.yaml enthält keine architecture.api_contract.endpoints');
	}
	return endpoints.map((e) => ({ id: e.id, method: e.method, path: e.path }));
}
