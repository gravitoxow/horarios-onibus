import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { prepare, plan } from '../public/planner.js';

test('planeja Aeroporto -> Praça Carlos Gomes com baldeação no Boqueirão', () => {
  const net = prepare(JSON.parse(readFileSync('public/data/net-du.json', 'utf8')));
  const res = plan(net, [-25.5356, -49.1750], [-25.4372, -49.2697], 7 * 60, { fares: { urbs: { valor: 6 }, metro: { valor: 6 } } });
  assert.ok(res.length >= 1);
  const lines = res[0].legs.filter((l) => l.type === 'bus').map((l) => l.line[2]);
  assert.deepEqual(lines, ['E32', '500']);
  assert.equal(res[0].fare.total, 12);
  console.log(res.map((r) => `${r.dep}->${r.arr} ${r.legs.map((l) => l.type === 'bus' ? l.line[2] : 'a pé ' + l.min).join(' | ')} R$${r.fare.total}`).join('\n'));
});
