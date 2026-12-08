'use strict';
/* Compras: listas de compra y seguimiento de precios (fase 1, ingreso manual).
   Datos en localStorage, funciona offline. Sincroniza con Google Sheets vía Apps Script. */

const LS_DB = 'compras_db_v1', LS_META = 'compras_meta_v1';
const SHEETS = Object.keys(SCHEMA);
const KEY = t => SCHEMA[t][0][0];
const fmt = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });
const money = n => (n == null || n === '' || isNaN(n)) ? '-' : fmt.format(Math.round(n));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const today = () => new Date().toLocaleDateString('sv');
const daysBetween = (a, b) => Math.floor((new Date(b) - new Date(a)) / 864e5);
const $ = (s, e = document) => e.querySelector(s);

const TIPOS_COMPRA = [['recurrente', 'Recurrente (se repone)'], ['ocasional', 'Ocasional'], ['unica', 'Única (se compra una vez)']];
const COMPARAR = [['unitario', 'Precio unitario (por litro, kg, unidad)'], ['total', 'Total con envío']];
const TIPOS_TIENDA = [['web', 'Web propia'], ['shopify', 'Shopify'], ['woo', 'WooCommerce'], ['instagram', 'Instagram / WhatsApp'], ['fisica', 'Tienda física'], ['otra', 'Otra']];
const UNIDADES = [['', 'Sin pack'], ['un', 'unidades'], ['ml', 'ml'], ['l', 'lt (litros)'], ['g', 'gramos'], ['kg', 'kg']];
const UNIDADES_PROD = [['', 'Sin unidad'], ['un', 'Unidad (un)'], ['kg', 'Kilos (kg)'], ['g', 'Gramos (g)'], ['lt', 'Litros (lt)'], ['ml', 'Mililitros (ml)'], ['pack', 'Pack'], ['caja', 'Caja'], ['docena', 'Docena'], ['par', 'Par'], ['m', 'Metros (m)']];
const ESTADOS_LINK = [['ok', 'Activo'], ['roto', 'Roto'], ['bloqueado', 'Bloqueado'], ['porVerificar', 'Por verificar']];
const PRIORIDADES = [['alta', 'Alta'], ['media', 'Media'], ['baja', 'Baja']];
const PRIO_ORD = { alta: 0, media: 1, baja: 2 };
const PRIO_LABEL = { alta: 'Prioridad alta', media: 'Prioridad media', baja: 'Prioridad baja' };

/* ---------- Datos ---------- */
let DB = {}, META = {};
const SEED_AT = '2026-11-08T00:00:00.000Z';
const SEED_CATS = [
  ['cat-hogar', 'Hogar', '', 'unica', 'total', 1],
  ['cat-hogar-muebles', 'Muebles', 'cat-hogar', 'unica', 'total', 1],
  ['cat-hogar-aseo', 'Aseo', 'cat-hogar', 'recurrente', 'unitario', 2],
  ['cat-hogar-merc', 'Mercadería', 'cat-hogar', 'recurrente', 'unitario', 3],
  ['cat-personal', 'Personal', '', 'unica', 'total', 2],
  ['cat-personal-ropa', 'Ropa', 'cat-personal', 'unica', 'total', 1],
  ['cat-personal-zapatos', 'Zapatos', 'cat-personal', 'unica', 'total', 2],
  ['cat-personal-perfumes', 'Perfumes', 'cat-personal', 'ocasional', 'unitario', 3],
  ['cat-personal-higiene', 'Higiene', 'cat-personal', 'recurrente', 'unitario', 4],
  ['cat-tec', 'Tecnología', '', 'unica', 'total', 3],
  ['cat-tec-audifonos', 'Audífonos', 'cat-tec', 'unica', 'total', 1],
  ['cat-tec-afeitadora', 'Afeitadora', 'cat-tec', 'unica', 'total', 2]
];
const SEED_CATS_TAREAS = [
  ['ctar-casa', 'Casa', 1],
  ['ctar-personal', 'Personal', 2],
  ['ctar-pichidangui', 'Pichidangui', 3],
  ['ctar-cuentas', 'Cuentas bancarias', 4]
];
const CFG_DEFAULT = { comuna: 'Peñalolén', diasSinActualizar: 14, margenMinimo: 5, bajoPromedio: 10, minObservaciones: 3, diasSilencio: 7 };

function load() {
  try { DB = JSON.parse(localStorage.getItem(LS_DB)) || {}; } catch { DB = {}; }
  try { META = JSON.parse(localStorage.getItem(LS_META)) || {}; } catch { META = {}; }
  // Si esta versión trae hojas nuevas, se fuerza una descarga completa en la próxima sincronización.
  let nuevas = false;
  SHEETS.forEach(t => { if (!DB[t]) { DB[t] = []; nuevas = true; } });
  if (nuevas) { META.since = ''; persistMeta(); }
  if (!DB.Categorias.length) {
    SEED_CATS.forEach(([id, nombre, padreId, tipoCompra, compararPor, orden]) =>
      DB.Categorias.push({ id, nombre, padreId, tipoCompra, compararPor, orden, archivada: 0, updatedAt: SEED_AT, eliminado: 0, _d: 1 }));
    Object.entries(CFG_DEFAULT).forEach(([clave, valor]) =>
      DB.Config.push({ clave, valor: String(valor), updatedAt: SEED_AT, eliminado: 0, _d: 1 }));
    persist();
  }
  if (!DB.CategoriasTareas.length) {
    SEED_CATS_TAREAS.forEach(([id, nombre, orden]) =>
      DB.CategoriasTareas.push({ id, nombre, orden, updatedAt: SEED_AT, eliminado: 0, _d: 1 }));
    persist();
  }
}
function persist() { localStorage.setItem(LS_DB, JSON.stringify(DB)); }
function persistMeta() { localStorage.setItem(LS_META, JSON.stringify(META)); }

const rec = (t, id) => DB[t].find(r => r[KEY(t)] === id);
const live = t => DB[t].filter(r => !r.eliminado);
function save(t, r) {
  r.updatedAt = new Date().toISOString(); r._d = 1;
  const i = DB[t].findIndex(x => x[KEY(t)] === r[KEY(t)]);
  if (i < 0) DB[t].push(r); else DB[t][i] = r;
  persist(); scheduleSync();
}
function remove(t, id) { const r = rec(t, id); if (r) { r.eliminado = 1; save(t, r); } }
function cfg(k) {
  const r = DB.Config.find(x => x.clave === k && !x.eliminado);
  const v = r ? r.valor : CFG_DEFAULT[k];
  return typeof CFG_DEFAULT[k] === 'number' ? Number(v) : v;
}
function setCfg(k, v) {
  const r = DB.Config.find(x => x.clave === k) || { clave: k, eliminado: 0 };
  r.valor = String(v); r.eliminado = 0; save('Config', r);
}

/* ---------- Lógica de costos ---------- */
function costs(p) {
  const c = +p.precioContado || 0, o = +p.otrosCostos || 0;
  const umbral = (p.envioGratisDesde === '' || p.envioGratisDesde == null) ? null : +p.envioGratisDesde;
  const env = (p.envio === '' || p.envio == null) ? null : +p.envio;
  const free = umbral != null && c >= umbral;
  const despacho = c + o + (free ? 0 : (env || 0));
  const retiro = p.retiroDisponible ? c + o : null;
  const useRetiro = retiro != null && retiro < despacho;
  const cuotas = (p.cuotasN && p.cuotaValor) ? p.cuotasN * p.cuotaValor : null;
  return {
    contado: c, despacho, retiro, free, umbral,
    best: useRetiro ? retiro : despacho,
    modo: useRetiro ? 'retiro' : 'despacho',
    cotizar: !free && env == null && !useRetiro,
    cuotasTotal: cuotas,
    interes: cuotas != null && cuotas > c + 1
  };
}
function unitPrice(total, link) {
  if (!link || !link.contenidoPack || !link.unidadPack) return null;
  let q = link.contenidoPack, u = link.unidadPack;
  if (u === 'l') { q *= 1000; u = 'ml'; }
  if (u === 'kg') { q *= 1000; u = 'g'; }
  const per = (u === 'ml' || u === 'g') ? 100 : 1;
  return { v: total * per / q, label: per === 100 ? `por 100 ${u}` : 'por unidad' };
}
function priceObs(linkId) {
  return live('Precios').filter(p => p.linkId === linkId).sort((a, b) => (a.fecha + a.updatedAt).localeCompare(b.fecha + b.updatedAt));
}
const lastPrice = linkId => { const o = priceObs(linkId); return o[o.length - 1]; };
function offersOf(prodId) {
  const list = live('Links').filter(l => l.productoId === prodId).map(l => {
    const price = lastPrice(l.id);
    return { link: l, tienda: rec('Tiendas', l.tiendaId), price, c: price ? costs(price) : null };
  });
  return list.sort((a, b) => {
    const av = a.price && a.price.disponible, bv = b.price && b.price.disponible;
    if (av !== bv) return av ? -1 : 1;
    return (a.c ? a.c.best : 1e12) - (b.c ? b.c.best : 1e12);
  });
}
// Un precio "por verificar" (por ejemplo, una variación brusca importada) no compite ni entra a las estadísticas hasta que lo confirmes.
const verified = p => p && p.estadoRevision !== 'porVerificar';
const bestOffer = prodId => offersOf(prodId).find(o => o.price && o.price.disponible && verified(o.price));
function stats(prodId) {
  const obs = live('Precios').filter(p => p.productoId === prodId && p.disponible && verified(p));
  const tot = obs.map(p => ({ f: p.fecha, v: costs(p).best })).sort((a, b) => a.f.localeCompare(b.f));
  const vals = tot.map(x => x.v);
  const lim = new Date(); lim.setDate(lim.getDate() - 30);
  const r = tot.filter(x => new Date(x.f) >= lim);
  return {
    n: tot.length, tot,
    min: vals.length ? Math.min(...vals) : null,
    max: vals.length ? Math.max(...vals) : null,
    avg30: r.length ? r.reduce((a, x) => a + x.v, 0) / r.length : null
  };
}
function goodMoment(prod) {
  const b = bestOffer(prod.id);
  if (!b) return null;
  const st = stats(prod.id), v = b.c.best, why = [];
  if (prod.precioObjetivo && v <= prod.precioObjetivo) why.push('objetivo');
  if (st.n >= cfg('minObservaciones') && st.max > st.min * 1.02) {
    if (v <= st.min * (1 + cfg('margenMinimo') / 100)) why.push('minimo');
    if (st.avg30 && v <= st.avg30 * (1 - cfg('bajoPromedio') / 100)) why.push('promedio');
  }
  return why.length ? why : null;
}
const WHY = { objetivo: 'bajo tu precio objetivo', minimo: 'cerca del mínimo histórico', promedio: 'bajo el promedio de 30 días' };

/* ---------- Tareas: ayudas ---------- */
const tcatName = id => { const c = rec('CategoriasTareas', id); return c && !c.eliminado ? c.nombre : ''; };
const tcats = () => live('CategoriasTareas').sort((a, b) => ((a.orden || 0) - (b.orden || 0)) || a.nombre.localeCompare(b.nombre));
const tcatOptions = () => [['', 'Sin categoría'], ...tcats().map(c => [c.id, c.nombre])];
const fechaCorta = s => s ? new Date(s + 'T00:00:00').toLocaleDateString('es-CL', { weekday: 'short', day: 'numeric', month: 'short' }) : '';
const haceTxt = d => d <= 0 ? 'hoy' : (d === 1 ? 'ayer' : `hace ${d} días`);
function tareaEstado(t) {
  if (!t.fechaLimite) return 'sinfecha';
  const h = today();
  return t.fechaLimite < h ? 'atrasada' : (t.fechaLimite === h ? 'hoy' : 'proxima');
}
const cmpTarea = (a, b) =>
  (a.fechaLimite || '9999').localeCompare(b.fechaLimite || '9999')
  || ((PRIO_ORD[a.prioridad] ?? 1) - (PRIO_ORD[b.prioridad] ?? 1))
  || String(a.titulo).localeCompare(String(b.titulo));
// Subtareas de una tarea, en el orden en que se crearon (el id empieza con la hora de creación).
const subsOfT = id => live('Tareas').filter(s => s.padreId === id).sort((a, b) => a.id < b.id ? -1 : 1);

/* ---------- Alertas (se calculan al vuelo) ---------- */
function computeAlerts() {
  const out = [], hoy = today();
  live('Productos').filter(p => p.estado === 'vigilando').forEach(p => {
    const cat = rec('Categorias', p.categoriaId);
    const b = bestOffer(p.id), gm = goodMoment(p);
    if (gm) out.push({ key: `precio:${p.id}`, tipo: gm.includes('objetivo') ? 'objetivo' : 'momento', prodId: p.id,
      texto: `${p.nombre}: ${money(b.c.best)} en ${b.tienda ? b.tienda.nombre : 'tienda'} (${gm.map(x => WHY[x]).join(', ')})` });
    if (cat && cat.tipoCompra === 'recurrente' && p.ultimaCompra && p.frecuenciaDias && daysBetween(p.ultimaCompra, hoy) >= p.frecuenciaDias)
      out.push({ key: `reponer:${p.id}`, tipo: 'reponer', prodId: p.id,
        texto: `${p.nombre}: toca reponer (última compra hace ${daysBetween(p.ultimaCompra, hoy)} días)` });
    const links = live('Links').filter(l => l.productoId === p.id);
    if (links.length) {
      const fechas = links.map(l => lastPrice(l.id)).filter(Boolean).map(x => x.fecha).sort();
      const ult = fechas[fechas.length - 1];
      if (!ult || daysBetween(ult, hoy) > cfg('diasSinActualizar'))
        out.push({ key: `sinprecio:${p.id}`, tipo: 'sinprecio', prodId: p.id,
          texto: `${p.nombre}: ${ult ? 'sin precio nuevo hace ' + daysBetween(ult, hoy) + ' días' : 'aún sin precio registrado'}` });
    }
  });
  live('Links').filter(l => l.estadoLink && l.estadoLink !== 'ok').forEach(l => {
    const p = rec('Productos', l.productoId), t = rec('Tiendas', l.tiendaId);
    if (p && !p.eliminado) out.push({ key: `link:${l.id}`, tipo: 'link', prodId: p.id,
      texto: `${p.nombre} en ${t ? t.nombre : 'tienda'}: link ${l.estadoLink}` });
  });
  live('Tareas').filter(t => !t.padreId && t.estado !== 'hecha' && t.fechaLimite && t.fechaLimite <= hoy).sort(cmpTarea).forEach(t => {
    const d = daysBetween(t.fechaLimite, hoy), cat = tcatName(t.categoriaId);
    out.push({ key: `tarea:${t.id}`, tipo: 'tarea', tareaId: t.id,
      texto: `${t.titulo}: ${d > 0 ? 'atrasada hace ' + d + (d === 1 ? ' día' : ' días') : 'vence hoy'}${cat ? ' (' + cat + ')' : ''}` });
  });
  return out.filter(a => {
    const d = rec('Alertas', a.key);
    return !(d && !d.eliminado && d.estado === 'descartada' && daysBetween(d.fecha, hoy) < cfg('diasSilencio'));
  });
}
const ALERT_LABEL = { objetivo: ['Bajo tu objetivo', 'good'], momento: ['Buen momento', 'good'], reponer: ['Reponer', 'warn'], sinprecio: ['Sin precio al día', ''], link: ['Link con problema', 'bad'], tarea: ['Tarea', 'warn'] };

/* ---------- Categorías ---------- */
const catName = id => { const c = rec('Categorias', id); if (!c) return '-'; const p = c.padreId && rec('Categorias', c.padreId); return p ? `${p.nombre} › ${c.nombre}` : c.nombre; };
const topCats = () => live('Categorias').filter(c => !c.padreId).sort((a, b) => a.orden - b.orden);
const kidsOf = id => live('Categorias').filter(c => c.padreId === id).sort((a, b) => a.orden - b.orden);
function leafOptions(includeArchived) {
  const opts = [];
  topCats().filter(t => includeArchived || !t.archivada).forEach(t => {
    const ks = kidsOf(t.id).filter(k => includeArchived || !k.archivada);
    if (ks.length) opts.push({ g: t.nombre, items: ks.map(k => [k.id, k.nombre]) }); else opts.push([t.id, t.nombre]);
  });
  return opts;
}
// Categorías de una tienda: ids separados por coma, solo los que siguen existiendo.
const storeCatIds = t => String(t.categorias || '').split(',').filter(id => { const c = id && rec('Categorias', id); return c && !c.eliminado; });
const topOf = id => { const c = rec('Categorias', id); if (!c || c.eliminado) return null; return c.padreId ? (rec('Categorias', c.padreId) || c) : c; };

/* ---------- Formularios ---------- */
const nonneg = fs => fs.map(f => f.type === 'num' ? { min: 0, ...f } : f);
const opt = (o, v) => `<option value="${esc(o[0])}" ${String(o[0]) === String(v) ? 'selected' : ''}>${esc(o[1])}</option>`;
function fieldHtml(f, vals) {
  const v = vals[f.k] ?? f.def ?? '';
  const hint = f.hint ? `<div class="mut small">${esc(f.hint)}</div>` : '';
  if (f.type === 'check') return `<label class="inl"><input type="checkbox" name="${f.k}" ${v ? 'checked' : ''}> ${esc(f.label)}</label>${hint}`;
  let ctl;
  if (f.type === 'select') {
    let opts = f.opts;
    const known = o => o.g ? o.items.some(i => String(i[0]) === String(v)) : String(o[0]) === String(v);
    if (f.keep && v !== '' && !opts.some(known)) opts = [...opts, [v, v]];
    ctl = `<select name="${f.k}" ${f.req ? 'required' : ''}>${opts.map(o => o.g ? `<optgroup label="${esc(o.g)}">${o.items.map(i => opt(i, v)).join('')}</optgroup>` : opt(o, v)).join('')}</select>`;
  } else if (f.type === 'area') {
    ctl = `<textarea name="${f.k}" rows="${f.rows || 3}"${f.mono ? ' style="font-family:monospace;font-size:12px" spellcheck="false" autocapitalize="none" autocorrect="off"' : ''}>${esc(v)}</textarea>`;
  } else if (f.type === 'multi') {
    const sel = (Array.isArray(v) ? v : String(v).split(',')).filter(Boolean).map(String);
    const one = o => `<label class="inl"><input type="checkbox" name="${f.k}" value="${esc(o[0])}" ${sel.includes(String(o[0])) ? 'checked' : ''}> ${esc(o[1])}</label>`;
    ctl = f.opts.map(o => o.g ? `<div class="mut small" style="margin-top:8px">${esc(o.g)}</div>${o.items.map(one).join('')}` : one(o)).join('') || '<div class="mut">Sin opciones disponibles.</div>';
  } else {
    const extra = f.type === 'num'
      ? `step="any" inputmode="decimal"${f.min != null ? ` min="${f.min}"` : ''}`
      : (f.type === 'url' ? 'inputmode="url" autocapitalize="none" autocorrect="off"' : '');
    ctl = `<input name="${f.k}" type="${f.type === 'num' ? 'number' : (f.type || 'text')}" ${extra} value="${esc(v)}" ${f.req ? 'required' : ''} ${f.ph ? `placeholder="${esc(f.ph)}"` : ''}>`;
  }
  return `<label>${esc(f.label)}${f.req ? ' *' : ''}</label>${ctl}${hint}`;
}
function formModal(title, fields, vals, cb, submitLabel) {
  const d = document.createElement('dialog');
  d.innerHTML = `<form method="dialog" novalidate><h2>${esc(title)}</h2>${fields.map(f => fieldHtml(f, vals)).join('')}
    <div class="row end"><button type="button" class="ghost" data-x>Cancelar</button><button class="primary">${esc(submitLabel || 'Guardar')}</button></div></form>`;
  document.body.append(d); d.showModal();
  const form = $('form', d);
  $('[data-x]', d).onclick = () => d.close();
  d.addEventListener('close', () => d.remove());
  fields.forEach(f => { if (f.onchange) form.elements[f.k].addEventListener('change', () => f.onchange(form)); });
  form.onsubmit = ev => {
    ev.preventDefault();
    const v = {};
    for (const f of fields) {
      if (f.type === 'multi') { v[f.k] = [...form.querySelectorAll(`[name="${f.k}"]:checked`)].map(x => x.value); continue; }
      if (f.type === 'check') { v[f.k] = form.elements[f.k].checked ? 1 : 0; continue; }
      const el = form.elements[f.k];
      let raw = el.value.trim();
      if (f.req && raw === '') { alert(`Falta completar: ${f.label}`); el.focus(); return; }
      if (f.type === 'num') {
        if (raw === '') { v[f.k] = null; continue; }
        const n = Number(raw);
        if (isNaN(n)) { alert(`${f.label}: escribe solo un número`); el.focus(); return; }
        if (f.min != null && n < f.min) { alert(`${f.label} no puede ser menor a ${f.min}`); el.focus(); return; }
        v[f.k] = n; continue;
      }
      if (f.type === 'url' && raw && !/^https?:\/\//i.test(raw)) raw = 'https://' + raw;
      v[f.k] = raw;
    }
    if (cb(v) === false) return;
    d.close(); render();
  };
}

/* ---------- Estado de vista ---------- */
const S = { view: 'inicio', param: null, q: '', fcat: '', ttab: 'rapida', tcat: '', tprio: '', rOpen: false, tOpen: false, tFiltro: false, revOpen: false };
const TITLES = { inicio: 'Inicio', productos: 'Productos en Búsqueda', producto: 'Producto', listas: 'Listas de Compras', lista: 'Lista', tareas: 'Tareas', tcategorias: 'Categorías de tareas', alertas: 'Alertas', mas: 'Más', categorias: 'Categorías', tiendas: 'Tiendas', config: 'Configuración' };
const NAVMAP = { producto: 'productos', lista: 'listas', tcategorias: 'tareas', categorias: 'mas', tiendas: 'mas', config: 'mas' };

function pill(txt, cls) { return `<span class="pill ${cls || ''}">${esc(txt)}</span>`; }
function alertRow(a) {
  const [lbl, cls] = ALERT_LABEL[a.tipo];
  const act = a.tareaId ? 'data-act="tarea-open"' : `data-act="prod-open" data-id="${a.prodId}"`;
  return `<div class="card click" ${act}>${pill(lbl, cls)}<div>${esc(a.texto)}</div></div>`;
}
function backBtn(to) { return `<button class="mini" data-act="nav" data-id="${to}">‹ Volver</button>`; }

/* ---------- Vistas ---------- */
const VIEWS = {};

function storeReviewHtml() {
  const hoy = today();
  const ts = live('Tiendas').sort((a, b) => a.nombre.localeCompare(b.nombre));
  if (!ts.length) return '';
  const rows = ts.map(t => {
    const obs = live('Precios').filter(p => p.tiendaId === t.id).sort((a, b) => (a.fecha + a.updatedAt).localeCompare(b.fecha + b.updatedAt));
    const last = obs[obs.length - 1];
    const links = live('Links').filter(l => l.tiendaId === t.id);
    const prob = links.filter(l => l.estadoLink && l.estadoLink !== 'ok').length;
    const cuando = last ? `${fechaCorta(last.fecha)} (${haceTxt(daysBetween(last.fecha, hoy))})` : 'Sin revisión aún';
    const how = last ? (last.metodo && last.metodo !== 'manual' ? 'automática' : 'manual') : '';
    return `<div class="row between small" style="padding:6px 0;border-bottom:1px solid var(--line)">
      <div><b>${esc(t.nombre)}</b><div class="mut">${links.length} link(s)${how ? ' · revisión ' + how : ''}</div></div>
      <div style="text-align:right">${esc(cuando)}${prob ? `<div>${pill(prob + ' con problema', 'bad')}</div>` : ''}</div></div>`;
  }).join('');
  return `<details id="revdet" style="margin:10px 0" ${S.revOpen ? 'open' : ''}><summary>Última revisión de las tiendas (${ts.length})</summary>
    <div class="card" style="margin-top:6px;padding:4px 12px">${rows}</div></details>`;
}

VIEWS.inicio = () => {
  const al = computeAlerts();
  const group = tipos => al.filter(a => tipos.includes(a.tipo));
  const sec = (t, items, vacio) => `<h2>${t}</h2>` + (items.length ? items.slice(0, 5).map(alertRow).join('') : `<div class="mut small">${vacio}</div>`);
  const vig = live('Productos').filter(p => p.estado === 'vigilando').length;
  const despacho = `Despacho a ${esc(cfg('comuna'))}`;
  let syncBox;
  if (!META.url) {
    syncBox = `<div class="warnbox" data-act="nav" data-id="config" style="cursor:pointer">Sincronización no configurada: tus datos están solo en este dispositivo. Toca aquí para configurarla.</div><div class="mut small" style="margin-top:6px">${despacho}</div>`;
  } else if (META.status === 'err' && META.lastError) {
    syncBox = `<div class="warnbox" data-act="nav" data-id="config" style="cursor:pointer"><b>La sincronización falló.</b> ${esc(META.lastError)}</div><div class="mut small" style="margin-top:6px">${despacho}</div>`;
  } else {
    syncBox = `<div class="mut small">${META.lastSync ? 'Sincronizado ' + esc(new Date(META.lastSync).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' })) : 'Aún sin sincronizar'} · ${despacho}</div>`;
  }
  return `<div class="grid2">
      <div class="card"><div class="price">${vig}</div><div class="mut small">productos vigilando</div></div>
      <div class="card click" data-act="nav" data-id="alertas"><div class="price">${al.length}</div><div class="mut small">alertas pendientes</div></div>
    </div>
    ${syncBox}
    ${storeReviewHtml()}
    ${sec('Para comprar ahora', group(['objetivo', 'momento']), 'Nada por ahora. Cuando un precio baje, aparecerá aquí.')}
    ${sec('Por reponer', group(['reponer']), 'Sin reposiciones pendientes.')}
    ${sec('Sin precio actualizado', group(['sinprecio']), 'Todo al día.')}
    ${group(['link']).length ? sec('Links con problemas', group(['link']), '') : ''}
    ${group(['tarea']).length ? sec('Tareas atrasadas o de hoy', group(['tarea']), '') : ''}
    <div class="row wrap" style="margin-top:14px"><button class="primary" data-act="prod-new">+ Producto</button><button class="ghost" data-act="list-new">+ Lista</button></div>`;
};

VIEWS.productos = () => {
  const opts = [['', 'Todas las categorías']];
  topCats().forEach(t => { opts.push([t.id, t.nombre]); kidsOf(t.id).forEach(k => opts.push([k.id, '   ' + k.nombre])); });
  return `<div class="row"><input id="q" placeholder="Buscar producto" value="${esc(S.q)}"><button class="primary" data-act="prod-new">+</button></div>
    <select id="fcat" style="margin:8px 0">${opts.map(o => opt(o, S.fcat)).join('')}</select>
    <div id="plist">${productList()}</div>`;
};
function productList() {
  const q = S.q.toLowerCase();
  const inCat = p => !S.fcat || p.categoriaId === S.fcat || (rec('Categorias', p.categoriaId) || {}).padreId === S.fcat;
  const items = live('Productos').filter(p => inCat(p) && (p.nombre + ' ' + p.especificacion).toLowerCase().includes(q))
    .sort((a, b) => a.nombre.localeCompare(b.nombre));
  if (!items.length) return '<div class="empty">Sin productos. Toca "+" para agregar el primero.</div>';
  return items.map(p => {
    const b = bestOffer(p.id), gm = p.estado === 'vigilando' && goodMoment(p);
    return `<div class="card click" data-act="prod-open" data-id="${p.id}">
      <div class="row between"><h3>${esc(p.nombre)}</h3>${b ? `<span class="price">${money(b.c.best)}</span>` : `<button class="mini" data-act="offer-new" data-id="${p.id}">+ precio</button>`}</div>
      <div class="mut small">${esc(p.especificacion)} ${p.especificacion ? '·' : ''} ${esc(catName(p.categoriaId))}${b && b.tienda ? ' · ' + esc(b.tienda.nombre) : ''}</div>
      <div>${p.estado !== 'vigilando' ? pill(p.estado) : ''}${gm ? pill('Buen momento', 'good') : ''}</div></div>`;
  }).join('');
}

VIEWS.producto = () => {
  const p = rec('Productos', S.param);
  if (!p || p.eliminado) return '<div class="empty">Producto no encontrado.</div>';
  const cat = rec('Categorias', p.categoriaId), st = stats(p.id), offers = offersOf(p.id), gm = goodMoment(p);
  const spark = st.tot.length > 1 ? sparkline(st.tot.map(x => x.v)) : '';
  return `<div class="row between">${backBtn('productos')}<div class="row"><button class="mini" data-act="prod-edit" data-id="${p.id}">Editar</button><button class="mini danger" data-act="prod-del" data-id="${p.id}">Eliminar</button></div></div>
    <h1>${esc(p.nombre)}</h1>
    <div class="mut">${esc(p.especificacion)} ${p.cantidad ? '· ' + p.cantidad + ' ' + esc(p.unidad) : ''}</div>
    <div>${pill(catName(p.categoriaId))}${pill(cat ? cat.tipoCompra : '')}${pill(p.estado)}${gm ? gm.map(x => pill(WHY[x], 'good')).join('') : ''}</div>
    <div class="card" style="margin-top:10px">
      <div class="grid2"><div><div class="mut small">Objetivo</div><b>${money(p.precioObjetivo)}</b></div><div><div class="mut small">Mínimo histórico</div><b>${money(st.min)}</b></div>
      <div><div class="mut small">Promedio 30 días</div><b>${money(st.avg30)}</b></div><div><div class="mut small">Observaciones</div><b>${st.n}</b></div></div>
      ${spark}
      ${p.ultimaCompra ? `<div class="mut small">Última compra: ${esc(p.ultimaCompra)}${p.frecuenciaDias ? ' · cada ' + p.frecuenciaDias + ' días' : ''}</div>` : ''}
    </div>
    <div class="row wrap"><button class="primary" data-act="offer-new" data-id="${p.id}">+ Tienda y precio</button><button class="ghost" data-act="prod-bought" data-id="${p.id}">Marcar comprado</button></div>
    <h2>Ofertas (${offers.length})</h2>
    ${offers.length ? offers.map(o => offerCard(o, cat)).join('') : '<div class="empty">Agrega una tienda con su link y precio.</div>'}
    ${p.notas ? `<h2>Notas</h2><div class="card">${esc(p.notas)}</div>` : ''}`;
};
function sparkline(vals) {
  const w = 300, h = 60, mn = Math.min(...vals), mx = Math.max(...vals), r = (mx - mn) || 1;
  const pts = vals.map((v, i) => `${(i / (vals.length - 1) * (w - 8) + 4).toFixed(1)},${(h - 6 - (v - mn) / r * (h - 12)).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="var(--brand)" stroke-width="2"/></svg>`;
}
function offerCard(o, cat) {
  const { link: l, tienda: t, price: p, c } = o;
  const head = `<div class="row between"><h3>${esc(t ? t.nombre : 'Tienda')}</h3>${l.estadoLink !== 'ok' ? pill(l.estadoLink, 'bad') : ''}</div>
    <div class="mut small">${esc(l.variante)} ${l.contenidoPack ? '· pack ' + l.contenidoPack + ' ' + esc(l.unidadPack) : ''}</div>`;
  const btns = `<div class="row wrap" style="margin-top:8px">${l.url ? `<a href="${esc(l.url)}" target="_blank" rel="noopener"><button class="mini">Abrir link ↗</button></a>` : ''}
    <button class="mini" data-act="price-new" data-id="${l.id}">Nuevo precio</button><button class="mini" data-act="link-edit" data-id="${l.id}">Editar link</button><button class="mini danger" data-act="link-del" data-id="${l.id}">Quitar</button></div>`;
  if (!p) return `<div class="card">${head}<div class="mut">Sin precio registrado.</div>${btns}</div>`;
  const unit = unitPrice(c.best, l);
  const hist = priceObs(l.id).slice().reverse();
  return `<div class="card">${head}
    <div class="row between" style="margin-top:6px"><div><span class="price">${money(p.precioContado)}</span> ${p.precioNormal && p.precioNormal > p.precioContado ? `<span class="mut small"><s>${money(p.precioNormal)}</s></span>` : ''}</div>${p.disponible ? '' : pill('Sin stock', 'bad')}</div>
    ${verified(p) ? '' : `<div class="warnbox">Precio por verificar (no compite por mejor tienda). ${p.evidencia ? 'Evidencia: ' + esc(p.evidencia) : ''}<div class="row wrap" style="margin-top:6px"><button class="mini" data-act="price-ok" data-id="${p.id}">Confirmar precio</button></div></div>`}
    ${p.cuotasN ? `<div class="small">${p.cuotasN} cuotas de ${money(p.cuotaValor)} ${p.sinInteres ? '(sin interés)' : '(con interés)'}</div>` : ''}
    ${c.interes ? `<div class="warnbox">Total en cuotas: ${money(c.cuotasTotal)}, ${money(c.cuotasTotal - c.contado)} más que al contado.</div>` : ''}
    <div class="small mut">Envío a ${esc(cfg('comuna'))}: ${c.free ? 'gratis' : (p.envio == null ? 'por cotizar' : money(p.envio))}${c.umbral && !c.free ? ` (gratis desde ${money(c.umbral)})` : ''}${p.retiroDisponible ? ' · retiro en tienda disponible' : ''}${p.otrosCostos ? ` · otros: ${money(p.otrosCostos)} ${esc(p.otrosDetalle)}` : ''}${p.plazoEntrega ? ' · entrega ' + esc(p.plazoEntrega) : ''}</div>
    <div class="total" style="margin-top:4px">Total ${money(c.best)} <span class="mut small">(${c.modo === 'retiro' ? 'con retiro en tienda' : 'con despacho'}${c.cotizar ? ', envío por cotizar' : ''})</span></div>
    ${unit && (!cat || cat.compararPor === 'unitario' || true) ? `<div class="small">${money(unit.v)} ${unit.label}</div>` : ''}
    <div class="mut small">Precio al ${esc(p.fecha)}</div>
    <details><summary>Historial (${hist.length})</summary>${hist.map(h => `<div class="row between small" style="padding:4px 0"><span>${esc(h.fecha)}</span><span>${money(h.precioContado)} · total ${money(costs(h).best)}</span><button class="mini danger" data-act="price-del" data-id="${h.id}">x</button></div>`).join('')}</details>
    ${btns}</div>`;
}

VIEWS.listas = () => {
  const ls = live('Listas').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return `<div class="row between"><h1>Listas de Compras</h1><button class="primary" data-act="list-new">+ Nueva</button></div>` +
    (ls.length ? ls.map(l => {
      const items = live('ListaItems').filter(i => i.listaId === l.id);
      const done = items.filter(i => i.comprado).length;
      return `<div class="card click" data-act="list-open" data-id="${l.id}"><h3>${esc(l.nombre)}</h3><div class="mut small">${items.length} productos · ${done} comprados</div></div>`;
    }).join('') : '<div class="empty">Crea una lista y agrégale productos. La app propone la mejor tienda de cada uno.</div>');
};

function listGroups(listId) {
  const groups = {};
  live('ListaItems').filter(i => i.listaId === listId).forEach(i => {
    if (!i.productoId) { // producto aparte, que no está en el módulo Productos
      (groups._otros = groups._otros || { tienda: null, otros: true, items: [] }).items.push({ i, prod: null, o: null });
      return;
    }
    const prod = rec('Productos', i.productoId);
    if (!prod || prod.eliminado) return;
    const offs = offersOf(i.productoId).filter(o => o.price && o.price.disponible);
    const o = offs.find(x => x.tienda && x.tienda.id === i.tiendaId) || offs[0];
    const key = o && o.tienda ? o.tienda.id : '_sin';
    (groups[key] = groups[key] || { tienda: o && o.tienda, items: [] }).items.push({ i, prod, o });
  });
  return groups;
}
function listRow({ i, prod, o }) {
  const nombre = prod ? prod.nombre : i.nombre;
  const label = `<label class="inl" style="margin:0;flex:1"><input type="checkbox" data-act="item-toggle" data-id="${i.id}" ${i.comprado ? 'checked' : ''}> <span style="${i.comprado ? 'text-decoration:line-through;opacity:.6' : ''}">${esc(nombre)} × ${i.cantidad}</span></label>`;
  if (!prod) return `<div class="row between" style="padding:6px 0;border-bottom:1px solid var(--line)">${label}
    <button class="mini" data-act="item-edit" data-id="${i.id}">editar</button><button class="mini danger" data-act="item-del" data-id="${i.id}">x</button></div>`;
  return `<div class="row between" style="padding:6px 0;border-bottom:1px solid var(--line)">${label}
    <span class="small">${o ? money(o.price.precioContado * i.cantidad) : '-'}</span>
    ${o ? '' : `<button class="mini" data-act="offer-new" data-id="${prod.id}">+ precio</button>`}
    <button class="mini" data-act="item-store" data-id="${i.id}">tienda</button><button class="mini danger" data-act="item-del" data-id="${i.id}">x</button></div>`;
}
VIEWS.lista = () => {
  const l = rec('Listas', S.param);
  if (!l || l.eliminado) return '<div class="empty">Lista no encontrada.</div>';
  const groups = Object.values(listGroups(l.id)).sort((a, b) => (a.otros ? 1 : 0) - (b.otros ? 1 : 0));
  let grand = 0, grandRetiro = 0, retiroOk = true;
  const html = groups.map(g => {
    if (g.otros) return `<div class="card"><div class="row between"><h3>Otros</h3><span class="mut small">fuera de Productos, sin precio</span></div>${g.items.map(listRow).join('')}</div>`;
    let sub = 0, otros = 0, allRet = true, env = null, umbral = null;
    g.items.forEach(({ i, o }) => {
      if (!o) return;
      sub += o.price.precioContado * i.cantidad; otros += (o.price.otrosCostos || 0) * i.cantidad;
      if (!o.price.retiroDisponible) allRet = false;
      if (env == null && o.price.envio != null) env = o.price.envio;
      if (umbral == null && o.price.envioGratisDesde) umbral = o.price.envioGratisDesde;
    });
    if (g.tienda) { if (env == null && g.tienda.envioPenalolen != null) env = g.tienda.envioPenalolen; if (umbral == null && g.tienda.envioGratisDesde) umbral = g.tienda.envioGratisDesde; }
    const free = umbral != null && sub >= umbral, envio = free ? 0 : (env || 0);
    const falta = umbral != null && !free ? umbral - sub : 0;
    grand += sub + otros + envio; grandRetiro += sub + otros; if (!allRet) retiroOk = false;
    return `<div class="card"><div class="row between"><h3>${esc(g.tienda ? g.tienda.nombre : 'Sin precio')}</h3><b>${money(sub + otros + envio)}</b></div>
      ${g.items.map(listRow).join('')}
      ${g.tienda ? `<div class="mut small" style="margin-top:6px">Envío: ${free ? 'gratis' : (env == null ? 'por cotizar' : money(env))}${allRet ? ' · retiro en tienda disponible (sin envío)' : ''}</div>` : ''}
      ${falta > 0 ? `<div class="warnbox">Te faltan ${money(falta)} para envío gratis en ${esc(g.tienda.nombre)}. ¿Agregar otro producto de esta tienda?</div>` : ''}</div>`;
  }).join('');
  return `<div class="row between">${backBtn('listas')}<button class="mini danger" data-act="list-del" data-id="${l.id}">Eliminar lista</button></div>
    <h1>${esc(l.nombre)}</h1>
    ${html || '<div class="empty">Lista vacía.</div>'}
    <div class="card"><div class="row between"><span>Total estimado (despacho)</span><span class="total">${money(grand)}</span></div>
    ${retiroOk && grandRetiro < grand ? `<div class="row between small mut"><span>Con retiro en tienda</span><span>${money(grandRetiro)}</span></div>` : ''}</div>
    <button class="primary" data-act="list-add" data-id="${l.id}">+ Agregar productos</button>`;
};

/* ----- Tareas: tareas rápidas y tareas planificadas ----- */
VIEWS.tareas = () => {
  const seg = `<div class="seg"><button data-act="ttab" data-id="rapida" class="${S.ttab === 'rapida' ? 'on' : ''}">Tareas rápidas</button><button data-act="ttab" data-id="plan" class="${S.ttab === 'plan' ? 'on' : ''}">Planificadas</button></div>`;
  return seg + (S.ttab === 'plan' ? viewPlan() : viewRapida());
};

function viewRapida() {
  const all = live('Rapidas');
  const tops = all.filter(r => !r.padreId);
  const pend = tops.filter(r => !r.hecho).sort((a, b) => (b.orden || 0) - (a.orden || 0));
  const done = tops.filter(r => r.hecho).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const subsOf = id => all.filter(r => r.padreId === id).sort((a, b) => (a.orden || 0) - (b.orden || 0));
  const line = (r, sub, prog) => `<div class="row between" style="${sub ? 'margin-left:30px;padding-top:6px' : ''}">
    <label class="inl" style="margin:0;flex:1"><input type="checkbox" data-act="rapida-toggle" data-id="${r.id}" ${r.hecho ? 'checked' : ''}> <span style="${r.hecho ? 'text-decoration:line-through;opacity:.6' : ''}">${esc(r.texto)}${prog ? ` <span class="mut small">(${prog})</span>` : ''}</span></label>
    ${sub ? '' : `<button class="mini" data-act="rsub-new" data-id="${r.id}">+ sub</button>`}
    <button class="mini" data-act="rapida-edit" data-id="${r.id}">editar</button><button class="mini danger" data-act="rapida-del" data-id="${r.id}">x</button></div>`;
  const item = r => {
    const subs = subsOf(r.id), nd = subs.filter(s => s.hecho).length;
    return `<div style="padding:8px 0;border-bottom:1px solid var(--line)">${line(r, false, subs.length ? nd + '/' + subs.length : '')}${subs.map(s => line(s, true, '')).join('')}</div>`;
  };
  return `<div class="row" style="margin:10px 0"><input id="rq" placeholder="Agregar algo rápido" autocomplete="off"><button class="primary" data-act="rapida-add">+</button></div>
    <div class="card" style="padding:4px 12px">${pend.length ? pend.map(item).join('') : '<div class="empty">Nada pendiente.</div>'}</div>
    ${done.length ? `<details id="rdone" ${S.rOpen ? 'open' : ''}><summary>Hechas (${done.length})</summary><div class="card" style="padding:4px 12px;margin-top:6px">${done.map(item).join('')}</div><button class="mini danger" data-act="rapida-clean">Limpiar hechas</button></details>` : ''}`;
}

function subRowT(s) {
  const hs = s.estado === 'hecha';
  return `<div class="row subrow"><label class="inl" style="margin:0;flex:1"><input type="checkbox" data-act="tarea-toggle" data-id="${s.id}" ${hs ? 'checked' : ''}> <span class="${hs ? 'subdone' : ''}">${esc(s.titulo)}</span></label>
    <button class="mini" data-act="tsub-edit" data-id="${s.id}">editar</button><button class="mini danger" data-act="tarea-del" data-id="${s.id}">x</button></div>`;
}
function tareaCard(t) {
  const est = tareaEstado(t), hecha = t.estado === 'hecha';
  const cat = tcatName(t.categoriaId) || 'Sin categoría';
  const pr = PRIO_ORD[t.prioridad] != null ? t.prioridad : 'media';
  let fechaTxt = t.fechaLimite ? fechaCorta(t.fechaLimite) : 'Sin fecha';
  if (!hecha && est === 'atrasada') fechaTxt += ` (hace ${daysBetween(t.fechaLimite, today())} d)`;
  if (!hecha && est === 'hoy') fechaTxt += ' (hoy)';
  const fechaCls = hecha ? '' : (est === 'atrasada' ? 'bad' : (est === 'hoy' ? 'warn' : ''));
  const subs = subsOfT(t.id), nd = subs.filter(s => s.estado === 'hecha').length;
  return `<div class="card tarea ${hecha ? 'done' : ''}">
    <div class="row" style="align-items:flex-start"><input type="checkbox" data-act="tarea-toggle" data-id="${t.id}" ${hecha ? 'checked' : ''} aria-label="Hecha">
      <div style="flex:1">
        <div class="tdesc">${esc(t.titulo)}</div>
        ${t.notas ? `<div class="mut small">${esc(t.notas)}</div>` : ''}
        <div class="tmeta">
          <button class="tcat" data-act="tarea-cat" data-id="${t.id}">${esc(cat)}</button>
          <button class="prio-${pr}" data-act="tarea-prio" data-id="${t.id}">${PRIO_LABEL[pr]}</button>
          <button class="tdate ${fechaCls}" data-act="tarea-fecha" data-id="${t.id}">${esc(fechaTxt)}</button>
          ${subs.length ? `<span class="mut small">${nd}/${subs.length} subtareas</span>` : ''}
        </div>
        ${subs.length ? `<div class="subs">${subs.map(subRowT).join('')}</div>` : ''}
        ${hecha && t.fechaHecha ? `<div class="mut small" style="margin-top:4px">Hecha el ${esc(fechaCorta(t.fechaHecha))}</div>` : ''}
      </div></div>
    <div class="row end" style="margin-top:6px"><button class="mini" data-act="tsub-new" data-id="${t.id}">+ Subtarea</button><button class="mini" data-act="tarea-edit" data-id="${t.id}">Editar</button><button class="mini danger" data-act="tarea-del" data-id="${t.id}">x</button></div></div>`;
}

function viewPlan() {
  const filt = t => (!S.tcat || (S.tcat === '_none' ? !t.categoriaId : t.categoriaId === S.tcat)) && (!S.tprio || t.prioridad === S.tprio);
  const all = live('Tareas').filter(t => !t.padreId).filter(filt);
  const pend = all.filter(t => t.estado !== 'hecha').sort(cmpTarea);
  const done = all.filter(t => t.estado === 'hecha').sort((a, b) => (b.fechaHecha || '').localeCompare(a.fechaHecha || '')).slice(0, 50);
  const secs = [['atrasada', 'Atrasadas'], ['hoy', 'Hoy'], ['proxima', 'Próximas'], ['sinfecha', 'Sin fecha']];
  const catOpts = [['', 'Todas las categorías'], ...tcats().map(c => [c.id, c.nombre]), ['_none', 'Sin categoría']];
  const prioOpts = [['', 'Todas las prioridades'], ...PRIORIDADES];
  const n = (S.tcat ? 1 : 0) + (S.tprio ? 1 : 0);
  const body = secs.map(([k, label]) => {
    const items = pend.filter(t => tareaEstado(t) === k);
    return items.length ? `<h2>${label} (${items.length})</h2>${items.map(tareaCard).join('')}` : '';
  }).join('');
  const panel = S.tFiltro
    ? `<div class="card" style="margin-top:10px"><div class="grid2">
        <select id="tfcat">${catOpts.map(o => opt(o, S.tcat)).join('')}</select>
        <select id="tfprio">${prioOpts.map(o => opt(o, S.tprio)).join('')}</select></div>
        ${n ? '<div class="row end" style="margin-top:8px"><button class="mini" data-act="t-limpiar">Limpiar filtros</button></div>' : ''}</div>`
    : '';
  const activo = (!S.tFiltro && n)
    ? `<div class="mut small" style="margin-top:6px">Filtrando${S.tcat ? ': ' + esc(S.tcat === '_none' ? 'Sin categoría' : tcatName(S.tcat)) : ''}${S.tprio ? (S.tcat ? ' · ' : ': ') + 'prioridad ' + esc(S.tprio) : ''}</div>`
    : '';
  return `<div class="row between"><div class="row"><button class="mini" data-act="t-filtro">Filtros${n ? ' (' + n + ')' : ''}</button><button class="mini" data-act="nav" data-id="tcategorias">Categorías</button></div><button class="primary" data-act="tarea-new">+ Tarea</button></div>
    ${panel}${activo}
    ${body || '<div class="empty">Sin tareas pendientes. Toca "+ Tarea" para agregar una.</div>'}
    ${done.length ? `<details id="tdone" ${S.tOpen ? 'open' : ''}><summary>Hechas (${done.length})</summary>${done.map(tareaCard).join('')}</details>` : ''}`;
}

VIEWS.tcategorias = () => `<div class="row between">${backBtn('tareas')}<button class="primary" data-act="tcat-new">+ Categoría</button></div><h1>Categorías de tareas</h1>` +
  (tcats().map(c => `<div class="card"><div class="row between"><h3>${esc(c.nombre)}</h3><div class="row"><button class="mini" data-act="tcat-up" data-id="${c.id}">↑</button><button class="mini" data-act="tcat-edit" data-id="${c.id}">Editar</button><button class="mini danger" data-act="tcat-del" data-id="${c.id}">x</button></div></div>
    <div class="mut small">${live('Tareas').filter(t => t.categoriaId === c.id && t.estado !== 'hecha').length} pendientes</div></div>`).join('')
    || '<div class="empty">Sin categorías. Toca "+ Categoría" para crear la primera.</div>');

VIEWS.alertas = () => {
  const al = computeAlerts();
  return `<h1>Alertas</h1>` + (al.length ? al.map(a => {
    const [lbl, cls] = ALERT_LABEL[a.tipo];
    const btns = a.tareaId
      ? `<button class="mini" data-act="tarea-open">Ver tareas</button>`
      : `<button class="mini" data-act="prod-open" data-id="${a.prodId}">Ver producto</button><button class="mini" data-act="alert-dismiss" data-id="${esc(a.key)}" data-tipo="${a.tipo}" data-prod="${a.prodId}">Descartar ${cfg('diasSilencio')} días</button>`;
    return `<div class="card">${pill(lbl, cls)}<div>${esc(a.texto)}</div><div class="row" style="margin-top:8px">${btns}</div></div>`;
  }).join('') : '<div class="empty">Sin alertas. Se generan solas según tus precios, objetivos, frecuencias de recompra y fechas de tareas.</div>') +
    `<div class="mut small">Por ahora las alertas viven solo aquí. Más adelante pueden llegar por correo.</div>`;
};

VIEWS.mas = () => `<h1>Más</h1><div class="card menu" style="padding:0">
  <button class="item" data-act="nav" data-id="categorias">Categorías <span>›</span></button>
  <button class="item" data-act="nav" data-id="tiendas">Tiendas <span>›</span></button>
  <button class="item" data-act="nav" data-id="config">Configuración y sincronización <span>›</span></button></div>
  <div class="mut small">Para instalarla en el iPhone: abre la página en Safari, toca Compartir y luego "Agregar a pantalla de inicio".</div>`;

VIEWS.categorias = () => `<div class="row between">${backBtn('mas')}<button class="primary" data-act="cat-new">+ Categoría</button></div><h1>Categorías</h1><div class="tree">` +
  topCats().map(t => `<div class="card"><div class="row between"><h3>${esc(t.nombre)} ${t.archivada ? pill('archivada') : ''}</h3><div class="row"><button class="mini" data-act="cat-new" data-id="${t.id}">+ Sub</button><button class="mini" data-act="cat-edit" data-id="${t.id}">Editar</button><button class="mini" data-act="cat-arch" data-id="${t.id}">${t.archivada ? 'Restaurar' : 'Archivar'}</button><button class="mini danger" data-act="cat-del" data-id="${t.id}">x</button></div></div>
    ${kidsOf(t.id).map(k => `<div class="row between sub" style="padding:6px 0;border-top:1px solid var(--line)"><div>${esc(k.nombre)} ${k.archivada ? pill('archivada') : ''}<div class="mut small">${esc(k.tipoCompra)} · ${k.compararPor === 'unitario' ? 'precio unitario' : 'total con envío'}</div></div><div class="row"><button class="mini" data-act="cat-edit" data-id="${k.id}">Editar</button><button class="mini" data-act="cat-arch" data-id="${k.id}">${k.archivada ? 'Restaurar' : 'Archivar'}</button><button class="mini danger" data-act="cat-del" data-id="${k.id}">x</button></div></div>`).join('')}</div>`).join('') + '</div>';

function storeCard(t, subs) {
  return `<div class="card"><div class="row between"><h3>${esc(t.nombre)}</h3><div class="row"><button class="mini" data-act="store-edit" data-id="${t.id}">Editar</button><button class="mini danger" data-act="store-del" data-id="${t.id}">x</button></div></div>
    <div class="mut small">${esc((TIPOS_TIENDA.find(x => x[0] === t.tipo) || [])[1] || '')} · envío ${t.envioPenalolen == null ? 'por cotizar' : money(t.envioPenalolen)}${t.envioGratisDesde ? ' · gratis desde ' + money(t.envioGratisDesde) : ''}${t.retiroDisponible ? ' · retiro disponible' : ''}</div>
    ${subs.length ? `<div>${subs.map(id => pill(rec('Categorias', id).nombre)).join('')}</div>` : ''}</div>`;
}
VIEWS.tiendas = () => {
  const ts = live('Tiendas').sort((a, b) => a.nombre.localeCompare(b.nombre));
  const groups = [];
  topCats().forEach(top => {
    const items = [];
    ts.forEach(t => {
      const ids = storeCatIds(t).filter(id => { const x = topOf(id); return x && x.id === top.id; });
      if (ids.length) items.push({ t, subs: ids.filter(id => id !== top.id) });
    });
    if (items.length) groups.push({ titulo: top.nombre, items });
  });
  const sin = ts.filter(t => !storeCatIds(t).length);
  if (sin.length) groups.push({ titulo: 'Sin categoría', items: sin.map(t => ({ t, subs: [] })) });
  return `<div class="row between">${backBtn('mas')}<button class="primary" data-act="store-new">+ Tienda</button></div><h1>Tiendas</h1>` +
    (groups.length ? groups.map(g => `<h2>${esc(g.titulo)}</h2>${g.items.map(x => storeCard(x.t, x.subs)).join('')}`).join('')
      : '<div class="empty">Las tiendas se crean solas al agregar un precio, o puedes crearlas aquí.</div>');
};

VIEWS.config = () => `<div>${backBtn('mas')}</div><h1>Configuración</h1>
  <div class="card"><h3>Reglas de precios y alertas</h3>
  <div class="mut small">Comuna: ${esc(cfg('comuna'))} · aviso sin precio: ${cfg('diasSinActualizar')} días · margen sobre mínimo: ${cfg('margenMinimo')}% · bajo promedio: ${cfg('bajoPromedio')}% · mín. observaciones: ${cfg('minObservaciones')} · silenciar alertas: ${cfg('diasSilencio')} días</div>
  <button class="ghost" style="margin-top:8px" data-act="cfg-edit">Editar reglas</button></div>
  <div class="card"><h3>Sincronización con Google Sheets</h3>
  <div class="mut small">${META.url ? 'Configurada. ' + (META.lastSync ? 'Última: ' + new Date(META.lastSync).toLocaleString('es-CL') : 'Aún sin sincronizar.') : 'No configurada. Toca "Configurar" para pegar la dirección del script de Google y la clave.'}</div>
  ${META.url && META.status === 'err' && META.lastError ? `<div class="warnbox"><b>Último error:</b> ${esc(META.lastError)}</div>` : ''}
  <div class="row wrap" style="margin-top:8px"><button class="ghost" data-act="sync-cfg">Configurar</button><button class="primary" data-act="sync-now">Sincronizar ahora</button></div></div>
  <div class="card"><h3>Actualización de la app</h3>
  <div class="mut small" id="ver">Versión de la app: ...</div>
  <div class="mut small">La app busca sola la versión nueva cada vez que la abres. Si algo se ve desactualizado, usa el botón.</div>
  <button class="ghost" style="margin-top:8px" data-act="app-update">Forzar actualización</button></div>
  <div class="card"><h3>Importar datos de Claude</h3>
  <div class="mut small">Pega el bloque JSON que Claude te entrega en el chat con tiendas, links y precios leídos. Se revisa antes de guardar y viaja al Sheet con la sincronización normal.</div>
  <button class="ghost" style="margin-top:8px" data-act="import-claude">Pegar datos</button></div>
  <div class="card"><h3>Respaldo</h3><div class="row wrap" style="margin-top:8px"><button class="ghost" data-act="export">Exportar JSON</button><button class="ghost" data-act="import">Importar JSON</button></div>
  <input type="file" id="impfile" accept="application/json" hidden></div>`;

/* ---------- Render ---------- */
function render() {
  const main = $('#main');
  main.innerHTML = (VIEWS[S.view] || VIEWS.inicio)();
  $('#title').textContent = TITLES[S.view] || '';
  const nav = NAVMAP[S.view] || S.view;
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.id === nav));
  const n = computeAlerts().length, badge = $('#badge');
  badge.hidden = !n; badge.textContent = n;
  const dot = $('#syncdot'); dot.className = META.status || '';
  if (S.view === 'config') mostrarVersion();
}
function go(view, param) { S.view = view; S.param = param ?? null; render(); window.scrollTo(0, 0); }

// Muestra la versión instalada (el número VERSION del archivo sw.js).
function mostrarVersion() {
  const el = $('#ver');
  if (!el) return;
  if (!window.caches) { el.textContent = 'Versión de la app: no disponible en este navegador'; return; }
  caches.keys().then(ks => {
    const nums = ks.filter(k => k.startsWith('compras-v')).map(k => Number(k.slice(9))).filter(n => !isNaN(n));
    el.textContent = nums.length ? `Versión de la app: ${Math.max(...nums)}` : 'Versión de la app: aún sin instalar (ábrela con internet)';
  });
}

/* ---------- Acciones ---------- */
const ACT = {};
ACT.nav = id => go(id);
ACT['prod-open'] = id => go('producto', id);
ACT['list-open'] = id => go('lista', id);

function productFields() {
  return nonneg([
    { k: 'nombre', label: 'Nombre', req: 1 },
    { k: 'categoriaId', label: 'Categoría', type: 'select', req: 1, opts: [['', 'Elegir...'], ...leafOptions()] },
    { k: 'especificacion', label: 'Especificación (marca, modelo, talla, volumen)' },
    { k: 'cantidad', label: 'Cantidad que necesitas', type: 'num' },
    { k: 'unidad', label: 'Unidad', type: 'select', opts: UNIDADES_PROD, keep: 1 },
    { k: 'precioObjetivo', label: 'Precio objetivo (total en CLP)', type: 'num', hint: 'Opcional: lo que te gustaría pagar. Los precios reales se agregan con la tienda.' },
    { k: 'estado', label: 'Estado', type: 'select', opts: [['vigilando', 'Vigilando'], ['comprado', 'Comprado'], ['pausado', 'Pausado']] },
    { k: 'notas', label: 'Notas', type: 'area' }
  ]);
}
ACT['prod-new'] = () => {
  if (!leafOptions().length) return alert('Primero crea una categoría.');
  formModal('Nuevo producto', productFields(), { estado: 'vigilando', unidad: '', categoriaId: S.fcat && !rec('Categorias', S.fcat).padreId ? '' : S.fcat },
    v => {
      const p = { id: uid(), ultimaCompra: '', eliminado: 0, ...v };
      save('Productos', p); S.view = 'producto'; S.param = p.id;
      setTimeout(() => ACT['offer-new'](p.id), 80); // pide enseguida la tienda y el precio
    }, 'Guardar y agregar precio');
};
ACT['prod-edit'] = id => {
  const p = rec('Productos', id);
  formModal('Editar producto', productFields(), p, v => { save('Productos', { ...p, ...v }); });
};
ACT['prod-del'] = id => {
  const p = rec('Productos', id);
  if (!confirm(`¿Eliminar "${p.nombre}" con sus links y precios?`)) return;
  live('Links').filter(l => l.productoId === id).forEach(l => remove('Links', l.id));
  live('Precios').filter(x => x.productoId === id).forEach(x => remove('Precios', x.id));
  live('ListaItems').filter(x => x.productoId === id).forEach(x => remove('ListaItems', x.id));
  remove('Productos', id); go('productos');
};
ACT['prod-bought'] = id => {
  const p = rec('Productos', id), cat = rec('Categorias', p.categoriaId);
  const rep = cat && cat.tipoCompra === 'recurrente';
  if (!confirm(rep ? `Registrar compra de "${p.nombre}". Seguirá vigilado para la próxima reposición.` : `Marcar "${p.nombre}" como comprado. Dejará de vigilarse.`)) return;
  p.ultimaCompra = today(); if (!rep) p.estado = 'comprado';
  save('Productos', p); render();
};

/* Tiendas y precios */
function storeOptions() { return [['', 'Elegir tienda...'], ...live('Tiendas').sort((a, b) => a.nombre.localeCompare(b.nombre)).map(t => [t.id, t.nombre])]; }
function priceFields(withLink) {
  const f = [];
  if (withLink) f.push(
    { k: 'tiendaId', label: 'Tienda', type: 'select', opts: storeOptions(), onchange: form => {
      const t = rec('Tiendas', form.elements.tiendaId.value); if (!t) return;
      form.elements.envio.value = t.envioPenalolen ?? ''; form.elements.envioGratisDesde.value = t.envioGratisDesde ?? '';
      form.elements.retiroDisponible.checked = !!t.retiroDisponible;
    } },
    { k: 'tiendaNueva', label: 'o escribe una tienda nueva', hint: 'Se guardará con sus costos de envío para la próxima vez.' },
    { k: 'url', label: 'Link del producto', type: 'url', ph: 'https://' },
    { k: 'variante', label: 'Variante exacta (talla, color, volumen)' },
    { k: 'contenidoPack', label: 'Contenido del pack (para precio unitario)', type: 'num' },
    { k: 'unidadPack', label: 'Unidad del pack', type: 'select', opts: UNIDADES });
  f.push(
    { k: 'fecha', label: 'Fecha del precio', type: 'date', req: 1 },
    { k: 'precioContado', label: 'Precio contado', type: 'num', req: 1 },
    { k: 'precioNormal', label: 'Precio normal (si hay oferta)', type: 'num' },
    { k: 'cuotasN', label: 'Cuotas: número', type: 'num' },
    { k: 'cuotaValor', label: 'Cuotas: valor de cada una', type: 'num' },
    { k: 'sinInteres', label: 'Cuotas sin interés', type: 'check' },
    { k: 'envio', label: `Envío a ${cfg('comuna')}`, type: 'num', hint: 'Déjalo vacío si está por cotizar. 0 si es gratis.' },
    { k: 'envioGratisDesde', label: 'Envío gratis desde (compra mínima)', type: 'num' },
    { k: 'retiroDisponible', label: 'Retiro en tienda disponible (sin costo de despacho)', type: 'check' },
    { k: 'otrosCostos', label: 'Otros costos (embalaje, instalación, recargo)', type: 'num' },
    { k: 'otrosDetalle', label: 'Detalle de otros costos' },
    { k: 'plazoEntrega', label: 'Plazo de entrega' },
    { k: 'disponible', label: 'Hay stock', type: 'check' });
  if (withLink) f.push({ k: 'otra', label: 'Después de guardar, agregar otra tienda para este producto', type: 'check' });
  return nonneg(f);
}
function makePrice(link, v) {
  const p = { id: uid(), linkId: link.id, productoId: link.productoId, tiendaId: link.tiendaId, fecha: v.fecha || today(),
    precioContado: v.precioContado, precioNormal: v.precioNormal, cuotasN: v.cuotasN, cuotaValor: v.cuotaValor, sinInteres: v.sinInteres,
    envio: v.envio, envioGratisDesde: v.envioGratisDesde, retiroDisponible: v.retiroDisponible, otrosCostos: v.otrosCostos,
    otrosDetalle: v.otrosDetalle, plazoEntrega: v.plazoEntrega, disponible: v.disponible, metodo: 'manual', evidencia: '', estadoRevision: 'ok', eliminado: 0 };
  const c = costs(p); p.costoTotal = Math.round(c.best); p.modoCosto = c.modo;
  return p;
}
ACT['offer-new'] = prodId => {
  const prod = rec('Productos', prodId);
  formModal(`Tienda y precio${prod ? ': ' + prod.nombre : ''}`, priceFields(true), { fecha: today(), disponible: 1, unidadPack: '' }, v => {
    let tiendaId = v.tiendaId;
    if (v.tiendaNueva) {
      const t = { id: uid(), nombre: v.tiendaNueva, tipo: 'web', sitioWeb: '', envioPenalolen: v.envio, envioGratisDesde: v.envioGratisDesde,
        retiroDisponible: v.retiroDisponible, plazoEntrega: '', notas: '', categorias: prod ? prod.categoriaId : '', eliminado: 0 };
      try { t.sitioWeb = new URL(v.url).origin; } catch { }
      save('Tiendas', t); tiendaId = t.id;
    }
    if (!tiendaId) { alert('Elige una tienda o escribe una nueva.'); return false; }
    const link = { id: uid(), productoId: prodId, tiendaId, url: v.url, variante: v.variante, contenidoPack: v.contenidoPack, unidadPack: v.unidadPack, estadoLink: 'ok', eliminado: 0 };
    save('Links', link); save('Precios', makePrice(link, v));
    if (v.otra) setTimeout(() => ACT['offer-new'](prodId), 80); // productos con varias tiendas (por ejemplo, ropa)
  });
};
ACT['price-new'] = linkId => {
  const l = rec('Links', linkId), last = lastPrice(linkId), t = rec('Tiendas', l.tiendaId) || {};
  const base = last ? { ...last } : { envio: t.envioPenalolen, envioGratisDesde: t.envioGratisDesde, retiroDisponible: t.retiroDisponible, disponible: 1 };
  base.fecha = today();
  formModal('Nuevo precio', priceFields(false), base, v => { save('Precios', makePrice(l, v)); }, 'Guardar precio');
};
ACT['price-del'] = id => { if (confirm('¿Borrar esta observación de precio?')) { remove('Precios', id); render(); } };
ACT['link-edit'] = id => {
  const l = rec('Links', id);
  formModal('Editar link', nonneg([
    { k: 'url', label: 'Link', type: 'url' }, { k: 'variante', label: 'Variante' },
    { k: 'contenidoPack', label: 'Contenido del pack', type: 'num' }, { k: 'unidadPack', label: 'Unidad del pack', type: 'select', opts: UNIDADES },
    { k: 'estadoLink', label: 'Estado del link', type: 'select', opts: ESTADOS_LINK }
  ]), l, v => { save('Links', { ...l, ...v }); });
};
ACT['link-del'] = id => {
  if (!confirm('¿Quitar esta tienda del producto, con su historial de precios?')) return;
  live('Precios').filter(p => p.linkId === id).forEach(p => remove('Precios', p.id)); remove('Links', id); render();
};

/* Tiendas */
function storeFields() {
  return nonneg([
    { k: 'nombre', label: 'Nombre', req: 1 },
    { k: 'tipo', label: 'Tipo', type: 'select', opts: TIPOS_TIENDA },
    { k: 'sitioWeb', label: 'Sitio web', type: 'url', ph: 'https://' },
    { k: 'categorias', label: 'Categorías que vende', type: 'multi', opts: leafOptions() },
    { k: 'envioPenalolen', label: `Envío a ${cfg('comuna')}`, type: 'num', hint: 'Vacío = por cotizar. 0 = gratis.' },
    { k: 'envioGratisDesde', label: 'Envío gratis desde', type: 'num' },
    { k: 'retiroDisponible', label: 'Ofrece retiro en tienda', type: 'check' },
    { k: 'notas', label: 'Notas', type: 'area' }
  ]);
}
ACT['store-new'] = () => formModal('Nueva tienda', storeFields(), { tipo: 'web', categorias: '' },
  v => { save('Tiendas', { id: uid(), eliminado: 0, ...v, categorias: v.categorias.join(',') }); });
ACT['store-edit'] = id => {
  const t = rec('Tiendas', id);
  formModal('Editar tienda', storeFields(), t, v => { save('Tiendas', { ...t, ...v, categorias: v.categorias.join(',') }); });
};
ACT['store-del'] = id => {
  const n = live('Links').filter(l => l.tiendaId === id).length;
  if (n) return alert(`Esta tienda está en ${n} link(s). Quita esos links primero.`);
  if (confirm('¿Eliminar la tienda?')) { remove('Tiendas', id); render(); }
};

/* Categorías */
function catFields() {
  return [
    { k: 'nombre', label: 'Nombre', req: 1 },
    { k: 'padreId', label: 'Dentro de', type: 'select', opts: [['', '(Categoría principal)'], ...topCats().map(t => [t.id, t.nombre])] },
    { k: 'tipoCompra', label: 'Tipo de compra', type: 'select', opts: TIPOS_COMPRA, hint: 'Única: al comprarlo deja de vigilarse. Recurrente: se sigue vigilando después de comprarlo.' },
    { k: 'compararPor', label: 'Comparar por', type: 'select', opts: COMPARAR }
  ];
}
ACT['cat-new'] = padre => formModal('Nueva categoría', catFields(), { padreId: padre || '', tipoCompra: 'unica', compararPor: 'total' },
  v => { const sibs = live('Categorias').filter(c => c.padreId === v.padreId); save('Categorias', { id: uid(), orden: sibs.length + 1, archivada: 0, eliminado: 0, ...v }); });
ACT['cat-edit'] = id => { const c = rec('Categorias', id); formModal('Editar categoría', catFields(), c, v => { if (v.padreId === id) return false; save('Categorias', { ...c, ...v }); }); };
ACT['cat-arch'] = id => { const c = rec('Categorias', id); c.archivada = c.archivada ? 0 : 1; save('Categorias', c); render(); };
ACT['cat-del'] = id => {
  const c = rec('Categorias', id);
  if (kidsOf(id).length) return alert('Tiene subcategorías. Muévelas o elimínalas primero.');
  const prods = live('Productos').filter(p => p.categoriaId === id);
  if (!prods.length) { if (confirm(`¿Eliminar "${c.nombre}"?`)) { remove('Categorias', id); render(); } return; }
  const dest = leafOptions(true).map(o => o.g ? { g: o.g, items: o.items.filter(i => i[0] !== id) } : o).filter(o => o.g ? o.items.length : o[0] !== id);
  if (!dest.length) return alert('No hay otra categoría a la que mover los productos.');
  formModal(`Mover ${prods.length} producto(s)`, [{ k: 'dest', label: 'Mover a', type: 'select', req: 1, opts: [['', 'Elegir...'], ...dest] }], {},
    v => { prods.forEach(p => save('Productos', { ...p, categoriaId: v.dest })); remove('Categorias', id); }, 'Mover y eliminar');
};

/* Listas de compras */
ACT['list-new'] = () => formModal('Nueva lista', [{ k: 'nombre', label: 'Nombre', req: 1, ph: 'Ej: Aseo de noviembre' }], {},
  v => { const l = { id: uid(), categoriaId: '', estado: 'activa', eliminado: 0, ...v }; save('Listas', l); S.view = 'lista'; S.param = l.id; });
ACT['list-del'] = id => {
  if (!confirm('¿Eliminar la lista?')) return;
  live('ListaItems').filter(i => i.listaId === id).forEach(i => remove('ListaItems', i.id)); remove('Listas', id); go('listas');
};
ACT['list-add'] = id => {
  const ya = new Set(live('ListaItems').filter(i => i.listaId === id).map(i => i.productoId));
  const prods = live('Productos').filter(p => p.estado === 'vigilando' && !ya.has(p.id)).sort((a, b) => a.nombre.localeCompare(b.nombre));
  const extra = [];
  const catOpts = [['', 'Todas las categorías']];
  topCats().forEach(t => { catOpts.push([t.id, t.nombre]); kidsOf(t.id).forEach(k => catOpts.push([k.id, '   ' + k.nombre])); });
  const prodRows = prods.map(p => {
    const b = bestOffer(p.id), par = (rec('Categorias', p.categoriaId) || {}).padreId || '';
    return `<label class="inl" data-p data-n="${esc((p.nombre + ' ' + (p.especificacion || '')).toLowerCase())}" data-c="${esc(p.categoriaId)}" data-par="${esc(par)}"><input type="checkbox" value="${esc(p.id)}"> <span>${esc(p.nombre)}${b ? ` <span class="mut small">${money(b.c.best)}</span>` : ''}</span></label>`;
  }).join('');
  const d = document.createElement('dialog');
  d.innerHTML = `<form method="dialog" novalidate><h2>Agregar a la lista</h2>
    <input id="lq" type="search" placeholder="Buscar producto" autocomplete="off">
    <select id="lcat" style="margin-top:8px">${catOpts.map(o => opt(o, '')).join('')}</select>
    <div id="lprods" style="margin-top:8px;max-height:34vh;overflow:auto">${prodRows || '<div class="mut small" style="padding:8px 0">No hay productos en búsqueda para agregar.</div>'}</div>
    <div id="lnone" class="mut small" style="display:none;padding:8px 0">Ningún producto coincide con el filtro.</div>
    <label>Producto aparte (no está en Productos)</label>
    <div class="row"><input id="lx" placeholder="Ej: pan, bolsas de basura" autocomplete="off"><button type="button" class="ghost" id="lxadd">Añadir</button></div>
    <div id="lextra"></div>
    <div class="row end"><button type="button" class="ghost" data-x>Cancelar</button><button class="primary" id="lok">Agregar</button></div></form>`;
  document.body.append(d); d.showModal();
  const q = s => $(s, d);
  const refresh = () => {
    const n = d.querySelectorAll('#lprods input:checked').length + extra.length;
    q('#lok').textContent = n ? `Agregar (${n})` : 'Agregar';
  };
  const apply = () => {
    const t = q('#lq').value.trim().toLowerCase(), c = q('#lcat').value;
    let vis = 0;
    d.querySelectorAll('[data-p]').forEach(el => {
      const ok = (!t || el.dataset.n.includes(t)) && (!c || el.dataset.c === c || el.dataset.par === c);
      el.style.display = ok ? '' : 'none';
      if (ok) vis++;
    });
    q('#lnone').style.display = (prods.length && !vis) ? '' : 'none';
  };
  const drawExtra = () => {
    q('#lextra').innerHTML = extra.map((x, k) => `<span class="pill">${esc(x)} <a data-rm="${k}" style="cursor:pointer">✕</a></span>`).join('');
    refresh();
  };
  const addExtra = () => {
    const el = q('#lx'), t = el.value.trim();
    if (!t) return;
    extra.push(t); el.value = ''; drawExtra(); el.focus();
  };
  q('#lq').addEventListener('input', apply);
  q('#lq').addEventListener('keydown', e => { if (e.key === 'Enter') e.preventDefault(); });
  q('#lcat').addEventListener('change', apply);
  q('#lprods').addEventListener('change', refresh);
  q('#lextra').addEventListener('click', e => { const k = e.target.dataset.rm; if (k != null) { extra.splice(+k, 1); drawExtra(); } });
  q('#lxadd').onclick = addExtra;
  q('#lx').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addExtra(); } });
  q('[data-x]').onclick = () => d.close();
  d.addEventListener('close', () => d.remove());
  $('form', d).onsubmit = ev => {
    ev.preventDefault();
    const pending = q('#lx').value.trim();
    if (pending) extra.push(pending); // si quedó algo escrito sin tocar "Añadir", se incluye
    const ids = [...d.querySelectorAll('#lprods input:checked')].map(x => x.value);
    if (!ids.length && !extra.length) { alert('Elige al menos un producto o escribe uno aparte.'); return; }
    ids.forEach(pid => save('ListaItems', { id: uid(), listaId: id, productoId: pid, nombre: '', cantidad: (rec('Productos', pid).cantidad || 1), comprado: 0, tiendaId: '', eliminado: 0 }));
    extra.forEach(txt => save('ListaItems', { id: uid(), listaId: id, productoId: '', nombre: txt, cantidad: 1, comprado: 0, tiendaId: '', eliminado: 0 }));
    d.close(); render();
  };
};
ACT['item-toggle'] = (id, el) => { const i = rec('ListaItems', id); i.comprado = el.checked ? 1 : 0; save('ListaItems', i); render(); };
ACT['item-del'] = id => { remove('ListaItems', id); render(); };
ACT['item-edit'] = id => {
  const i = rec('ListaItems', id);
  formModal('Editar producto aparte', nonneg([{ k: 'nombre', label: 'Nombre', req: 1 }, { k: 'cantidad', label: 'Cantidad', type: 'num', req: 1 }]), i, v => { save('ListaItems', { ...i, ...v }); });
};
ACT['item-store'] = id => {
  const i = rec('ListaItems', id);
  const offs = offersOf(i.productoId).filter(o => o.price && o.price.disponible && o.tienda);
  if (!offs.length) return alert('Este producto no tiene tiendas con precio. Usa el botón "+ precio".');
  formModal('Elegir tienda', nonneg([
    { k: 'tiendaId', label: 'Tienda', type: 'select', opts: [['', 'La más barata'], ...offs.map(o => [o.tienda.id, `${o.tienda.nombre} (${money(o.c.best)})`])] },
    { k: 'cantidad', label: 'Cantidad', type: 'num', req: 1 }
  ]), i, v => { save('ListaItems', { ...i, ...v }); });
};

/* Tareas: pestañas y tareas rápidas */
ACT.ttab = id => { S.ttab = id; render(); };
ACT['t-filtro'] = () => { S.tFiltro = !S.tFiltro; render(); };
ACT['t-limpiar'] = () => { S.tcat = ''; S.tprio = ''; render(); };
ACT['tarea-open'] = () => { S.ttab = 'plan'; go('tareas'); };
ACT['rapida-add'] = () => {
  const el = $('#rq'), texto = el ? el.value.trim() : '';
  if (!texto) return;
  save('Rapidas', { id: uid(), texto, hecho: 0, orden: Date.now(), padreId: '', eliminado: 0 });
  render();
  const n = $('#rq'); if (n) n.focus();
};
ACT['rapida-toggle'] = (id, el) => {
  const r = rec('Rapidas', id);
  r.hecho = el.checked ? 1 : 0; save('Rapidas', r);
  // al marcar una tarea principal, sus subtareas pendientes también quedan hechas
  if (el.checked && !r.padreId) live('Rapidas').filter(x => x.padreId === id && !x.hecho).forEach(x => { x.hecho = 1; save('Rapidas', x); });
  render();
};
ACT['rapida-edit'] = id => {
  const r = rec('Rapidas', id);
  formModal('Editar', [{ k: 'texto', label: 'Texto', req: 1 }], r, v => { save('Rapidas', { ...r, ...v }); });
};
ACT['rsub-new'] = pid => formModal('Agregar subtareas', [{ k: 'lineas', label: 'Subtareas (una por línea)', type: 'area', req: 1, hint: 'Puedes escribir varias, una en cada línea.' }], {}, v => {
  const base = Date.now();
  v.lineas.split(/\r?\n/).map(x => x.trim()).filter(Boolean).forEach((txt, i) =>
    save('Rapidas', { id: uid(), texto: txt, hecho: 0, orden: base + i, padreId: pid, eliminado: 0 }));
}, 'Agregar');
ACT['rapida-del'] = id => {
  const subs = live('Rapidas').filter(x => x.padreId === id);
  if (subs.length && !confirm(`Se borrarán también sus ${subs.length} subtarea(s). ¿Continuar?`)) return;
  subs.forEach(s => remove('Rapidas', s.id)); remove('Rapidas', id); render();
};
ACT['rapida-clean'] = () => {
  const all = live('Rapidas');
  const topDone = new Set(all.filter(r => !r.padreId && r.hecho).map(r => r.id));
  const borrar = all.filter(r => r.hecho || (r.padreId && topDone.has(r.padreId)));
  if (!borrar.length || !confirm(`¿Borrar ${borrar.length} elemento(s) hecho(s)?`)) return;
  borrar.forEach(r => remove('Rapidas', r.id)); render();
};

/* Tareas planificadas */
const tareaFields = () => [
  { k: 'titulo', label: 'Descripción de la tarea', req: 1 },
  { k: 'categoriaId', label: 'Categoría', type: 'select', opts: tcatOptions() },
  { k: 'prioridad', label: 'Prioridad', type: 'select', opts: PRIORIDADES },
  { k: 'fechaLimite', label: 'Fecha para cumplir', type: 'date', hint: 'Déjala vacía si no tiene fecha.' },
  { k: 'notas', label: 'Notas (opcional)', type: 'area' }
];
ACT['tarea-new'] = () => formModal('Nueva tarea', tareaFields(),
  { categoriaId: S.tcat && S.tcat !== '_none' ? S.tcat : '', prioridad: 'media', fechaLimite: '' },
  v => { save('Tareas', { id: uid(), estado: 'pendiente', fechaHecha: '', padreId: '', eliminado: 0, ...v }); });
ACT['tarea-edit'] = id => {
  const t = rec('Tareas', id);
  formModal('Editar tarea', tareaFields(), t, v => { save('Tareas', { ...t, ...v }); });
};
ACT['tsub-new'] = pid => formModal('Agregar subtareas', [{ k: 'lineas', label: 'Subtareas (una por línea)', type: 'area', req: 1, hint: 'Puedes escribir varias, una en cada línea.' }], {}, v => {
  const base = Date.now().toString(36);
  v.lineas.split(/\r?\n/).map(x => x.trim()).filter(Boolean).forEach((txt, i) =>
    save('Tareas', { id: base + String(i).padStart(2, '0') + Math.random().toString(36).slice(2, 4), titulo: txt, notas: '', categoriaId: '', prioridad: '', fechaLimite: '', estado: 'pendiente', fechaHecha: '', padreId: pid, eliminado: 0 }));
}, 'Agregar');
ACT['tsub-edit'] = id => {
  const s = rec('Tareas', id);
  formModal('Editar subtarea', [{ k: 'titulo', label: 'Subtarea', req: 1 }], s, v => { save('Tareas', { ...s, ...v }); });
};
ACT['tarea-cat'] = id => {
  const t = rec('Tareas', id);
  formModal('Cambiar categoría', [{ k: 'categoriaId', label: 'Categoría', type: 'select', opts: tcatOptions() }], t, v => { save('Tareas', { ...t, ...v }); });
};
ACT['tarea-prio'] = id => {
  const t = rec('Tareas', id);
  formModal('Cambiar prioridad', [{ k: 'prioridad', label: 'Prioridad', type: 'select', opts: PRIORIDADES }], t, v => { save('Tareas', { ...t, ...v }); });
};
ACT['tarea-fecha'] = id => {
  const t = rec('Tareas', id);
  formModal('Cambiar fecha', [{ k: 'fechaLimite', label: 'Fecha para cumplir', type: 'date', hint: 'Déjala vacía para quitar la fecha.' }], t, v => { save('Tareas', { ...t, ...v }); });
};
ACT['tarea-toggle'] = (id, el) => {
  const t = rec('Tareas', id);
  t.estado = el.checked ? 'hecha' : 'pendiente';
  t.fechaHecha = el.checked ? today() : '';
  save('Tareas', t);
  // al marcar una tarea principal, sus subtareas pendientes también quedan hechas
  if (el.checked && !t.padreId) live('Tareas').filter(x => x.padreId === id && x.estado !== 'hecha').forEach(x => { x.estado = 'hecha'; x.fechaHecha = today(); save('Tareas', x); });
  render();
};
ACT['tarea-del'] = id => {
  const t = rec('Tareas', id);
  const subs = live('Tareas').filter(x => x.padreId === id);
  const msg = subs.length ? `¿Eliminar "${t.titulo}" y sus ${subs.length} subtarea(s)?` : `¿Eliminar "${t.titulo}"?`;
  if (!confirm(msg)) return;
  subs.forEach(s => remove('Tareas', s.id)); remove('Tareas', id); render();
};

/* Categorías de tareas */
ACT['tcat-new'] = () => formModal('Nueva categoría de tareas', [{ k: 'nombre', label: 'Nombre', req: 1 }], {},
  v => { save('CategoriasTareas', { id: uid(), nombre: v.nombre, orden: Math.max(0, ...tcats().map(c => c.orden || 0)) + 1, eliminado: 0 }); });
ACT['tcat-edit'] = id => {
  const c = rec('CategoriasTareas', id);
  formModal('Editar categoría', [{ k: 'nombre', label: 'Nombre', req: 1 }], c, v => { save('CategoriasTareas', { ...c, ...v }); });
};
ACT['tcat-up'] = id => {
  const l = tcats(), i = l.findIndex(c => c.id === id);
  if (i < 1) return;
  [l[i - 1], l[i]] = [l[i], l[i - 1]];
  l.forEach((c, k) => { if (c.orden !== k + 1) save('CategoriasTareas', { ...c, orden: k + 1 }); });
  render();
};
ACT['tcat-del'] = id => {
  const c = rec('CategoriasTareas', id);
  const usadas = live('Tareas').filter(t => t.categoriaId === id);
  const msg = usadas.length ? `¿Eliminar "${c.nombre}"? Sus ${usadas.length} tarea(s) quedarán sin categoría.` : `¿Eliminar "${c.nombre}"?`;
  if (!confirm(msg)) return;
  usadas.forEach(t => save('Tareas', { ...t, categoriaId: '' }));
  remove('CategoriasTareas', id); render();
};

/* Alertas */
ACT['alert-dismiss'] = (key, b) => {
  const a = rec('Alertas', key) || { id: key, eliminado: 0 };
  Object.assign(a, { tipo: b.dataset.tipo, productoId: b.dataset.prod, mensaje: '', fecha: today(), estado: 'descartada', eliminado: 0 });
  save('Alertas', a); render();
};

/* Configuración, respaldo, actualización */
ACT['cfg-edit'] = () => formModal('Reglas de precios y alertas', nonneg([
  { k: 'comuna', label: 'Comuna de despacho' },
  { k: 'diasSinActualizar', label: 'Avisar si no hay precio nuevo en (días)', type: 'num' },
  { k: 'margenMinimo', label: 'Buen momento: hasta este % sobre el mínimo histórico', type: 'num' },
  { k: 'bajoPromedio', label: 'Buen momento: al menos este % bajo el promedio de 30 días', type: 'num' },
  { k: 'minObservaciones', label: 'Mínimo de observaciones para evaluar', type: 'num' },
  { k: 'diasSilencio', label: 'Días que dura una alerta descartada', type: 'num' }
]), { comuna: cfg('comuna'), diasSinActualizar: cfg('diasSinActualizar'), margenMinimo: cfg('margenMinimo'), bajoPromedio: cfg('bajoPromedio'), minObservaciones: cfg('minObservaciones'), diasSilencio: cfg('diasSilencio') },
  v => { Object.entries(v).forEach(([k, x]) => { if (x !== null && x !== '') setCfg(k, x); }); });
ACT['sync-cfg'] = () => formModal('Sincronización', [
  { k: 'url', label: 'Dirección del script de Google (termina en /exec)', type: 'url', req: 1, ph: 'https://script.google.com/macros/s/.../exec',
    hint: 'No es la dirección de esta app. Se copia en Apps Script: Implementar > Administrar implementaciones > URL de la aplicación web.' },
  { k: 'token', label: 'Clave (la misma que pusiste como TOKEN en el script)', req: 1 }
], { url: META.url, token: META.token }, v => {
  if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(v.url)) {
    alert('Esa dirección no es la del script de Google. Debe empezar con https://script.google.com/ y terminar en /exec.');
    return false;
  }
  META.url = v.url; META.token = v.token; persistMeta(); sync(true);
}, 'Guardar y sincronizar');
ACT['app-update'] = async () => {
  if (!confirm('Se descargará la última versión de la app. Tus datos no se borran. ¿Continuar?')) return;
  try {
    await Promise.all(['index.html', 'app.js', 'schema.js', 'styles.css', 'sw.js'].map(f => fetch(f, { cache: 'reload' })));
    if ('serviceWorker' in navigator) await Promise.all((await navigator.serviceWorker.getRegistrations()).map(r => r.unregister()));
    if (window.caches) await Promise.all((await caches.keys()).map(k => caches.delete(k)));
  } catch (e) { console.error(e); }
  location.reload();
};
ACT.export = () => {
  const blob = new Blob([JSON.stringify(DB, null, 1)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `compras-respaldo-${today()}.json`; a.click();
};
ACT.import = () => $('#impfile').click();

/* ---------- Importar datos de Claude (tiendas, links y precios leídos en el chat) ----------
   Formato (ver documento "formato-importacion-datos"):
   { "tiendas": [{ nombre, sitioWeb, tipo, envioPenalolen, envioGratisDesde, retiroDisponible, plazoEntrega, notas }],
     "links":   [{ producto, tienda, url, variante, contenidoPack, unidadPack,
                   precio: { fecha, precioContado, precioNormal, disponible, envio, envioGratisDesde, retiroDisponible,
                             otrosCostos, otrosDetalle, plazoEntrega, evidencia, metodo } }] }
   Reglas: el producto debe existir en Productos; un precio exige fecha y evidencia (nunca se inventa);
   una variación mayor a 40% contra el precio anterior entra como "por verificar"; sin precio, el link queda "por verificar". */
const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const numOr = v => (v === '' || v == null || isNaN(Number(v))) ? null : Number(v);
const flag = (v, d) => (v == null || v === '') ? d : ((v === true || v === 1 || v === '1' || norm(v) === 'si') ? 1 : 0);
const urlKey = u => String(u || '').trim().replace(/#.*$/, '').replace(/\/+$/, '').toLowerCase();
const VAR_MAX = 0.4;

function planImport(raw) {
  const plan = { tiendas: [], links: [], precios: [], errores: [], avisos: [], conPrecioNuevo: 0, porVerificar: 0 };
  let d;
  try { d = JSON.parse(String(raw).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()); } catch { plan.fatal = 'El texto no es un JSON válido.'; return plan; }
  if (!d || typeof d !== 'object' || Array.isArray(d)) { plan.fatal = 'El JSON debe ser un objeto con "tiendas" y/o "links".'; return plan; }
  if (d.tiendas !== undefined && !Array.isArray(d.tiendas) || d.links !== undefined && !Array.isArray(d.links)) { plan.fatal = '"tiendas" y "links" deben ser listas.'; return plan; }

  const tiendas = new Map(live('Tiendas').map(t => [norm(t.nombre), t]));
  (d.tiendas || []).forEach((x, i) => {
    const nombre = String((x && x.nombre) || '').trim();
    if (!nombre) { plan.errores.push(`Tienda ${i + 1}: falta el nombre.`); return; }
    if (tiendas.has(norm(nombre))) { plan.avisos.push(`Tienda "${nombre}" ya existía, se usa la que tienes.`); return; }
    const t = { id: uid(), nombre, tipo: TIPOS_TIENDA.some(o => o[0] === x.tipo) ? x.tipo : 'otra', sitioWeb: String(x.sitioWeb || ''),
      envioPenalolen: numOr(x.envioPenalolen), envioGratisDesde: numOr(x.envioGratisDesde), retiroDisponible: flag(x.retiroDisponible, 0),
      plazoEntrega: String(x.plazoEntrega || ''), notas: String(x.notas || ''), categorias: '', eliminado: 0 };
    tiendas.set(norm(nombre), t); plan.tiendas.push(t);
  });

  const prods = new Map(live('Productos').map(p => [norm(p.nombre), p]));
  const linksNuevos = new Map(); // productoId|url -> link creado en este lote
  const ultimo = new Map();       // linkId -> último precio verificado (existente o del lote)
  const vistos = new Set();       // linkId|fecha|precio, para no duplicar
  (d.links || []).forEach((x, i) => {
    const et = `Link ${i + 1}${x && x.url ? ' (' + String(x.url).slice(0, 60) + ')' : ''}`;
    if (!x || typeof x !== 'object') { plan.errores.push(`${et}: formato inválido.`); return; }
    const prod = prods.get(norm(x.producto));
    if (!prod) { plan.errores.push(`${et}: el producto "${x.producto || ''}" no existe en Productos (créalo primero).`); return; }
    const tienda = tiendas.get(norm(x.tienda));
    if (!tienda) { plan.errores.push(`${et}: la tienda "${x.tienda || ''}" no existe (agrégala en "tiendas" o en la app).`); return; }
    const url = String(x.url || '').trim();
    if (!/^https?:\/\/\S+$/i.test(url)) { plan.errores.push(`${et}: el link debe empezar con http:// o https://.`); return; }

    // Precio (opcional), validado antes de decidir el estado del link.
    let precio = null, errPrecio = false;
    if (x.precio != null) {
      const p = x.precio, c = Number(p.precioContado);
      if (!Number.isInteger(c) || c <= 0) { plan.errores.push(`${et}: precioContado debe ser un entero mayor a 0 (sin decimales).`); errPrecio = true; }
      else if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p.fecha || '')) || isNaN(new Date(p.fecha))) { plan.errores.push(`${et}: falta la fecha de lectura (AAAA-MM-DD).`); errPrecio = true; }
      else if (p.fecha > today()) { plan.errores.push(`${et}: la fecha de lectura está en el futuro.`); errPrecio = true; }
      else if (!String(p.evidencia || '').trim()) { plan.errores.push(`${et}: falta la evidencia (fragmento de texto leído). Sin evidencia no se guarda el precio.`); errPrecio = true; }
      else precio = p;
    }

    const llave = prod.id + '|' + urlKey(url);
    let link = live('Links').find(l => l.productoId === prod.id && urlKey(l.url) === urlKey(url)) || linksNuevos.get(llave);
    let esNuevo = false;
    if (!link) {
      const u = UNIDADES.some(o => o[0] === x.unidadPack) ? x.unidadPack : '';
      link = { id: uid(), productoId: prod.id, tiendaId: tienda.id, url, variante: String(x.variante || ''), contenidoPack: numOr(x.contenidoPack),
        unidadPack: u, estadoLink: precio ? 'ok' : 'porVerificar', eliminado: 0 };
      linksNuevos.set(llave, link); plan.links.push(link); esNuevo = true;
      if (!precio) plan.avisos.push(`${et}: queda "por verificar" (sin precio leído).`);
    }
    if (!precio) return;

    const key = `${link.id}|${precio.fecha}|${precio.precioContado}`;
    const dup = vistos.has(key) || (!esNuevo && priceObs(link.id).some(o => o.fecha === precio.fecha && +o.precioContado === +precio.precioContado));
    if (dup) { plan.avisos.push(`${et}: ya existe un precio igual en esa fecha, se omite.`); return; }
    vistos.add(key);

    const prev = ultimo.has(link.id) ? ultimo.get(link.id) : (() => { const o = priceObs(link.id).filter(verified); return o[o.length - 1]; })();
    const t = tienda;
    const v = { fecha: precio.fecha, precioContado: +precio.precioContado, precioNormal: numOr(precio.precioNormal), cuotasN: null, cuotaValor: null, sinInteres: 0,
      envio: precio.envio !== undefined ? numOr(precio.envio) : t.envioPenalolen,
      envioGratisDesde: precio.envioGratisDesde !== undefined ? numOr(precio.envioGratisDesde) : t.envioGratisDesde,
      retiroDisponible: precio.retiroDisponible !== undefined ? flag(precio.retiroDisponible, 0) : (t.retiroDisponible ? 1 : 0),
      otrosCostos: numOr(precio.otrosCostos), otrosDetalle: String(precio.otrosDetalle || ''), plazoEntrega: String(precio.plazoEntrega || t.plazoEntrega || ''),
      disponible: flag(precio.disponible, 1) };
    const obs = makePrice(link, v);
    obs.evidencia = String(precio.evidencia).trim().slice(0, 500);
    obs.metodo = String(precio.metodo || 'claude-chat').slice(0, 40);
    if (prev && prev.precioContado > 0 && Math.abs(obs.precioContado - prev.precioContado) / prev.precioContado > VAR_MAX) {
      obs.estadoRevision = 'porVerificar'; plan.porVerificar++;
      plan.avisos.push(`${et}: el precio cambió más de ${VAR_MAX * 100}% (${money(prev.precioContado)} a ${money(obs.precioContado)}), entra "por verificar".`);
    } else ultimo.set(link.id, obs);
    plan.precios.push(obs);
    if (!esNuevo) plan.conPrecioNuevo++;
  });
  return plan;
}
function applyImport(plan) {
  plan.tiendas.forEach(t => save('Tiendas', t));
  plan.links.forEach(l => save('Links', l));
  plan.precios.forEach(p => save('Precios', p));
}
ACT['import-claude'] = () => {
  formModal('Importar datos de Claude', [{ k: 'json', label: 'Pega aquí el JSON', type: 'area', rows: 10, mono: true, req: true }], {}, v => {
    const plan = planImport(v.json);
    if (plan.fatal) { alert(plan.fatal); return false; }
    if (!plan.tiendas.length && !plan.links.length && !plan.precios.length) {
      alert('No hay nada para importar.' + (plan.errores.length ? '\n\n' + plan.errores.slice(0, 8).join('\n') : '')); return false;
    }
    const lista = (t, a) => a.length ? `\n\n${t}:\n- ` + a.slice(0, 8).join('\n- ') + (a.length > 8 ? `\n(y ${a.length - 8} más)` : '') : '';
    const msg = `Se va a guardar:\n- Tiendas nuevas: ${plan.tiendas.length}\n- Links nuevos: ${plan.links.length}\n- Precios nuevos: ${plan.precios.length} (${plan.porVerificar} por verificar)` +
      lista('Omitidos por error', plan.errores) + lista('Avisos', plan.avisos) + '\n\n¿Continuar?';
    if (!confirm(msg)) return false;
    applyImport(plan);
  }, 'Revisar y guardar');
};
ACT['price-ok'] = id => { const p = rec('Precios', id); if (p) { p.estadoRevision = 'ok'; save('Precios', p); render(); } };

/* ---------- Sincronización ---------- */
const strip = (t, r) => { const o = {}; SCHEMA[t].forEach(([c]) => o[c] = r[c] ?? ''); return o; };
function coerce(t, r) {
  const o = {};
  SCHEMA[t].forEach(([c, ty]) => {
    let v = r[c];
    if (ty === 'num') o[c] = (v === '' || v == null || isNaN(v)) ? null : Number(v);
    else if (ty === 'bool') o[c] = (v === true || v === 1 || /^(1|true|verdadero)$/i.test(String(v))) ? 1 : 0;
    else o[c] = v == null ? '' : String(v);
  });
  return o;
}
let syncing = false, syncTimer = null;
function scheduleSync() { clearTimeout(syncTimer); if (META.url) syncTimer = setTimeout(() => sync(), 4000); }
function setStatus(s) { META.status = s; persistMeta(); const d = $('#syncdot'); if (d) d.className = s; }
// Convierte el error técnico en un mensaje que se entienda.
function friendlyErr(e) {
  const m = String((e && e.message) || e || '');
  if (m === 'NET') return 'No se pudo conectar con el script de Google. Revisa tu conexión, que la dirección sea la que termina en /exec y que la implementación tenga acceso "Cualquier persona".';
  if (m === 'LOGIN') return 'El script no respondió con datos (probablemente pide iniciar sesión). En Apps Script, en Implementar > Administrar implementaciones, deja el acceso en "Cualquier persona" y elige "Nueva versión".';
  if (e && e.server) return /token/i.test(m) ? 'La clave no coincide con la propiedad TOKEN del script. Revisa que sean idénticas, sin espacios.' : 'El script respondió: ' + m;
  return 'Error dentro de la app: ' + m;
}
async function sync(manual) {
  if (!META.url || !META.token || syncing) return;
  if (!navigator.onLine) return setStatus('');
  syncing = true; setStatus('busy');
  try {
    const changes = [];
    SHEETS.forEach(t => DB[t].forEach(r => { if (r._d) changes.push({ sheet: t, rec: strip(t, r) }); }));
    let data;
    try {
      const res = await fetch(META.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ token: META.token, since: META.since || '', changes }) });
      data = await res.json();
    } catch (e) { throw new Error(e instanceof SyntaxError ? 'LOGIN' : 'NET'); }
    if (!data.ok) throw Object.assign(new Error(data.error || 'error'), { server: true });
    const sentKeys = new Set(changes.map(c => c.sheet + '|' + c.rec[KEY(c.sheet)] + '|' + c.rec.updatedAt));
    SHEETS.forEach(t => DB[t].forEach(r => { if (r._d && sentKeys.has(t + '|' + r[KEY(t)] + '|' + r.updatedAt)) delete r._d; }));
    SHEETS.forEach(t => (data.records[t] || []).forEach(inc => {
      const n = coerce(t, inc), loc = rec(t, n[KEY(t)]);
      if (!loc || n.updatedAt > loc.updatedAt) { const i = DB[t].indexOf(loc); if (i < 0) DB[t].push(n); else DB[t][i] = n; }
    }));
    META.since = new Date(new Date(data.serverTime).getTime() - 10 * 60000).toISOString();
    META.lastSync = new Date().toISOString();
    delete META.lastError;
    persist(); setStatus('ok');
  } catch (e) {
    console.error(e);
    META.lastError = friendlyErr(e);
    setStatus('err');
    if (manual) alert(META.lastError);
  }
  syncing = false; render();
}
ACT['sync-now'] = () => {
  if (!META.url) return go('config');
  sync(true);
};

/* ---------- Eventos ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  if (b.type === 'checkbox') return; // se maneja en change
  const f = ACT[b.dataset.act];
  if (f) f(b.dataset.id, b);
});
document.addEventListener('change', e => {
  const b = e.target;
  if (b.matches('input[type=checkbox][data-act]')) ACT[b.dataset.act](b.dataset.id, b);
  if (b.id === 'fcat') { S.fcat = b.value; $('#plist').innerHTML = productList(); }
  if (b.id === 'tfcat') { S.tcat = b.value; render(); }
  if (b.id === 'tfprio') { S.tprio = b.value; render(); }
  if (b.id === 'impfile' && b.files[0]) {
    const rd = new FileReader();
    rd.onload = () => {
      try {
        const d = JSON.parse(rd.result);
        if (!Array.isArray(d.Productos) || !SHEETS.every(t => d[t] === undefined || Array.isArray(d[t]))) throw 0;
        if (!confirm('Esto reemplaza los datos de este dispositivo con el respaldo. ¿Continuar?')) return;
        SHEETS.forEach(t => { DB[t] = (d[t] || []).map(r => ({ ...r, _d: 1 })); }); persist(); scheduleSync(); render();
      } catch { alert('El archivo no es un respaldo válido.'); }
    };
    rd.readAsText(b.files[0]);
  }
});
document.addEventListener('input', e => { if (e.target.id === 'q') { S.q = e.target.value; $('#plist').innerHTML = productList(); } });
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'rq') { e.preventDefault(); ACT['rapida-add'](); } });
document.addEventListener('toggle', e => {
  if (e.target.id === 'rdone') S.rOpen = e.target.open;
  if (e.target.id === 'tdone') S.tOpen = e.target.open;
  if (e.target.id === 'revdet') S.revOpen = e.target.open;
}, true);
window.addEventListener('online', () => sync());

/* ---------- Inicio ---------- */
load();
render();
if ('serviceWorker' in navigator) {
  // Actualización automática: al abrir la app (o volver a ella) busca la versión nueva y, si hay, se recarga sola.
  const teniaControl = !!navigator.serviceWorker.controller;
  let recargado = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!teniaControl || recargado) return;              // primera instalación: no hace falta recargar
    if (document.querySelector('dialog[open]')) return;  // no interrumpe un formulario abierto
    recargado = true; location.reload();
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => reg.update()).catch(() => { });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) navigator.serviceWorker.getRegistration().then(r => r && r.update()).catch(() => { });
  });
}
sync();
