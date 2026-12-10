// Gera dados de exemplo (baseados em amostras reais) para testar o app sem internet.
import { writeJson, decodePolyline, r5 } from '../scripts/lib.mjs';
import { virtualStops } from '../scripts/fetch-sjp.mjs';

const every = (start, end, step) => {
  const out = [];
  for (let m = start; m <= end; m += step) out.push(`${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  return out;
};
// E32 (real, Mobilibus)
const e32a = [[-25.53558,-49.17465,'AEROPORTO AFONSO PENA',0],[-25.53602,-49.18202,'Avenida Rocha Pombo, 2252',142],[-25.53266,-49.1938,'Avenida Rocha Pombo, 2324',353],[-25.53262,-49.19877,'Rua Norberto de Brito, 120',527],[-25.52993,-49.20483,'Terminal Central SJP (E21/E32 - sentido Boqueirão)',645],[-25.53016,-49.20911,'Av. das Américas, 755',720],[-25.52742,-49.22122,'Av. Marechal Floriano Peixoto, 988',944],[-25.51745,-49.23028,'TERMINAL BOQUEIRÃO (E11/E21/E32)',1204]];
const st = (arr, p) => arr.map(([lat, lon, name, t], i) => ({ id: `${p}:${i}`, name, lat, lon, t }));
const e32 = {
  id: 'metro-E32', sys: 'metro', code: 'E32', name: 'AEROPORTO / T.BOQUEIRÃO', cities: ['São José Dos Pinhais'], fare: 6,
  live: 'https://editor.mobilibus.com/web/bus2you/190vp#b94v', source: 'https://cartaometrocard.com.br/', warnings: [],
  patterns: [
    { dir: 0, headsign: 'Terminal Boqueirão', stops: st(e32a, 'mob:a'), shape: e32a.map(([a, b]) => [a, b]) },
    { dir: 1, headsign: 'Aeroporto Afonso Pena', stops: st([...e32a].reverse().map((x, i, arr) => [x[0], x[1], x[2], 1204 - x[3]]), 'mob:b'), shape: [...e32a].reverse().map(([a, b]) => [a, b]) },
  ],
  schedules: Object.fromEntries(['du', 'sab', 'dom'].map((d) => [d, [
    { from: 'Aeroporto', dir: 0, times: every(340, 1400, d === 'du' ? 20 : 40) },
    { from: 'Terminal Boqueirão', dir: 1, times: every(340, 1400, d === 'du' ? 20 : 40) },
  ]])),
};
// Linha de Curitiba saindo do Terminal Boqueirão até o centro (aproximada)
const boq = [[-25.51745,-49.23028,'Terminal Boqueirão'],[-25.5052,-49.2399,'Av. Mal. Floriano, 6000'],[-25.4904,-49.2493,'Av. Mal. Floriano, 3000'],[-25.4705,-49.2600,'Av. Mal. Floriano, 1000'],[-25.4372,-49.2697,'Praça Carlos Gomes']];
const t = (arr, sp) => arr.map(([lat, lon, name], i) => ({ id: `urbs:9${i}`, name, lat, lon, t: i * sp }));
const urbs = {
  id: 'urbs-500', sys: 'urbs', code: '500', name: 'LIGEIRÃO BOQUEIRÃO', category: 'LIGEIRÃO', color: 'AZUL', payment: 'Somente Cartão', validFrom: '2026-10-01', source: 'https://www.urbs.curitiba.pr.gov.br/portal/horario-de-onibus/?linha=500', warnings: [],
  patterns: [{ dir: 0, headsign: 'Praça Carlos Gomes', stops: t(boq, 300), shape: boq.map(([a, b]) => [a, b]) },
             { dir: 1, headsign: 'Terminal Boqueirão', stops: t([...boq].reverse(), 300).map((s, i) => ({ ...s, id: `urbs:8${i}` })), shape: [...boq].reverse().map(([a, b]) => [a, b]) }],
  schedules: { du: [{ from: 'TERMINAL BOQUEIRÃO', dir: 0, times: every(300, 1420, 6), notAdapted: [] }, { from: 'PRAÇA CARLOS GOMES', dir: 1, times: every(320, 1430, 6), notAdapted: [] }],
               sab: [{ from: 'TERMINAL BOQUEIRÃO', dir: 0, times: every(330, 1400, 12) }], dom: [{ from: 'TERMINAL BOQUEIRÃO', dir: 0, times: every(360, 1380, 20) }] },
};
// SJP 101 (traçado aproximado entre Terminal Central e Afonso Pena)
const c101 = [[-25.52993,-49.20483],[-25.5310,-49.1990],[-25.5330,-49.1930],[-25.5350,-49.1850],[-25.5360,-49.1780],[-25.5340,-49.1700]];
const sjp = {
  id: 'sjp-101', sys: 'sjp', code: '101', name: 'TERMINAL CENTRAL / TERMINAL AFONSO PENA', operator: 'Viação São José', validFrom: '2026-02-02',
  source: 'https://www.sjp.pr.gov.br/wp-content/uploads/2026/06/101-t.-afonso-pena-t.-central.pdf', warnings: [],
  patterns: [{ dir: 0, headsign: '101-TC/TAP (Ida)', stops: virtualStops(c101, 'sjp:101:0'), shape: c101, approx: true },
             { dir: 1, headsign: '101-TC/TAP (Volta)', stops: virtualStops([...c101].reverse(), 'sjp:101:1'), shape: [...c101].reverse(), approx: true }],
  schedules: {
    du: [{ from: 'Terminal Central', dir: 0, times: ['04:55','05:32','05:45','06:05','06:16','06:27','06:38','06:49','07:00','07:11','07:22','07:33','07:44','07:55','08:06','08:17','08:28','08:55','09:22','09:49','10:16','10:43','11:10','11:28','11:46','12:04','12:22','12:40','12:58','13:16','13:34','13:52','14:19','14:46','15:13','15:40','16:10','16:37','16:51','17:03','17:15','17:27','17:39','17:51','18:03','18:15','18:27','18:39','18:51','19:03','19:15','19:27','19:40','20:15','21:10','22:05','23:00'] },
         { from: 'Terminal Afonso Pena', dir: 1, times: ['05:25','05:45','05:56','06:07','06:18','06:29','06:40','06:51','07:02','07:13','07:24','07:35','07:46','07:57','08:08','08:35','09:02','09:29','09:56','10:23','10:50','11:08','11:26','11:44','12:02','12:20','12:38','12:56','13:14','13:32','13:59','14:26','14:53','15:20','15:47','16:14','16:26','16:38','16:50','17:02','17:14','17:26','17:38','17:50','18:02','18:14','18:26','18:38','18:50','19:02','19:20','19:55','20:50','21:45','22:40','23:35'] }],
    sab: [{ from: 'Terminal Central', dir: 0, times: ['04:40','05:30','05:58','06:26','06:54','07:22','07:50','08:18','08:46','09:14','09:45','10:40','11:35','12:30','13:25','14:20','15:15','16:10','17:05','18:00','18:55','19:50','20:45','21:40','22:35','23:25'] }],
    dom: [{ from: 'Terminal Central', dir: 0, times: ['04:40','05:30','06:25','07:20','08:15','09:10','10:05','11:00','11:55','12:50','13:45','14:40','15:35','16:30','17:25','18:20','19:15','20:10','21:00','21:50','22:40','23:25'] }],
  },
};
const now = new Date().toISOString();
await writeJson('data/raw/urbs.json', { system: 'urbs', fetchedAt: now, lines: [urbs], failed: [] });
await writeJson('data/raw/metro.json', { system: 'metro', fetchedAt: now, lines: [e32], failed: [] });
await writeJson('data/raw/sjp.json', { system: 'sjp', fetchedAt: now, lines: [sjp], failed: [] });
console.log('fixture ok');
