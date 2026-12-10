// Resumo em Markdown da qualidade dos dados (aparece na página da execução do GitHub Actions).
import { existsSync } from 'node:fs';
import { readJson } from './lib.mjs';

const out = ['## Dados de ônibus', ''];
for (const s of ['urbs', 'metro', 'sjp']) {
  const p = `data/raw/${s}.json`;
  if (!existsSync(p)) { out.push(`- **${s}**: sem dados`); continue; }
  const d = await readJson(p);
  const L = d.lines;
  const withStops = L.filter((l) => l.patterns?.some((p) => p.stops.length > 1)).length;
  const noSched = L.filter((l) => !Object.values(l.schedules || {}).some((g) => g.some((x) => x.times.length)));
  const unmatched = L.filter((l) => Object.values(l.schedules || {}).some((g) => g.some((x) => x.dir === null)));
  out.push(`### ${s} — ${L.length} linhas (coletado ${d.fetchedAt})`);
  out.push(`- com pontos/traçado: ${withStops}`);
  out.push(`- sem nenhum horário: ${noSched.length} ${noSched.slice(0, 15).map((l) => l.code).join(', ')}`);
  out.push(`- com saída sem sentido no mapa: ${unmatched.length} ${unmatched.slice(0, 15).map((l) => l.code).join(', ')}`);
  out.push(`- falhas: ${d.failed?.length || 0} ${(d.failed || []).slice(0, 10).join(' | ')}`);
  const warn = L.flatMap((l) => (l.warnings || []).map((w) => `${l.code}: ${w}`));
  if (warn.length) out.push('<details><summary>avisos (' + warn.length + ')</summary>\n\n' + warn.slice(0, 80).map((w) => '- ' + w).join('\n') + '\n</details>');
  out.push('');
}
console.log(out.join('\n'));
