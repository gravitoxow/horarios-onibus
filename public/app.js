import { prepare, plan } from './planner.js';

// ---------- utilidades ----------
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const SYS = { urbs: 'Curitiba', metro: 'Metropolitana', sjp: 'São José' };
const DAYS = { du: 'Dia útil', sab: 'Sábado', dom: 'Domingo/feriado' };
const money = (v) => (v == null ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const hhmm = (m) => {
  const mm = ((Math.round(m) % 1440) + 1440) % 1440;
  return `${String(Math.floor(mm / 60)).padStart(2, '0')}:${String(mm % 60).padStart(2, '0')}`;
};
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};

function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return new Date(y, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1);
}
function isHoliday(d) {
  const md = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (['01-01', '04-21', '05-01', '09-07', '09-08', '10-12', '11-02', '11-15', '11-20', '12-25'].includes(md)) return true;
  const e = easter(d.getFullYear());
  return [-2, 60].some((n) => { const x = new Date(e); x.setDate(e.getDate() + n); return x.toDateString() === d.toDateString(); });
}
/** Tipo de dia e minuto atual. De madrugada (antes das 3h) ainda vale a tabela do dia anterior. */
function serviceNow(date = new Date()) {
  let d = new Date(date), min = d.getHours() * 60 + d.getMinutes();
  if (min < 180) { d.setDate(d.getDate() - 1); min += 1440; }
  const wd = d.getDay();
  const day = isHoliday(d) || wd === 0 ? 'dom' : wd === 6 ? 'sab' : 'du';
  return { day, min, holiday: isHoliday(d) };
}
/** Minutos em ordem de serviço (madrugada depois da noite vira 24h+). */
function serviceMinutes(times) {
  let late = false;
  return times.map((t) => { const m = toMin(t); if (m >= 240) late = true; return late && m < 240 ? m + 1440 : m; });
}
const until = (m, now) => {
  const d = Math.round(m - now);
  if (d <= 0) return 'agora';
  if (d < 60) return `${d} min`;
  return `${Math.floor(d / 60)}h${String(d % 60).padStart(2, '0')}`;
};
function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.append(t);
  setTimeout(() => t.remove(), 2600);
}

// ---------- dados ----------
let INDEX = null;
const lineCache = new Map();
const netCache = new Map();

async function loadIndex() {
  if (INDEX) return INDEX;
  const r = await fetch('data/index.json', { cache: 'no-cache' });
  INDEX = await r.json();
  INDEX.byId = new Map(INDEX.lines.map((l) => [l.id, l]));
  const upd = new Date(INDEX.updatedAt);
  $('#status').textContent = `atualizado ${upd.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${upd.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
  return INDEX;
}
async function loadLine(id) {
  if (!lineCache.has(id)) lineCache.set(id, fetch(`data/lines/${encodeURIComponent(id)}.json`).then((r) => { if (!r.ok) throw new Error('Linha não encontrada'); return r.json(); }));
  return lineCache.get(id);
}
async function loadNet(day) {
  if (!netCache.has(day)) netCache.set(day, fetch(`data/net-${day}.json`).then((r) => r.json()).then(prepare));
  return netCache.get(day);
}

const favs = () => store.get('favs', {});
function toggleFav(line) {
  const f = favs();
  if (f[line.id]) delete f[line.id]; else f[line.id] = line.hash;
  store.set('favs', f);
  return !!f[line.id];
}

// ---------- layout ----------
const view = () => $('#view');
function setTitle(t, back = false) {
  $('#title').textContent = t;
  $('#back').hidden = !back;
  document.title = `${t} · Ônibus`;
}
function setTab(tab) {
  document.querySelectorAll('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
}
$('#back').addEventListener('click', () => (history.length > 1 ? history.back() : (location.hash = '#/')));

const badge = (l) => `<span class="badge ${l.sys}">${esc(l.code)}</span>`;
function lineRow(l, extra = '') {
  return `<li><a href="#/linha/${encodeURIComponent(l.id)}">${badge(l)}<div class="grow"><div class="ellipsis">${esc(l.name)}</div><div class="small muted">${SYS[l.sys]}${l.cat ? ' · ' + esc(l.cat) : ''}${extra}</div></div><span class="muted">›</span></a></li>`;
}

// ---------- mapas ----------
let maps = [];
function clearMaps() { maps.forEach((m) => m.remove()); maps = []; }
function makeMap(el, center = [-25.49, -49.24], zoom = 12) {
  if (!window.L) { el.innerHTML = '<p class="empty">Mapa indisponível sem internet.</p>'; return null; }
  const m = L.map(el, { zoomControl: true, attributionControl: true }).setView(center, zoom);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(m);
  maps.push(m);
  return m;
}
const DIR_COLORS = ['#1b7a4c', '#c62828', '#1565c0', '#8e24aa'];

// ---------- telas ----------
async function homeView() {
  setTitle('Ônibus');
  setTab('home');
  const idx = await loadIndex();
  const f = favs();
  const ids = Object.keys(f).filter((id) => idx.byId.has(id));
  const { day, min, holiday } = serviceNow();
  let html = `<div class="card"><div class="row"><div class="grow"><b>${DAYS[day]}${holiday ? ' (feriado)' : ''}</b><div class="small muted">Agora: ${hhmm(min)}</div></div><a class="btn primary" href="#/trajeto">📍 Planejar trajeto</a></div></div>`;
  if (!ids.length) {
    html += `<div class="card empty">Toque na ⭐ de uma linha para ela aparecer aqui com os próximos horários.<br><br><a class="btn" href="#/linhas">Buscar linhas</a></div>`;
    view().innerHTML = html;
    return;
  }
  html += '<div id="favs"></div>';
  view().innerHTML = html;
  const box = $('#favs');
  const lines = await Promise.all(ids.map((id) => loadLine(id).catch(() => null)));
  box.innerHTML = lines
    .filter(Boolean)
    .map((l) => {
      const changed = f[l.id] && f[l.id] !== l.hash;
      const groups = (l.schedules?.[day] || []).filter((g) => g.times.length);
      const rows = groups.length
        ? groups.map((g) => {
            const next = serviceMinutes(g.times).filter((m) => m >= min).slice(0, 3);
            return `<div class="small muted ellipsis">Saída ${esc(g.from)}</div><div class="upcoming">${next.length ? next.map((m, i) => `<span>${i === 0 ? '<b class="next">' : '<b>'}${hhmm(m)}</b> <span class="muted small">(${until(m, min)})</span></span>`).join('') : '<span class="muted small">Sem mais horários hoje</span>'}</div>`;
          }).join('')
        : `<div class="muted small">Não circula ${DAYS[day].toLowerCase()}.</div>`;
      return `<a class="card" style="display:block;text-decoration:none;color:inherit" href="#/linha/${encodeURIComponent(l.id)}"><div class="row">${badge(l)}<div class="grow ellipsis"><b>${esc(l.name)}</b></div>${changed ? '<span class="pill warn">horário mudou</span>' : ''}</div><div style="margin-top:8px">${rows}</div></a>`;
    })
    .join('');
}

async function linesView(params) {
  setTitle('Linhas');
  setTab('linhas');
  const idx = await loadIndex();
  const sys = params.get('sys') || store.get('sysFilter', 'all');
  view().innerHTML = `
    <input type="search" id="q" placeholder="Número ou nome da linha (ex.: 101, E32, Boqueirão)" autocomplete="off" value="${esc(params.get('q') || '')}">
    <div class="chips" id="sys">${['all', 'urbs', 'metro', 'sjp'].map((s) => `<button class="chip ${s === sys ? 'on' : ''}" data-s="${s}">${s === 'all' ? 'Todas' : SYS[s]}</button>`).join('')}</div>
    <div class="card" style="padding:4px 10px"><ul class="list" id="res"></ul></div>`;
  let cur = sys;
  const render = () => {
    const q = $('#q').value.trim().normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const res = idx.lines.filter((l) => (cur === 'all' || l.sys === cur) && (!q || `${l.code} ${l.name} ${(l.cities || []).join(' ')}`.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().includes(q)));
    res.sort((a, b) => (q && a.code.toLowerCase() === q ? -1 : q && b.code.toLowerCase() === q ? 1 : 0));
    $('#res').innerHTML = res.length ? res.slice(0, 200).map((l) => lineRow(l)).join('') : '<li class="empty">Nenhuma linha encontrada.</li>';
  };
  $('#q').addEventListener('input', render);
  $('#sys').addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    cur = b.dataset.s;
    store.set('sysFilter', cur);
    document.querySelectorAll('#sys .chip').forEach((c) => c.classList.toggle('on', c === b));
    render();
  });
  render();
  if (!params.get('q')) $('#q').focus({ preventScroll: true });
}

async function lineView(id, params) {
  setTab('linhas');
  const idx = await loadIndex();
  const meta = idx.byId.get(id);
  setTitle(meta ? `${meta.code} · ${meta.name}` : 'Linha', true);
  view().innerHTML = '<p class="empty">Carregando…</p>';
  const l = await loadLine(id);
  // marca como "vista" a versão atual dos horários (some o aviso de mudança)
  const f = favs();
  if (f[id] && f[id] !== l.hash) { f[id] = l.hash; store.set('favs', f); }
  const now = serviceNow();
  let day = params.get('dia') || now.day;
  const fares = idx.fares?.[l.sys] || {};
  const days = ['du', 'sab', 'dom'].filter((d) => l.schedules?.[d]?.some((g) => g.times.length));
  if (!days.includes(day) && days.length && !params.get('dia')) day = now.day;

  const fareTxt = l.sys === 'metro'
    ? `${money(l.fare ?? fares.valor)}${fares.cartao ? ` · ${money(fares.cartao)} no cartão Metrocard` : ''}`
    : `${money(l.fare ?? fares.valor)}${l.sys === 'sjp' && fares.pix ? ` · ${money(fares.pix)} no PIX` : ''}`;

  view().innerHTML = `
    <div class="card">
      <div class="row">${badge(l)}<div class="grow"><b>${esc(l.name)}</b><div class="small muted">${SYS[l.sys]}${l.category ? ' · ' + esc(l.category) : ''}${l.operator ? ' · ' + esc(l.operator) : ''}${l.cities ? ' · ' + esc(l.cities.join(', ')) : ''}</div></div>
      <button class="star ${f[id] ? 'on' : ''}" id="fav" aria-label="Favoritar">★</button></div>
      <div class="sum small" style="margin-top:8px"><span>💰 ${fareTxt}</span>${l.payment ? `<span class="pill">${esc(l.payment)}</span>` : ''}${l.validFrom ? `<span class="pill">tabela desde ${esc(l.validFrom.split('-').reverse().join('/'))}</span>` : ''}</div>
      ${l.info ? `<p class="small">${esc(l.info)}</p>` : ''}
      <div class="row small" style="margin-top:10px;flex-wrap:wrap">
        <a class="btn" href="${esc(l.source)}" target="_blank" rel="noopener">Fonte oficial ↗</a>
        ${l.live ? `<a class="btn" href="${esc(l.live)}" target="_blank" rel="noopener">🛰 Ônibus ao vivo ↗</a>` : ''}
        ${l.itinerary && !l.patterns?.length ? `<a class="btn" href="${esc(l.itinerary)}" target="_blank" rel="noopener">Itinerário ↗</a>` : ''}
      </div>
    </div>
    <div class="chips" id="days">${['du', 'sab', 'dom'].map((d) => `<button class="chip ${d === day ? 'on' : ''}" data-d="${d}">${DAYS[d]}${d === now.day ? ' · hoje' : ''}</button>`).join('')}</div>
    <div id="tables"></div>
    ${l.patterns?.some((p) => p.shape?.length || p.stops?.length) ? '<div class="map" id="map"></div><div id="stops"></div>' : ''}
    ${l.sys === 'sjp' ? '<p class="small muted">Horários lidos automaticamente do PDF da prefeitura. Se algo parecer estranho, confira na fonte oficial. Os pontos no mapa são aproximados.</p>' : ''}
    ${l.sys === 'urbs' ? '<p class="small muted">Horários de saída dos terminais/pontos finais, conforme a URBS. A passagem pelos outros pontos é estimada.</p>' : ''}`;

  $('#fav').addEventListener('click', (e) => {
    const on = toggleFav(l);
    e.currentTarget.classList.toggle('on', on);
    toast(on ? 'Adicionada aos favoritos' : 'Removida dos favoritos');
  });

  const renderTables = () => {
    const groups = (l.schedules?.[day] || []).filter((g) => g.times.length);
    const isToday = day === now.day;
    $('#tables').innerHTML = groups.length
      ? groups.map((g) => {
          const mins = serviceMinutes(g.times);
          const nextI = isToday ? mins.findIndex((m) => m >= now.min) : -1;
          const na = new Set(g.notAdapted || []);
          return `<div class="card"><h2>Saída: ${esc(g.from)}</h2>
            ${isToday ? `<p class="small" style="margin:0 0 8px">${nextI >= 0 ? `Próximo: <b class="next">${g.times[nextI]}</b> (${until(mins[nextI], now.min)})${mins[nextI + 1] ? ` · depois ${g.times[nextI + 1]}` : ''}` : 'Sem mais horários hoje.'}</p>` : ''}
            <div class="times">${g.times.map((t, i) => `<span class="${isToday && i < nextI ? 'past' : ''} ${i === nextI ? 'next' : ''} ${na.has(t) ? 'na' : ''}" ${na.has(t) ? 'title="sem elevador/adaptado"' : ''}>${t}</span>`).join('')}</div>
            ${na.size ? '<p class="small muted">Horários sublinhados: ônibus sem acessibilidade.</p>' : ''}</div>`;
        }).join('')
      : `<div class="card empty">Esta linha não circula ${DAYS[day].toLowerCase()}.</div>`;
    if (isToday) $('#tables .next')?.scrollIntoView({ block: 'nearest' });
  };
  $('#days').addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    day = b.dataset.d;
    document.querySelectorAll('#days .chip').forEach((c) => c.classList.toggle('on', c === b));
    history.replaceState(null, '', `#/linha/${encodeURIComponent(id)}?dia=${day}`);
    renderTables();
  });
  renderTables();

  const mapEl = $('#map');
  if (mapEl) {
    const m = makeMap(mapEl);
    if (m) {
      const bounds = [];
      l.patterns.forEach((p, i) => {
        const col = DIR_COLORS[i % DIR_COLORS.length];
        const pts = p.shape?.length ? p.shape : p.stops.map((s) => [s.lat, s.lon]);
        if (pts.length) { L.polyline(pts, { color: col, weight: 4, opacity: 0.8 }).addTo(m); bounds.push(...pts); }
        if (!p.approx) p.stops.forEach((s) => L.circleMarker([s.lat, s.lon], { radius: 4, color: col, fillOpacity: 1 }).bindPopup(esc(s.name)).addTo(m));
      });
      if (bounds.length) m.fitBounds(bounds, { padding: [20, 20] });
    }
    const real = l.patterns.filter((p) => !p.approx && p.stops.length);
    $('#stops').innerHTML = real.map((p, i) => `<details class="card"><summary><b style="color:${DIR_COLORS[i % 4]}">●</b> Sentido ${esc(p.headsign)} — ${p.stops.length} pontos</summary><ul class="stops">${p.stops.map((s) => `<li>${esc(s.name)} <span class="muted small">+${Math.round(s.t / 60)} min</span></li>`).join('')}</ul></details>`).join('');
  }
}

// ---------- planejador ----------
const plannerState = store.get('planner', { from: null, to: null });
async function geocode(q) {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&lat=-25.50&lon=-49.22&limit=6&lang=pt&bbox=-49.75,-25.95,-48.85,-25.15`;
  const r = await fetch(url);
  const j = await r.json();
  return j.features.map((f) => {
    const p = f.properties;
    const name = [p.name, p.street && `${p.street}${p.housenumber ? ', ' + p.housenumber : ''}`, p.district || p.locality, p.city].filter(Boolean);
    return { label: [...new Set(name)].join(' · '), lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] };
  });
}

async function plannerView() {
  setTitle('Trajeto');
  setTab('trajeto');
  const idx = await loadIndex();
  const now = serviceNow();
  view().innerHTML = `
    <div class="card">
      <div class="field"><input type="text" id="from" placeholder="De onde? (endereço, bairro, lugar)" autocomplete="off"><div class="suggest" id="sfrom" hidden></div></div>
      <div class="field"><input type="text" id="to" placeholder="Para onde?" autocomplete="off"><div class="suggest" id="sto" hidden></div></div>
      <div class="row small" style="flex-wrap:wrap;margin-bottom:8px">
        <button class="btn" id="gps">📍 Usar minha localização</button>
        <button class="btn" id="pick">🗺 Marcar no mapa</button>
        <button class="btn icon" id="swap" aria-label="Inverter">⇅</button>
      </div>
      <div class="grid2">
        <select id="day">${['du', 'sab', 'dom'].map((d) => `<option value="${d}" ${d === now.day ? 'selected' : ''}>${DAYS[d]}${d === now.day ? ' (hoje)' : ''}</option>`).join('')}</select>
        <input type="time" id="time" value="${hhmm(now.min)}">
      </div>
      <button class="btn primary block" id="go" style="margin-top:10px">Buscar melhor ônibus</button>
    </div>
    <div class="map" id="pmap"></div>
    <div id="results"></div>`;

  const st = { from: plannerState.from, to: plannerState.to, picking: null };
  const map = makeMap($('#pmap'));
  const markers = {};
  let routeLayer = null;
  const setPoint = (which, p) => {
    st[which] = p;
    $(`#${which}`).value = p ? p.label : '';
    store.set('planner', { from: st.from, to: st.to });
    if (!map) return;
    markers[which]?.remove();
    if (p) markers[which] = L.marker([p.lat, p.lon], { title: which === 'from' ? 'Origem' : 'Destino' }).bindTooltip(which === 'from' ? 'A' : 'B', { permanent: true, direction: 'top' }).addTo(map);
  };
  setPoint('from', st.from);
  setPoint('to', st.to);

  for (const which of ['from', 'to']) {
    const input = $(`#${which}`), box = $(`#s${which}`);
    let timer;
    input.addEventListener('focus', () => { st.focus = which; });
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const q = input.value.trim();
      if (q.length < 3) { box.hidden = true; return; }
      timer = setTimeout(async () => {
        try {
          const res = await geocode(q);
          box.innerHTML = res.length ? res.map((r, i) => `<button data-i="${i}">${esc(r.label)}</button>`).join('') : '<button disabled>Nada encontrado</button>';
          box.hidden = false;
          box.onclick = (e) => {
            const b = e.target.closest('button[data-i]');
            if (!b) return;
            setPoint(which, res[Number(b.dataset.i)]);
            box.hidden = true;
            map?.setView([res[b.dataset.i].lat, res[b.dataset.i].lon], 15);
          };
        } catch { box.hidden = true; toast('Busca de endereço indisponível agora'); }
      }, 350);
    });
    input.addEventListener('blur', () => setTimeout(() => (box.hidden = true), 250));
  }
  $('#gps').addEventListener('click', () => {
    if (!navigator.geolocation) return toast('Seu navegador não informa a localização');
    navigator.geolocation.getCurrentPosition(
      (pos) => { setPoint(st.focus === 'to' ? 'to' : 'from', { label: 'Minha localização', lat: pos.coords.latitude, lon: pos.coords.longitude }); map?.setView([pos.coords.latitude, pos.coords.longitude], 15); },
      () => toast('Não consegui pegar sua localização'),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  });
  $('#pick').addEventListener('click', () => {
    st.picking = st.from ? 'to' : 'from';
    toast(`Toque no mapa para marcar ${st.picking === 'from' ? 'a origem' : 'o destino'}`);
  });
  map?.on('click', (e) => {
    if (!st.picking) return;
    setPoint(st.picking, { label: `Ponto no mapa (${e.latlng.lat.toFixed(4)}, ${e.latlng.lng.toFixed(4)})`, lat: e.latlng.lat, lon: e.latlng.lng });
    st.picking = st.picking === 'from' && !st.to ? 'to' : null;
    if (st.picking) toast('Agora toque no destino');
  });
  $('#swap').addEventListener('click', () => { const a = st.from; setPoint('from', st.to); setPoint('to', a); });

  $('#go').addEventListener('click', async () => {
    if (!st.from || !st.to) return toast('Escolha a origem e o destino');
    const out = $('#results');
    out.innerHTML = '<p class="empty">Calculando…</p>';
    const day = $('#day').value;
    let t0 = toMin($('#time').value || hhmm(now.min));
    if (day === now.day && t0 < 180) t0 += 1440;
    try {
      const net = await loadNet(day);
      const res = plan(net, [st.from.lat, st.from.lon], [st.to.lat, st.to.lon], t0, { fares: idx.fares });
      if (!res.length) {
        out.innerHTML = `<div class="card empty">Não achei ônibus para esse trajeto nas próximas horas.<br><br><a class="btn" target="_blank" rel="noopener" href="${gmaps(st)}">Abrir no Google Maps ↗</a></div>`;
        return;
      }
      out.innerHTML = res.map((j, k) => journeyCard(net, j, k, idx)).join('') +
        `<p class="small muted">Horários em pontos intermediários são estimados. Tarifa é uma estimativa (integração conforme o sistema). <a target="_blank" rel="noopener" href="${gmaps(st)}">Comparar no Google Maps ↗</a></p>`;
      const draw = (k) => {
        document.querySelectorAll('.option').forEach((o) => o.classList.toggle('sel', Number(o.dataset.k) === k));
        if (!map) return;
        routeLayer?.remove();
        routeLayer = L.featureGroup().addTo(map);
        res[k].legs.forEach((leg) => {
          if (leg.type !== 'bus') return;
          const p = net.pats[leg.pat];
          const pts = p.s.slice(leg.fromIdx, leg.toIdx + 1).map((s) => [net.stops[s][0], net.stops[s][1]]);
          L.polyline(pts, { color: { urbs: '#1565c0', metro: '#c62828', sjp: '#2e7d32' }[leg.line[1]], weight: 5 }).addTo(routeLayer);
        });
        Object.values(markers).forEach((mk) => mk && routeLayer.addLayer(L.marker(mk.getLatLng(), { opacity: 0 })));
        if (routeLayer.getLayers().length) map.fitBounds(routeLayer.getBounds(), { padding: [24, 24] });
      };
      out.onclick = (e) => { const o = e.target.closest('.option'); if (o && !e.target.closest('a')) draw(Number(o.dataset.k)); };
      draw(0);
    } catch (e) {
      out.innerHTML = `<div class="card empty">Erro ao calcular: ${esc(e.message)}</div>`;
    }
  });
  if (st.from && st.to && map) map.fitBounds([[st.from.lat, st.from.lon], [st.to.lat, st.to.lon]], { padding: [30, 30] });
}

const gmaps = (st) => `https://www.google.com/maps/dir/?api=1&origin=${st.from.lat},${st.from.lon}&destination=${st.to.lat},${st.to.lon}&travelmode=transit`;

function journeyCard(net, j, k, idx) {
  const stopName = (i) => (i == null ? '' : net.stops[i][3] ? 'ponto aproximado' : net.stops[i][2]);
  const buses = j.legs.filter((l) => l.type === 'bus');
  const legs = j.legs.map((l) => {
    if (l.type === 'walk') {
      if (l.min < 1) return '';
      return `<div class="leg"><div class="when">${hhmm(l.dep)}</div><div class="grow small">🚶 Andar ${l.min} min${l.to != null ? ` até <b>${esc(stopName(l.to))}</b>` : ' até o destino'}</div></div>`;
    }
    const [id, sys, code, name] = l.line;
    const n = l.toIdx - l.fromIdx;
    return `<div class="leg"><div class="when">${hhmm(l.dep)}</div><div class="grow">
      <div class="row"><span class="badge ${sys}">${esc(code)}</span><a class="grow ellipsis small" href="#/linha/${encodeURIComponent(id)}">${esc(name)}</a></div>
      <div class="small muted">Embarque em ${esc(stopName(l.from))} · sentido ${esc(l.headsign)}<br>${n} ${n === 1 ? 'parada' : 'paradas'} · desce às ${hhmm(l.arr)} em ${esc(stopName(l.to))}<br>Saída do ponto inicial às ${hhmm(l.start)}</div></div></div>`;
  }).join('');
  const dur = Math.round(j.arr - j.dep);
  return `<div class="card option" data-k="${k}">
    <div class="sum"><span class="big">${hhmm(j.dep)} → ${hhmm(j.arr)}</span><span class="pill">${dur} min</span>
    <span class="pill">${j.transfers ? `${j.transfers} baldeação${j.transfers > 1 ? 'ões' : ''}` : buses.length ? 'direto' : 'a pé'}</span>
    <span class="pill">≈ ${money(j.fare.total)}</span>${k === 0 ? '<span class="pill warn">mais rápido</span>' : ''}</div>
    <div class="row" style="gap:4px;margin:6px 0">${buses.map((b) => `<span class="badge ${b.line[1]}">${esc(b.line[2])}</span>`).join(' › ')}</div>
    <details ${k === 0 ? 'open' : ''}><summary class="small muted">Ver passo a passo</summary>${legs}</details></div>`;
}

// ---------- mais ----------
async function moreView() {
  setTitle('Mais');
  setTab('mais');
  const idx = await loadIndex();
  const f = idx.fares || {};
  const sysRow = (s) => {
    const x = idx.systems[s] || {};
    return `<li><div class="item"><span class="badge ${s}">${SYS[s].slice(0, 3)}</span><div class="grow"><div>${esc(f[s]?.nome || SYS[s])}</div><div class="small muted">${x.count || 0} linhas · coletado ${x.fetchedAt ? new Date(x.fetchedAt).toLocaleString('pt-BR') : '—'}</div></div></div></li>`;
  };
  view().innerHTML = `
    <div class="card"><h2>💰 Tarifas</h2><ul class="list">${['urbs', 'metro', 'sjp'].map((s) => `<li><div class="item"><span class="badge ${s}">${SYS[s].slice(0, 3)}</span><div class="grow"><div><b>${money(f[s]?.valor)}</b>${f[s]?.cartao && f[s]?.cartao !== f[s]?.valor ? ` · cartão ${money(f[s].cartao)}` : ''}${f[s]?.pix ? ` · PIX ${money(f[s].pix)}` : ''}</div><div class="small muted">${esc(f[s]?.obs || '')} ${f[s]?.fonte ? `<a href="${esc(f[s].fonte)}" target="_blank" rel="noopener">fonte</a>` : ''}</div></div></div></li>`).join('')}</ul></div>
    <div class="card"><h2>🔄 Atualização dos dados</h2><p class="small muted">Os horários são baixados automaticamente das fontes oficiais duas vezes por dia.</p><ul class="list">${['urbs', 'metro', 'sjp'].map(sysRow).join('')}</ul>
      <button class="btn block" id="refresh" style="margin-top:8px">Recarregar dados agora</button></div>
    <div class="card"><h2>📲 Instalar no celular</h2><p class="small">No Android (Chrome): menu ⋮ → <b>Instalar app</b>. No iPhone (Safari): botão compartilhar → <b>Adicionar à Tela de Início</b>. Depois disso ele abre como app e funciona sem internet para horários.</p></div>
    <div class="card small muted"><h2>Fontes</h2>Curitiba: URBS (urbs.curitiba.pr.gov.br). Metropolitanas: Metrocard/AMEP e mapas Mobilibus. São José dos Pinhais: PDFs e mapas da Prefeitura. App pessoal, sem vínculo com esses órgãos.</div>`;
  $('#refresh').addEventListener('click', async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.includes('data')).map((k) => caches.delete(k)));
    location.reload();
  });
}

// ---------- roteador ----------
async function route() {
  clearMaps();
  const [path, qs] = (location.hash.slice(1) || '/').split('?');
  const params = new URLSearchParams(qs || '');
  const parts = path.split('/').filter(Boolean);
  try {
    if (!parts.length) await homeView();
    else if (parts[0] === 'linhas') await linesView(params);
    else if (parts[0] === 'linha') await lineView(decodeURIComponent(parts[1]), params);
    else if (parts[0] === 'trajeto') await plannerView();
    else if (parts[0] === 'mais') await moreView();
    else location.hash = '#/';
  } catch (e) {
    console.error(e);
    view().innerHTML = `<div class="card empty">Não foi possível carregar (${esc(e.message)}). Verifique a internet e tente de novo.</div>`;
  }
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
route();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
