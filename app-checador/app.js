'use strict';
const $ = s => document.querySelector(s), v = $('#v');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const esperar = ms => new Promise(r => setTimeout(r, ms));
const uid = () => crypto.randomUUID();

/* ---------- Base de datos del celular ---------- */
let db;
const abrir = () => new Promise((ok, mal) => {
  const q = indexedDB.open('checador-htech', 1);
  q.onupgradeneeded = () => {
    const d = q.result; d.createObjectStore('config'); d.createObjectStore('empleados', { keyPath: 'id' });
    d.createObjectStore('registros', { keyPath: 'id' }).createIndex('ts', 'ts'); d.createObjectStore('fotos');
  };
  q.onsuccess = () => ok(q.result); q.onerror = () => mal(q.error);
});
const tx = (tiendas, modo, f) => new Promise((ok, mal) => {
  const t = db.transaction(tiendas, modo); let r; const q = f(t); if (q) q.onsuccess = () => { r = q.result; };
  t.oncomplete = () => ok(r); t.onerror = t.onabort = () => mal(t.error || new Error('No se pudo guardar'));
});
const leer = (s, k) => tx([s], 'readonly', t => t.objectStore(s).get(k));
const todos = s => tx([s], 'readonly', t => t.objectStore(s).getAll());
const poner = (s, o, k) => tx([s], 'readwrite', t => { t.objectStore(s).put(o, k); });
const rango = (a, b) => tx(['registros'], 'readonly', t => t.objectStore('registros').index('ts').getAll(IDBKeyRange.bound(a, b)));
let cfg;
const guardarCfg = () => poner('config', cfg, 'cfg');

/* ---------- PIN ---------- */
const b64 = u => btoa(String.fromCharCode(...new Uint8Array(u)));
const de64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function derivar(pin, sal) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: 150000 }, k, 256));
}
async function crearPin(pin) { const sal = crypto.getRandomValues(new Uint8Array(16)); return { sal: b64(sal), h: await derivar(pin, sal) }; }
// 5 intentos fallidos bloquean 2 minutos; queda guardado aunque se recargue la página.
async function revisarPin(quien, guardado, pin) {
  const b = cfg.intentos || (cfg.intentos = {}), i = b[quien] || { n: 0, hasta: 0 };
  if (Date.now() < i.hasta) return `Demasiados intentos. Espera ${Math.ceil((i.hasta - Date.now()) / 60000)} min.`;
  if (await derivar(pin, de64(guardado.sal)) === guardado.h) { delete b[quien]; await guardarCfg(); return ''; }
  i.n++; if (i.n >= 5) { i.n = 0; i.hasta = Date.now() + 120000; } b[quien] = i; await guardarCfg();
  return i.hasta > Date.now() ? 'Demasiados intentos. Espera 2 min.' : 'PIN incorrecto. Intenta de nuevo.';
}

/* ---------- Hora: con internet manda la del servidor, no la del celular ---------- */
async function horaOficial() {
  try {
    const c = new AbortController(), t = setTimeout(() => c.abort(), 2500), p0 = performance.now();
    const r = await fetch('manifest.webmanifest?h=' + Date.now(), { method: 'HEAD', cache: 'no-store', signal: c.signal }); clearTimeout(t);
    const s = Date.parse(r.headers.get('date'));
    if (r.ok && s) { const ts = s + 500 + (performance.now() - p0) / 2; const dif = Date.now() - ts; return Math.abs(dif) < 5000 ? { ts: Date.now(), horaOk: true } : { ts, horaOk: true, desfase: Math.round(dif / 60000) }; }
  } catch { /* sin internet */ }
  return { ts: Date.now(), horaOk: false };
}

/* ---------- GPS y cámara ---------- */
const MOTIVO = { 1: 'permiso de ubicación negado', 2: 'el celular no encuentra señal', 3: 'el GPS tardó demasiado' };
const ubicar = () => new Promise(ok => {
  if (!navigator.geolocation) return ok({ error: 'este celular no tiene ubicación' });
  navigator.geolocation.getCurrentPosition(
    p => ok({ lat: p.coords.latitude, lng: p.coords.longitude, precision: p.coords.accuracy }),
    e => ok({ error: MOTIVO[e.code] || 'error del GPS' }), { enableHighAccuracy: true, timeout: 15000, maximumAge: 20000 });
});
/* ---------- Huella: el celular confirma que es una huella registrada en él, pero NO dice de quién ---------- */
const azar = () => crypto.getRandomValues(new Uint8Array(32));
async function activarHuella() {
  if (!window.PublicKeyCredential || !await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()) throw new Error('este celular no tiene huella configurada. Actívala en los ajustes del teléfono');
  const c = await navigator.credentials.create({ publicKey: { challenge: azar(), rp: { name: 'Checador H-Tech' }, user: { id: azar(), name: 'checador', displayName: cfg.negocio }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' }, timeout: 60000 } });
  cfg.huella = b64(c.rawId); await guardarCfg();
}
async function pedirHuella() {
  try {
    const c = await navigator.credentials.get({ publicKey: { challenge: azar(), allowCredentials: [{ type: 'public-key', id: de64(cfg.huella), transports: ['internal'] }], userVerification: 'required', timeout: 30000 } });
    return new Uint8Array(c.response.authenticatorData)[32] & 4 ? '' : 'el celular no la confirmó';
  } catch { return 'no se confirmó o se canceló'; }
}
let flujo;
const apagarCam = () => { flujo?.getTracks().forEach(t => t.stop()); flujo = null; };
async function encenderCam(video) {
  apagarCam();
  try {
    const f = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
    if (!video.isConnected) { f.getTracks().forEach(t => t.stop()); return 'cancelado'; }
    flujo = f; video.srcObject = f; await video.play(); return '';
  } catch (e) { return e.name === 'NotAllowedError' ? 'permiso de cámara negado' : 'la cámara no está disponible'; }
}
async function tomarFoto(video) {
  if (!video.videoWidth) return { error: 'la cámara no está lista' };
  const c = document.createElement('canvas'), e = Math.min(1, 480 / video.videoWidth); c.width = video.videoWidth * e; c.height = video.videoHeight * e;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(video, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height).data; let s = 0, s2 = 0, n = 0;
  for (let i = 0; i < d.length; i += 64) { const l = .3 * d[i] + .59 * d[i + 1] + .11 * d[i + 2]; s += l; s2 += l * l; n++; }
  const m = s / n, dv = Math.sqrt(Math.max(0, s2 / n - m * m));
  if (m < 14 || dv < 4) return { error: 'la foto salió tapada u oscura' };
  return { blob: await new Promise(r => c.toBlob(r, 'image/jpeg', .7)) };
}

/* ---------- Pantallas ---------- */
let turno = 0, urls = [];
function pintar(html) { turno++; apagarCam(); urls.forEach(URL.revokeObjectURL); urls = []; v.innerHTML = html; scrollTo(0, 0); return turno; }
const clic = (s, f) => v.querySelectorAll(s).forEach(b => b.addEventListener('click', async () => {
  if (b.dataset.ocupado) return; b.dataset.ocupado = 1;
  try { await f(b); } catch (e) { console.error(e); alerta('No se pudo completar: ' + (e.message || e)); } finally { delete b.dataset.ocupado; }
}));
function alerta(t, nivel = 'mal') { let a = $('#av'); if (!a) { a = document.createElement('p'); a.id = 'av'; a.setAttribute('role', 'status'); (v.querySelector('main') || v).prepend(a); } a.className = 'e ' + nivel; a.textContent = t; a.scrollIntoView({ block: 'nearest' }); }

const ESTADO = { fuera: 'Fuera de turno', turno: 'En turno desde las ', comida: 'En comida desde las ' };
async function inicio() {
  const ahora = Date.now(), [em, rs] = await Promise.all([todos('empleados'), rango(ahora - 36 * 3600e3, ahora + 864e5)]);
  const act = em.filter(e => e.activo).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  pintar(`<header class="reloj"><div class="f"><b class="n">${esc(cfg.negocio)}</b><button class="chico" id="ad">Administrador</button></div><div class="h" id="h"></div><div class="d" id="d"></div></header>
  <main>${act.length ? '<h1>Toca tu nombre para checar</h1>' : '<h1>Falta dar de alta a los empleados</h1><p>Entra a Administrador y agrégalos en la pestaña Empleados.</p>'}
  <div class="gente">${act.map(e => { const s = L.estado(rs.filter(r => r.emp === e.id), ahora);
    return `<button class="emp" data-id="${e.id}"><span class="a" aria-hidden="true">${esc([...e.nombre][0].toUpperCase())}</span><span><b>${esc(e.nombre)}</b><small>${ESTADO[s.clave]}${s.desde ? L.hora(s.desde) : ''}</small></span></button>`; }).join('')}</div></main>`);
  reloj(); clic('#ad', pedirAdmin); clic('.emp', b => pedirEmpleado(act.find(e => e.id === b.dataset.id)));
}
function reloj() { if ($('#h')) { const d = new Date(); $('#h').textContent = L.hora(d); $('#d').textContent = d.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' }); } }
setInterval(reloj, 1000);

function teclado({ titulo, texto, largo, revisar, bien, cancelar }) {
  let p = '';
  pintar(`<main><h1>${esc(titulo)}</h1><p class="g">${esc(texto)}</p><div class="puntos" aria-hidden="true">${'<i></i>'.repeat(largo)}</div><p id="er" role="alert" class="mal" style="min-height:1.5em;text-align:center"></p>
  <div class="tec">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-n="${n}">${n}</button>`).join('')}<button class="t" data-n="x">Cancelar</button><button data-n="0">0</button><button class="t" data-n="b">Borrar</button></div></main>`);
  let ocupado = false; const mio = turno;
  const pts = () => v.querySelectorAll('.puntos i').forEach((i, k) => i.classList.toggle('x', k < p.length));
  v.querySelectorAll('.tec button').forEach(b => b.addEventListener('click', async () => {
    const n = b.dataset.n; if (n === 'x') return cancelar(); if (ocupado) return;
    if (n === 'b') p = p.slice(0, -1); else if (p.length < largo) p += n;
    $('#er').textContent = ''; pts(); if (p.length < largo) return;
    ocupado = true; const e = await revisar(p); if (mio !== turno) return;
    if (!e) return bien(); $('#er').textContent = e; p = ''; pts(); ocupado = false;
  }));
}
function volverSolo(ms) { const t = turno; setTimeout(() => { if (t === turno) inicio(); }, ms); }
function pedirEmpleado(e) { teclado({ titulo: 'Hola, ' + e.nombre, texto: 'Escribe tu PIN de 4 números', largo: 4, revisar: p => revisarPin(e.id, e.pin, p), bien: () => checar(e), cancelar: inicio }); volverSolo(45000); }

async function checar(e) {
  const ahora = Date.now(), rs = (await rango(ahora - 36 * 3600e3, ahora + 864e5)).filter(r => r.emp === e.id), s = L.estado(rs, ahora);
  const mio = pintar(`<main><h1>${esc(e.nombre)}</h1><div class="cam"><video playsinline muted></video></div><p class="e" id="gps" role="status">Buscando ubicación…</p>
  ${s.opciones.map(o => `<button class="btn g2 ${o}" data-t="${o}">${L.TIPOS[o]}</button>`).join('')}<button class="btn s" id="no">Cancelar</button></main>`);
  volverSolo(90000);
  const video = v.querySelector('video'); let ub, buscando;
  const buscar = () => { $('#gps').className = 'e'; $('#gps').textContent = 'Buscando ubicación…'; buscando = ubicar().then(u => { ub = u; if (mio === turno) { const t = L.textoUbicacion(u, cfg.lugar); $('#gps').className = 'e ' + t.nivel; $('#gps').textContent = t.texto; } }); return buscando; };
  buscar();
  let camError; const cam = encenderCam(video).then(r => { camError = r; if (r && mio === turno) v.querySelector('.cam').innerHTML = `<p>No hay foto: ${esc(r)}.</p>`; });
  clic('#no', inicio);
  clic('[data-t]', async b => {
    const bs = v.querySelectorAll('[data-t]'); bs.forEach(x => x.disabled = true); const txt = b.textContent; b.textContent = 'Guardando…';
    await cam; if (mio !== turno) return;
    const foto = camError ? { error: camError } : await tomarFoto(video);
    const huella = cfg.huella ? { error: await pedirHuella() } : null;
    await buscando; if (mio !== turno) return;
    const guardar = () => registrar(e, b.dataset.t, foto, ub, huella);
    const faltas = []; if (foto.error) faltas.push('Foto: ' + foto.error); if (ub.error) faltas.push('Ubicación: ' + ub.error); if (huella?.error) faltas.push('Huella: ' + huella.error);
    if (!faltas.length) return guardar();
    // Se puede reintentar; si no, queda marcado para que lo revise el administrador.
    b.textContent = txt; bs.forEach(x => x.hidden = true); $('#gps').hidden = true; alerta(faltas.join('. ') + '.');
    const caja = document.createElement('div'); caja.className = 'gente'; caja.innerHTML = `<button class="btn" id="re">Reintentar</button><button class="btn s" id="asi">Checar así; el administrador lo revisará</button>`; $('#no').before(caja);
    clic('#re', () => checar(e)); clic('#asi', guardar);
  });
}
async function registrar(e, tipo, foto, ub, huella) {
  const mio = turno, h = await horaOficial(); if (mio !== turno) return;
  const prev = (await rango(h.ts + 60000, Infinity)).some(r => !r.manual);
  const r = { id: uid(), emp: e.id, nombre: e.nombre, tipo, ts: h.ts, horaOk: h.horaOk, ub: ub.error ? { error: ub.error } : ub, foto: !!foto.blob };
  if (huella) r.huella = huella.error ? { error: huella.error } : { ok: true }; if (foto.error) r.fotoError = foto.error; if (h.desfase) r.desfase = h.desfase; if (prev) r.relojAtras = true;
  await tx(['registros', 'fotos'], 'readwrite', t => { t.objectStore('registros').put(r); if (foto.blob) t.objectStore('fotos').put(foto.blob, r.id); });
  const u = L.textoUbicacion(r.ub, cfg.lugar);
  pintar(`<section class="listo" role="status"><p>${esc(e.nombre)}</p><h1>${L.TIPOS[tipo]} registrada</h1><div class="h">${L.hora(r.ts)}</div><p>${esc(u.texto)}</p><p>${r.foto ? 'Foto guardada' : 'Sin foto: ' + esc(r.fotoError)}</p><button class="btn s" id="ok" style="margin-top:20px">Listo</button></section>`);
  if (tipo === 'regreso') $('.listo h1').textContent = 'Regreso registrado';
  clic('#ok', inicio); volverSolo(5000);
}

/* ---------- Administrador ---------- */
let ultimo = 0, dentro = false;
addEventListener('pointerdown', () => { ultimo = Date.now(); }, true);
setInterval(() => { if (dentro && Date.now() - ultimo > 180000) salir(); }, 5000);
const salir = () => { dentro = false; fil = {}; inicio(); };
const pedirAdmin = () => { teclado({ titulo: 'Administrador', texto: 'Escribe el PIN de 6 números', largo: 6, revisar: p => revisarPin('admin', cfg.pin, p), bien: () => { dentro = true; ultimo = Date.now(); panel('registros'); }, cancelar: inicio }); volverSolo(45000); };
const TABS = { registros: 'Registros', horas: 'Horas', empleados: 'Empleados', ajustes: 'Ajustes' };
async function panel(tab, aviso) {
  const mio = pintar(`<header class="reloj"><div class="f"><b class="n">${esc(cfg.negocio)}</b><button class="chico" id="sal">Cerrar</button></div></header><nav class="tabs">${Object.entries(TABS).map(([k, n]) => `<button data-tab="${k}" aria-current="${k === tab}">${n}</button>`).join('')}</nav><main id="m"></main>`);
  clic('#sal', salir); clic('[data-tab]', b => panel(b.dataset.tab));
  await ({ registros: verRegistros, horas: verHoras, empleados: verEmpleados, ajustes: verAjustes })[tab](mio);
  if (aviso && mio === turno) alerta(aviso, 'ok');
}
let fil = {};
const hoy = () => L.dia(Date.now()), hace = n => { const d = new Date(); d.setDate(d.getDate() - n); return L.dia(d); };
const inicioDe = f => new Date(f + 'T00:00:00').getTime(), finDe = f => new Date(f + 'T23:59:59.999').getTime();
const filtros = em => `<div class="dos"><label class="c">Desde<input type="date" id="fd" value="${fil.d}"></label><label class="c">Hasta<input type="date" id="fh" value="${fil.h}"></label></div><label class="c">Empleado<select id="fe"><option value="">Todos</option>${em.map(e => `<option value="${e.id}" ${fil.e === e.id ? 'selected' : ''}>${esc(e.nombre)}</option>`).join('')}</select></label>`;
const alFiltrar = tab => ['fd', 'fh', 'fe'].forEach((i, k) => $('#' + i).addEventListener('change', x => { if (k < 2 && !x.target.value) return; fil['dhe'[k]] = x.target.value; panel(tab); }));
async function verRegistros(mio) {
  fil.d ||= hoy(); fil.h ||= hoy();
  const em = await todos('empleados'), rs = (await rango(inicioDe(fil.d), finDe(fil.h))).filter(r => !fil.e || r.emp === fil.e).reverse(); if (mio !== turno) return;
  $('#m').innerHTML = filtros(em) + `<button class="btn s" id="man">Agregar registro a mano</button>${rs.length ? '' : '<p class="g">No hay registros en estas fechas.</p>'}` + rs.map(r => {
    const u = L.textoUbicacion(r.ub, cfg.lugar), n = [];
    if (r.manual) n.push(`Agregado por el administrador: ${r.nota}`); else {
      if (!r.foto) n.push('Sin foto: ' + (r.fotoError || '')); if (r.huella) n.push(r.huella.ok ? 'Huella aceptada por el celular' : 'Sin huella: ' + r.huella.error); if (!r.horaOk) n.push('Hora del celular, sin comprobar por internet'); if (r.desfase) n.push(`El reloj del celular estaba ${Math.abs(r.desfase)} min ${r.desfase > 0 ? 'adelantado' : 'atrasado'}; se guardó la hora correcta`); if (r.relojAtras) n.push('Revisar: el reloj del celular se movió hacia atrás'); }
    if (r.anulado) n.push('Anulado: ' + r.anulado.nota);
    return `<article class="reg ${r.anulado ? 'an' : ''}">${r.foto ? `<img data-f="${r.id}" alt="Foto de ${esc(r.nombre)}">` : `<div class="sf">Sin foto</div>`}<div><div class="t"><b>${esc(r.nombre)}</b><b>${L.hora(r.ts)}</b></div><p>${L.TIPOS[r.tipo]} · ${L.dia(r.ts)}</p>${r.manual ? '' : `<p class="${u.nivel}">${esc(u.texto)}</p>`}${n.map(x => `<p class="g">${esc(x)}</p>`).join('')}${r.ub && r.ub.lat != null ? `<a href="https://maps.google.com/?q=${+r.ub.lat},${+r.ub.lng}" target="_blank" rel="noopener">Ver mapa</a> ` : ''}${r.anulado ? '' : `<button class="lk mal" data-an="${r.id}">Anular</button>`}</div></article>`; }).join('');
  alFiltrar('registros'); clic('#man', () => aMano(em)); clic('[data-an]', b => anular(rs.find(r => r.id === b.dataset.an)));
  for (const i of v.querySelectorAll('[data-f]')) { const f = await leer('fotos', i.dataset.f); if (mio !== turno) return; if (f) { const u = URL.createObjectURL(f); urls.push(u); i.src = u; } }
}
function forma(titulo, cuerpo, boton, f, volver) {
  pintar(`<main><h1>${titulo}</h1>${cuerpo}<button class="btn" id="g">${boton}</button><button class="btn s" id="c">Cancelar</button></main>`); clic('#c', () => panel(volver)); clic('#g', f);
}
function anular(r) { forma('Anular registro', `<p>${esc(r.nombre)}, ${L.TIPOS[r.tipo]}, ${L.dia(r.ts)} ${L.hora(r.ts)}. No se borra: queda tachado y deja de contar en las horas.</p><label class="c">Motivo<input id="no" maxlength="200"></label>`, 'Anular', async () => { const n = $('#no').value.trim(); if (!n) return alerta('Escribe el motivo.'); r.anulado = { nota: n, ts: Date.now() }; await poner('registros', r); panel('registros'); }, 'registros'); }
function aMano(em) { forma('Agregar registro a mano', `<label class="c">Empleado<select id="e">${em.map(e => `<option value="${e.id}">${esc(e.nombre)}</option>`).join('')}</select></label><label class="c">Tipo<select id="t">${Object.entries(L.TIPOS).map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></label><label class="c">Fecha y hora<input type="datetime-local" id="f"></label><label class="c">Motivo<input id="no" maxlength="200" placeholder="Olvidó checar"></label>`, 'Guardar registro', async () => {
  const e = em.find(x => x.id === $('#e').value), ts = new Date($('#f').value).getTime(), nota = $('#no').value.trim(); if (!e || !ts || !nota) return alerta('Completa empleado, fecha y motivo.'); if (ts > Date.now()) return alerta('La fecha no puede ser futura.');
  await poner('registros', { id: uid(), emp: e.id, nombre: e.nombre, tipo: $('#t').value, ts, manual: true, nota, creado: Date.now() }); panel('registros', 'Registro guardado.'); }, 'registros'); }

async function filasHoras() {
  const em = await todos('empleados'), rs = await rango(inicioDe(fil.d) - 864e5, finDe(fil.h) + 864e5);
  return em.filter(e => !fil.e || e.id === fil.e).flatMap(e => L.reporte(rs.filter(r => r.emp === e.id), e).filter(x => x.dia >= fil.d && x.dia <= fil.h).map(x => ({ nombre: e.nombre, ...x })));
}
async function verHoras(mio) {
  fil.d ||= hoy(); fil.h ||= hoy();
  const em = await todos('empleados'), fs = await filasHoras(); if (mio !== turno) return; const tot = {};
  fs.forEach(f => { const t = tot[f.nombre] ||= { ms: 0, r: 0, a: 0 }; t.ms += f.ms || 0; if (f.retardo) t.r++; if (f.avisos.length) t.a++; });
  const h = x => x ? L.hora(x) : '–';
  $('#m').innerHTML = filtros(em) + `<div class="dos"><button class="btn s" id="s7">Últimos 7 días</button><button class="btn s" id="s15">Últimos 15 días</button></div>` + (fs.length ? `<h2>Totales</h2><div class="tw"><table><tr><th>Empleado<th>Horas<th>Retardos<th>Por revisar</tr>${Object.entries(tot).map(([n, t]) => `<tr><td>${esc(n)}<td>${L.duracion(t.ms)}<td>${t.r}<td>${t.a}</tr>`).join('')}</table></div><h2>Por día</h2><div class="tw"><table><tr><th>Día<th>Empleado<th>Entrada<th>Comida<th>Regreso<th>Salida<th>Horas<th>Notas</tr>${fs.map(f => `<tr><td>${f.dia}<td>${esc(f.nombre)}<td>${h(f.entrada)}<td>${h(f.comida)}<td>${h(f.regreso)}<td>${h(f.salida)}<td>${L.duracion(f.ms) || '–'}<td>${esc([f.retardo ? `Retardo ${f.retardo} min` : '', ...f.avisos].filter(Boolean).join(', '))}</tr>`).join('')}</table></div><button class="btn" id="ex">Compartir reporte para Excel</button>` : '<p class="g">No hay registros en estas fechas.</p>');
  alFiltrar('horas'); const ult = n => { fil.d = hace(n - 1); fil.h = hoy(); panel('horas'); }; clic('#s7', () => ult(7)); clic('#s15', () => ult(15));
  clic('#ex', () => entregar(new Blob([L.csv([['Día', 'Empleado', 'Entrada', 'Salida a comer', 'Regreso', 'Salida', 'Horas', 'Minutos de retardo', 'Notas'], ...fs.map(f => [f.dia, f.nombre, ...[f.entrada, f.comida, f.regreso, f.salida].map(x => x ? L.hora(x) : ''), L.duracion(f.ms), f.retardo || '', f.avisos.join(', ')])])], { type: 'text/csv' }), `asistencia_${fil.d}_a_${fil.h}.csv`));
}
async function entregar(blob, nombre) {
  const f = new File([blob], nombre, { type: blob.type });
  if (navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f], title: nombre }); return true; } catch (e) { if (e.name === 'AbortError') return false; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nombre; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); return true;
}
async function verEmpleados(mio) {
  const em = (await todos('empleados')).sort((a, b) => b.activo - a.activo || a.nombre.localeCompare(b.nombre, 'es')), n = em.filter(e => e.activo).length; if (mio !== turno) return;
  $('#m').innerHTML = `<p>${n} de ${cfg.limite} empleados activos</p><button class="btn" id="nv" ${n >= cfg.limite ? 'disabled' : ''}>Agregar empleado</button>${n >= cfg.limite ? '<p class="g">Tu plan está completo. Escribe a H-Tech Soluciones para sumar empleados: 56 6727 3196.</p>' : ''}<div class="gente">${em.map(e => `<button class="emp" data-e="${e.id}"><span><b>${esc(e.nombre)}</b><small>${e.activo ? (e.horaEntrada ? `Entra ${e.horaEntrada}, tolerancia ${e.tolerancia} min` : 'Sin horario fijo') : 'Dado de baja'}</small></span></button>`).join('')}</div>`;
  clic('#nv', () => editar(null, n)); clic('[data-e]', b => editar(em.find(e => e.id === b.dataset.e), n));
}
function editar(e, activos) {
  forma(e ? 'Editar empleado' : 'Agregar empleado', `<label class="c">Nombre<input id="n" maxlength="60" autocomplete="off" value="${esc(e?.nombre)}"></label><label class="c">PIN de 4 números<small>${e ? 'Déjalo vacío para conservar el actual.' : 'Cada empleado debe tener el suyo y no compartirlo.'}</small><input id="p" type="password" inputmode="numeric" maxlength="4" autocomplete="new-password"></label><div class="dos"><label class="c">Hora de entrada<input id="h" type="time" value="${esc(e?.horaEntrada)}"></label><label class="c">Tolerancia (min)<input id="t" type="number" min="0" max="120" value="${e?.tolerancia ?? 10}"></label></div>
  ${e ? `<label class="k"><input type="checkbox" id="a" ${e.activo ? 'checked' : ''}> Activo (puede checar)</label>` : ''}<label class="k"><input type="checkbox" id="c1" ${e?.consentimiento ? 'checked' : ''}> El empleado leyó el aviso de privacidad y autorizó por escrito el uso de su foto y ubicación</label>`, 'Guardar', async () => {
    const nombre = $('#n').value.trim(), pin = $('#p').value, act = e ? $('#a').checked : true;
    if (!nombre) return alerta('Escribe el nombre.'); if ((!e || pin) && !/^\d{4}$/.test(pin)) return alerta('El PIN debe tener 4 números.'); if (/^(\d)\1{3}$|^1234$/.test(pin)) return alerta('Ese PIN es muy fácil de adivinar. Elige otro.');
    if (!$('#c1').checked) return alerta('Falta confirmar la autorización del empleado.'); if (act && !e?.activo && activos >= cfg.limite) return alerta('Tu plan ya está completo.');
    await poner('empleados', { id: e?.id || uid(), nombre, activo: act, horaEntrada: $('#h').value, tolerancia: Math.max(0, Math.min(120, +$('#t').value || 0)), consentimiento: e?.consentimiento || Date.now(), pin: pin ? await crearPin(pin) : e.pin });
    if (pin && cfg.intentos?.[e?.id]) { delete cfg.intentos[e.id]; await guardarCfg(); } panel('empleados', 'Empleado guardado.');
  }, 'empleados');
}
async function verAjustes(mio) {
  const dias = cfg.respaldo ? Math.floor((Date.now() - cfg.respaldo) / 864e5) : null, per = await navigator.storage?.persisted?.(); if (mio !== turno) return;
  $('#m').innerHTML = `<h2>Respaldo</h2><p class="e ${dias == null || dias > 7 ? 'mal' : 'ok'}">${dias == null ? 'Aún no has hecho un respaldo.' : dias ? `Último respaldo hace ${dias} día(s).` : 'Último respaldo: hoy.'}</p><p>Todo se guarda solo en este celular. Si se pierde, se descompone o se borran los datos de Chrome, solo se recupera con un respaldo. Haz uno cada semana y guárdalo en un lugar privado.</p><button class="btn" id="rp">Hacer respaldo</button><button class="btn s" id="rs">Restaurar un respaldo</button><input type="file" id="ar" accept=".json,application/json" hidden>
  <h2>Ubicación del negocio</h2><p>${cfg.lugar ? `Definida, con un radio de ${cfg.lugar.radio} m.` : 'Sin definir. Se guarda la ubicación, pero no se compara con el negocio.'}</p><label class="c">Radio permitido (metros)<input type="number" id="ra" min="30" max="2000" value="${cfg.lugar?.radio || 100}"></label><button class="btn s" id="lu">Usar el lugar donde estoy ahora</button>
  <h2>Huella</h2><p>${cfg.huella ? 'Activada. Después del PIN se pide la huella.' : 'Desactivada.'} El celular confirma que la huella está registrada en él, pero no indica de qué empleado es. La persona se identifica con su PIN y su foto.</p><button class="btn s" id="hu">${cfg.huella ? 'Dejar de pedir huella' : 'Pedir huella al checar'}</button>
  <h2>Datos</h2><label class="c">Nombre del negocio<input id="ng" maxlength="60" value="${esc(cfg.negocio)}"></label><button class="btn s" id="gn">Guardar nombre</button><button class="btn s" id="cp">Cambiar PIN de administrador</button><p class="g">${per ? 'El celular protege estos datos contra el borrado automático.' : 'El celular podría borrar datos si se queda sin espacio. Instala la app en la pantalla de inicio y haz respaldos.'}</p>`;
  clic('#lu', async b => { const r = +$('#ra').value; if (!(r >= 30 && r <= 2000)) return alerta('El radio debe estar entre 30 y 2000 metros.'); b.textContent = 'Buscando ubicación…'; const u = await ubicar(); if (mio !== turno) return; b.textContent = 'Usar el lugar donde estoy ahora'; if (u.error) return alerta('No se guardó: ' + u.error + '.'); if (u.precision > r) return alerta(`La señal es imprecisa (±${Math.round(u.precision)} m). Acércate a una ventana e intenta de nuevo.`); cfg.lugar = { lat: u.lat, lng: u.lng, radio: r }; await guardarCfg(); panel('ajustes', 'Ubicación del negocio guardada.'); });
  clic('#hu', async () => { if (cfg.huella) { delete cfg.huella; await guardarCfg(); return panel('ajustes', 'Ya no se pedirá la huella.'); } try { await activarHuella(); } catch (e) { return alerta('No se activó la huella: ' + (e.name === 'NotAllowedError' ? 'se canceló o no se reconoció' : e.message) + '.'); } panel('ajustes', 'Huella activada.'); });
  clic('#gn', async () => { const n = $('#ng').value.trim(); if (!n) return alerta('Escribe el nombre.'); cfg.negocio = n; await guardarCfg(); panel('ajustes', 'Nombre guardado.'); });
  clic('#cp', () => forma('Cambiar PIN de administrador', dosPin, 'Guardar PIN', async () => { const p = pinNuevo(); if (!p) return; cfg.pin = await crearPin(p); await guardarCfg(); panel('ajustes', 'PIN cambiado.'); }, 'ajustes'));
  clic('#rp', async b => { b.textContent = 'Preparando…'; const f = await crearRespaldo(); const ok = await entregar(f, `respaldo-checador_${hoy()}.json`); if (ok) { cfg.respaldo = Date.now(); await guardarCfg(); } panel('ajustes', ok ? 'Respaldo creado. Confirma que el archivo se guardó.' : undefined); });
  clic('#rs', () => $('#ar').click()); $('#ar').addEventListener('change', () => { const a = $('#ar').files[0]; if (a) forma('Restaurar respaldo', `<p class="e mal">Se reemplaza todo lo que hay en este celular por el contenido de <b>${esc(a.name)}</b>. No se puede deshacer.</p>`, 'Reemplazar todo', () => restaurar(a), 'ajustes'); });
}
const dosPin = `<label class="c">PIN de 6 números<input id="p1" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password"></label><label class="c">Repite el PIN<input id="p2" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password"></label><p class="g">Anótalo en un lugar seguro. Si se olvida, no hay forma de recuperarlo.</p>`;
function pinNuevo() { const p = $('#p1').value; if (!/^\d{6}$/.test(p)) return void alerta('El PIN debe tener 6 números.'); if (/^(\d)\1{5}$|^123456$|^654321$/.test(p)) return void alerta('Ese PIN es muy fácil de adivinar. Elige otro.'); if (p !== $('#p2').value) return void alerta('Los PIN no coinciden.'); return p; }
async function crearRespaldo() {
  const [em, rs] = await Promise.all([todos('empleados'), todos('registros')]); const partes = [JSON.stringify({ tipo: 'checador-htech', v: 1, cfg, empleados: em, registros: rs }).slice(0, -1), ',"fotos":{']; let p = true;
  for (const r of rs) if (r.foto) { const f = await leer('fotos', r.id); if (f) { partes.push(`${p ? '' : ','}${JSON.stringify(r.id)}:"${b64l(new Uint8Array(await f.arrayBuffer()))}"`); p = false; } }
  partes.push('}}'); return new Blob(partes, { type: 'application/json' });
}
const b64l = u => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
async function restaurar(a) {
  let d; try { d = JSON.parse(await a.text()); } catch { return alerta('El archivo está dañado o no es un respaldo.'); }
  if (d.tipo !== 'checador-htech' || !d.cfg?.pin?.h || !Array.isArray(d.empleados) || !Array.isArray(d.registros) || d.registros.some(r => !L.TIPOS[r.tipo] || !Number.isFinite(r.ts) || !/^[\w-]{36}$/.test(r.id)) || d.empleados.some(e => !/^[\w-]{36}$/.test(e.id) || typeof e.nombre !== 'string' || !e.nombre || !e.pin?.h)) return alerta('Este archivo no es un respaldo del checador.');
  delete d.cfg.huella; // la huella pertenece al celular anterior
  const fs = Object.entries(d.fotos || {}).map(([k, s]) => [k, new Blob([de64(s)], { type: 'image/jpeg' })]);
  await tx(['config', 'empleados', 'registros', 'fotos'], 'readwrite', t => { ['empleados', 'registros', 'fotos'].forEach(s => t.objectStore(s).clear()); t.objectStore('config').put(d.cfg, 'cfg'); d.empleados.forEach(e => t.objectStore('empleados').put(e)); d.registros.forEach(r => t.objectStore('registros').put(r)); fs.forEach(([k, b]) => t.objectStore('fotos').put(b, k)); });
  cfg = d.cfg; dentro = false; await inicio(); alerta(`Respaldo restaurado: ${d.registros.length} registros.`, 'ok');
}

/* ---------- Primera vez ---------- */
function primera() {
  const n = Math.min(500, Math.max(1, parseInt(new URLSearchParams(location.search).get('empleados')) || 3));
  pintar(`<main><h1>Configura el checador</h1><p>Se hace una sola vez, en el celular donde van a checar todos.</p><label class="c">Nombre del negocio<input id="ng" maxlength="60" autocomplete="organization"></label><h2>PIN de administrador</h2>${dosPin}<button class="btn" id="g">Empezar</button><button class="btn s" id="rs">Tengo un respaldo</button><input type="file" id="ar" accept=".json,application/json" hidden></main>`);
  clic('#g', async () => { const ng = $('#ng').value.trim(); if (!ng) return alerta('Escribe el nombre del negocio.'); const p = pinNuevo(); if (!p) return; cfg = { negocio: ng, limite: n, pin: await crearPin(p) }; await guardarCfg(); navigator.storage?.persist?.(); dentro = true; ultimo = Date.now(); panel('empleados', 'Listo. Ahora agrega a los empleados.'); });
  clic('#rs', () => $('#ar').click()); $('#ar').addEventListener('change', () => { if ($('#ar').files[0]) restaurar($('#ar').files[0]); });
}
let despierto, oculto = 0; const mantener = async () => { try { if (document.visibilityState === 'visible') despierto = await navigator.wakeLock?.request('screen'); } catch { /* opcional */ } };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { mantener(); if (dentro && Date.now() - oculto > 60000) salir(); else if (cfg && $('#h')) inicio(); } else oculto = Date.now(); });
(async () => {
  if (!window.isSecureContext) return pintar('<main><h1>Abre la dirección segura</h1><p>La cámara y la ubicación solo funcionan con una dirección que empiece con https.</p></main>');
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);
  mantener();
  try { db = await abrir(); cfg = await leer('config', 'cfg'); cfg ? await inicio() : primera(); } catch (e) { console.error(e); pintar('<main><h1>No se pudo abrir la base de datos</h1><p>Abre el checador en Chrome normal, no en modo incógnito, y revisa que haya espacio libre.</p></main>'); }
})();
