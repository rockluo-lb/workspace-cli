import { automaticComponentPositions } from '/Users/rock.luo/.dsh/profiles/desktop/node_modules/@tt-a1i/archify-dsh/skills/archify/renderers/architecture/automatic-placement.mjs';
import fs from 'node:fs';
const dir = '/Users/rock.luo/Desktop/project/workspace-cli/.archify/architecture-vibe-flow-20261211-110816';
const arch = JSON.parse(fs.readFileSync(dir + '/candidate.json', 'utf8'));
const sizes = new Map();
for (const c of arch.components) sizes.set(c.id, c.size ?? [120,60]);
const input = { ...arch, components: arch.components.map(c => ({ ...c, size: sizes.get(c.id) })) };
const pos = automaticComponentPositions(input);
let maxX = 0, maxY = 0;
for (const [id,[x,y]] of pos) { const w = sizes.get(id)[0], h = sizes.get(id)[1]; maxX = Math.max(maxX, x+w); maxY = Math.max(maxY, y+h); console.log(id.padEnd(12), String(x).padStart(8), String(y).padStart(8)); }
console.log('span', maxX.toFixed(1), maxY.toFixed(1));