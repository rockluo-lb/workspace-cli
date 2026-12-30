import { readFileSync } from 'node:fs';

const records = JSON.parse(readFileSync(new URL('./shift.json', import.meta.url), 'utf8'));
console.log(JSON.stringify(records.map(({ text }) => text)));
