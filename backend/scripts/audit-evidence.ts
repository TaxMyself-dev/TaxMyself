// No DB, provider, .env or write mode. Read a single owner's offline snapshot.
import { readFileSync } from 'node:fs';
import { auditEvidence } from '../src/reports/evidence-audit';
if (process.argv.length !== 3 || process.argv[2].startsWith('-')) throw Error('Expected one local JSON path');
console.log(JSON.stringify(auditEvidence(JSON.parse(readFileSync(process.argv[2], 'utf8'))), null, 2));
