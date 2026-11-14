// Vergleicht die eingecheckte openapi.json mit einer neuen Fassung (D-14, kavita-api-drift.yml).
//   node scripts/drift.ts <neue-openapi.json>
//
// Ausgabe: Bericht als Markdown nach stdout (auch in die Datei drift-report.md, falls DRIFT_REPORT gesetzt).
// Für GitHub Actions werden in $GITHUB_OUTPUT gesetzt: spec_changed, used_changed, new_version.
// Die Exit-Kennung ist 0, auch wenn sich etwas geändert hat; Fehler beim Lesen beenden mit 1.

import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import {
	diffUsedEndpoints,
	formatReport,
	hasUsedChanges,
	type OpenApiSpec
} from '../src/contract.ts';
import { SPEC_PATH, readPlanContract } from './plan-contract.ts';

const newPath = process.argv[2];
if (!newPath) {
	console.error('Aufruf: node scripts/drift.ts <neue-openapi.json>');
	process.exit(1);
}

const oldText = readFileSync(SPEC_PATH, 'utf8');
const newText = readFileSync(newPath, 'utf8');
const oldSpec = JSON.parse(oldText) as OpenApiSpec;
const newSpec = JSON.parse(newText) as OpenApiSpec;

const report = diffUsedEndpoints(oldSpec, newSpec, readPlanContract());
// Zeilenenden und Einrückung zählen nicht als Änderung der Spezifikation.
const specChanged = JSON.stringify(oldSpec) !== JSON.stringify(newSpec);
const usedChanged = hasUsedChanges(report);
const markdown = formatReport(report);

console.log(markdown);
console.log(
	`\nSpezifikation geändert: ${specChanged}; genutzte Endpunkte betroffen: ${usedChanged}`
);

if (process.env.DRIFT_REPORT) writeFileSync(process.env.DRIFT_REPORT, markdown + '\n');
if (process.env.GITHUB_OUTPUT) {
	appendFileSync(
		process.env.GITHUB_OUTPUT,
		`spec_changed=${specChanged}\nused_changed=${usedChanged}\nnew_version=${report.newVersion}\n`
	);
}
