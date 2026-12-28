// ── ESTADO ─────────────────────────────────────────────────────
let DB = { ingresos:[], gastos:[], ahorros:[], inversiones:[], creditos:[], pagos_programados:[] };
let charts = {};
let navMonth = new Date();
let currentView = 'dashboard';
let movTab = 'all';
let editId = null;
let editSection = null;
let started = false;
const DIAS_AVISO = 7;

// ── INICIO ─────────────────────────────────────────────────────
window.addEventListener('DOMContentLoaded', async () => {
  setupNav();
  lucide.createIcons();
  if (DB_API.enabled) {
    DB_API.onSync(renderSyncBadge);
    DB_API.client.auth.onAuthStateChange((ev) => {
      if (ev === 'SIGNED_OUT') showLogin();
      if (ev === 'PASSWORD_RECOVERY') setTimeout(() => showCambioClave('recuperar'), 0);
    });
    const user = await DB_API.currentUser();
    if (!user) { showLogin(); return; }
    if (/type=recovery/.test(location.hash)) return;  // lo maneja PASSWORD_RECOVERY
    if (debeCambiarClave(user)) { showCambioClave('temporal'); return; }
    if (inactivoDemasiado()) { await showBloqueo(); return; }
  }
  await start();
});

async function start() {
  hideLogin();
  bloqueado = false;
  marcarActividad();
  iniciarVigilanciaInactividad();
  DB = await DB_API.loadAllData();
  render(currentView);
  renderSyncBadge();
  if (!started && DB_API.enabled) {
    window.addEventListener('online', syncAndRefresh);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') { syncAndRefresh(); notificarPendientes(); }
    });
  }
  started = true;
  notificarPendientes();
  if (DB_API.enabled) { await syncAndRefresh(); cargarResumen(); }
}

async function syncAndRefresh() {
  const r = await DB_API.sync();
  if (r && r.changed) await reload();
  notificarPendientes();
}

async function reload() {
  DB = await DB_API.loadAllData();
  if (document.getElementById('overlay').classList.contains('hidden')) render(currentView);
}

function setupNav() {
  document.querySelectorAll('.bn-item').forEach(a => {
    a.addEventListener('click', () => navigate(a.dataset.view));
  });
}

function render(view) {
  currentView = view;
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  const el = document.getElementById('view-' + view);
  if (!el) return;
  el.classList.add('active');
  ({ dashboard:renderDashboard, movimientos:renderMovimientos,
     creditos:renderCreditos, pagos:renderPagos, patrimonio:renderPatrimonio }[view] || (() => {}))();
  lucide.createIcons();
}

function navigate(view) {
  document.querySelectorAll('.bn-item').forEach(a => a.classList.toggle('active', a.dataset.view === view));
  render(view);
}

// ── INICIO DE SESIÓN Y SEGURIDAD ───────────────────────────────
// Solo pueden entrar los correos autorizados (lista "permitidos" en Supabase): no hay registro público.
const MAX_INTENTOS = 5;          // intentos fallidos antes de bloquear
const BLOQUEO_MIN = 15;          // primer bloqueo; se duplica en cada bloqueo seguido (máx. 24 h)
const INACTIVIDAD_MIN = 15;      // minutos sin uso antes de pedir la contraseña otra vez
const REGLA_CLAVE = 'Mínimo 10 caracteres, con mayúscula, minúscula y número.';
let bloqueado = false;

function leerFallos() {
  try { return JSON.parse(localStorage.getItem('login-fallos')) || { n:0, veces:0, hasta:0 }; }
  catch (e) { return { n:0, veces:0, hasta:0 }; }
}
function guardarFallos(f) { localStorage.setItem('login-fallos', JSON.stringify(f)); }
function limpiarFallos() { localStorage.removeItem('login-fallos'); }
function minutosBloqueo() {
  const f = leerFallos();
  return f.hasta > Date.now() ? Math.ceil((f.hasta - Date.now()) / 60000) : 0;
}
// Suma un fallo. Devuelve el mensaje para mostrar.
function registrarFallo() {
  const f = leerFallos();
  f.n = (f.n || 0) + 1;
  if (f.n >= MAX_INTENTOS) {
    f.veces = (f.veces || 0) + 1;
    const min = Math.min(BLOQUEO_MIN * 2 ** (f.veces - 1), 24 * 60);
    f.hasta = Date.now() + min * 60000;
    f.n = 0;
    guardarFallos(f);
    return { bloqueo: true, msg: `🔒 Demasiados intentos fallidos. Espera ${min} minutos para volver a intentar.` };
  }
  guardarFallos(f);
  const quedan = MAX_INTENTOS - f.n;
  return { bloqueo: false, msg: `Correo o contraseña incorrectos. Te ${quedan === 1 ? 'queda 1 intento' : 'quedan ' + quedan + ' intentos'}.` };
}
function claveValida(p) {
  return p.length >= 10 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p);
}
function debeCambiarClave(user) {
  return !!(DB_API.enabled && user && user.user_metadata?.clave_cambiada !== true);
}
function mensajeAuth(err) {
  const m = err?.message || String(err), code = err?.code || '';
  if (err?.status === 429 || /rate limit|too many/i.test(m)) return 'Demasiados intentos desde esta conexión. Espera unos minutos.';
  if (/not confirmed/i.test(m)) return 'Falta confirmar el correo: abre el enlace que te llegó.';
  if (code === 'weak_password' || /weak|should be at least|characters/i.test(m)) return 'La clave es débil. ' + REGLA_CLAVE;
  if (code === 'same_password' || /different from the old/i.test(m)) return 'La nueva clave debe ser distinta de la anterior.';
  if (/fetch|network/i.test(m)) return 'Sin conexión. Revisa tu internet.';
  return 'Error: ' + m;
}

function showLogin(msg = '') {
  const el = document.getElementById('login');
  el.classList.remove('hidden');
  el.innerHTML = `
    <div class="login-card">
      <div class="login-logo">💰</div>
      <div class="login-title">MisFinanzas</div>
      <div class="login-sub">Acceso solo para usuarios autorizados</div>
      <form id="login-form" onsubmit="doLogin(event)">
        <div class="form-group"><label class="form-label">Correo</label>
          <input type="email" name="email" class="form-control" autocomplete="username" required></div>
        <div class="form-group"><label class="form-label">Contraseña</label>
          <input type="password" name="password" class="form-control" autocomplete="current-password" required></div>
        <div id="login-msg" class="login-msg">${esc(msg)}</div>
        <button type="submit" class="btn btn-blue btn-full">Entrar</button>
        <button type="button" class="btn btn-gray btn-full" style="margin-top:8px" onclick="olvideClave()">Olvidé mi contraseña</button>
      </form>
    </div>`;
  const min = minutosBloqueo();
  if (min && !msg) document.getElementById('login-msg').textContent = `🔒 Bloqueado por intentos fallidos. Espera ${min} min.`;
}
function hideLogin() { document.getElementById('login').classList.add('hidden'); }

async function doLogin(e) {
  e.preventDefault();
  const f = e.target;
  const email = f.email.value.trim().toLowerCase(), password = f.password.value;
  const msg = document.getElementById('login-msg');
  const min = minutosBloqueo();
  if (min) { msg.textContent = `🔒 Bloqueado por intentos fallidos. Espera ${min} min.`; return; }
  f.querySelectorAll('button').forEach(b => b.disabled = true);
  msg.textContent = 'Entrando…';
  try {
    const user = await DB_API.signIn(email, password);
    limpiarFallos();
    if (debeCambiarClave(user)) showCambioClave('temporal');
    else await start();
  } catch (err) {
    const m = err?.message || '';
    msg.textContent = /Invalid login/i.test(m) ? registrarFallo().msg : mensajeAuth(err);
    f.password.value = '';
  } finally {
    f.querySelectorAll('button').forEach(b => b.disabled = false);
  }
}

async function olvideClave() {
  const f = document.getElementById('login-form');
  const email = f.email.value.trim().toLowerCase();
  const msg = document.getElementById('login-msg');
  if (!email) { msg.textContent = 'Escribe tu correo y vuelve a pulsar "Olvidé mi contraseña".'; return; }
  msg.textContent = 'Enviando…';
  const { error } = await DB_API.client.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  // Mismo mensaje exista o no el correo, para no revelar quién tiene cuenta
  msg.textContent = error && (error.status === 429 || /rate limit/i.test(error.message))
    ? 'Ya se enviaron varios correos. Espera una hora e intenta de nuevo.'
    : 'Si ese correo está autorizado, te llegará un enlace para crear una clave nueva.';
}

// Cambio de clave: obligatorio con clave temporal o al recuperar; voluntario desde Ajustes.
function showCambioClave(motivo = 'temporal') {
  closeSheet?.();
  const el = document.getElementById('login');
  el.classList.remove('hidden');
  const sub = { temporal:'Entraste con una clave temporal. Crea tu propia clave para continuar.',
                recuperar:'Crea una clave nueva para tu cuenta.',
                voluntario:'Elige una clave nueva.' }[motivo];
  el.innerHTML = `
    <div class="login-card">
      <div class="login-logo">🔑</div>
      <div class="login-title">Nueva contraseña</div>
      <div class="login-sub">${esc(sub)}</div>
      <form id="clave-form" onsubmit="guardarClave(event)" data-motivo="${esc(motivo)}">
        <div class="form-group"><label class="form-label">Nueva contraseña</label>
          <input type="password" name="p1" class="form-control" autocomplete="new-password" minlength="10" required></div>
        <div class="form-group"><label class="form-label">Repite la contraseña</label>
          <input type="password" name="p2" class="form-control" autocomplete="new-password" minlength="10" required></div>
        <div class="amort-footer">${REGLA_CLAVE}</div>
        <div id="clave-msg" class="login-msg"></div>
        <button type="submit" class="btn btn-blue btn-full">Guardar contraseña</button>
        ${motivo === 'voluntario'
          ? '<button type="button" class="btn btn-gray btn-full" style="margin-top:8px" onclick="hideLogin()">Cancelar</button>'
          : '<button type="button" class="btn btn-gray btn-full" style="margin-top:8px" onclick="salirSinGuardar()">Salir</button>'}
      </form>
    </div>`;
}

async function guardarClave(e) {
  e.preventDefault();
  const f = e.target, msg = document.getElementById('clave-msg');
  const p1 = f.p1.value, p2 = f.p2.value;
  if (p1 !== p2) { msg.textContent = 'Las dos contraseñas no coinciden.'; return; }
  if (!claveValida(p1)) { msg.textContent = REGLA_CLAVE; return; }
  f.querySelectorAll('button').forEach(b => b.disabled = true);
  msg.textContent = 'Guardando…';
  const { error } = await DB_API.client.auth.updateUser({ password: p1, data: { clave_cambiada: true } });
  f.querySelectorAll('button').forEach(b => b.disabled = false);
  if (error) {
    if (error.code === 'reauthentication_needed' || /reauthenticat/i.test(error.message)) {
      await DB_API.signOut(); showLogin('Por seguridad vuelve a entrar y luego cambia la clave.'); return;
    }
    msg.textContent = mensajeAuth(error); return;
  }
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  toast('✅ Contraseña guardada');
  if (f.dataset.motivo === 'voluntario') hideLogin(); else await start();
}

async function salirSinGuardar() {
  await DB_API.signOut();
  showLogin();
}

// ── Bloqueo por inactividad ────────────────────────────────────
function marcarActividad() { localStorage.setItem('ultima-actividad', String(Date.now())); }
function inactivoDemasiado() {
  const t = parseInt(localStorage.getItem('ultima-actividad') || '0', 10);
  return !!t && Date.now() - t > INACTIVIDAD_MIN * 60000;
}
let _vigilando = false;
function iniciarVigilanciaInactividad() {
  if (_vigilando || !DB_API.enabled) return;
  _vigilando = true;
  let ultimo = 0;
  const marcar = () => { if (!bloqueado && Date.now() - ultimo > 15000) { ultimo = Date.now(); marcarActividad(); } };
  ['pointerdown', 'keydown', 'touchstart', 'scroll'].forEach(ev => document.addEventListener(ev, marcar, { passive: true, capture: true }));
  const revisar = () => { if (!bloqueado && inactivoDemasiado()) showBloqueo(); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') revisar(); });
  setInterval(revisar, 30000);
}

async function showBloqueo() {
  const user = await DB_API.currentUser();
  if (!user) { showLogin(); return; }
  bloqueado = true;
  closeSheet?.();
  const el = document.getElementById('login');
  el.classList.remove('hidden');
  el.innerHTML = `
    <div class="login-card">
      <div class="login-logo">🔒</div>
      <div class="login-title">App bloqueada</div>
      <div class="login-sub">Pasaron más de ${INACTIVIDAD_MIN} minutos sin uso. Escribe tu contraseña para seguir.</div>
      <form id="bloqueo-form" onsubmit="desbloquear(event)">
        <input type="email" name="email" value="${esc(user.email)}" autocomplete="username" hidden>
        <div class="form-group"><label class="form-label">${esc(user.email)}</label>
          <input type="password" name="password" class="form-control" autocomplete="current-password" required></div>
        <div id="bloqueo-msg" class="login-msg"></div>
        <button type="submit" class="btn btn-blue btn-full">Desbloquear</button>
        <button type="button" class="btn btn-gray btn-full" style="margin-top:8px" onclick="cerrarSesionBloqueo()">Cerrar sesión</button>
      </form>
    </div>`;
}

async function desbloquear(e) {
  e.preventDefault();
  const f = e.target, msg = document.getElementById('bloqueo-msg');
  f.querySelectorAll('button').forEach(b => b.disabled = true);
  msg.textContent = 'Verificando…';
  try {
    await DB_API.signIn(f.email.value, f.password.value);
    limpiarFallos();
    bloqueado = false;
    if (started) { hideLogin(); marcarActividad(); } else await start();
  } catch (err) {
    if (/Invalid login/i.test(err?.message || '')) {
      const r = registrarFallo();
      if (r.bloqueo) {  // demasiados fallos con la app abierta: se cierra la sesión y se borran los datos del equipo
        await DB_API.signOut().catch(() => {});
        localStorage.removeItem('resumen-ia');
        showLogin(r.msg + ' La sesión se cerró en este dispositivo.');
        return;
      }
      msg.textContent = r.msg;
    } else msg.textContent = mensajeAuth(err);
    f.password.value = '';
  } finally {
    f.querySelectorAll('button').forEach(b => b.disabled = false);
  }
}

async function cerrarSesionBloqueo() {
  await DB_API.signOut().catch(() => {});
  localStorage.removeItem('resumen-ia');
  showLogin();
}

function renderSyncBadge() {
  const el = document.getElementById('sync-dot');
  if (!el) return;
  const s = DB_API.syncState.status;
  el.className = 'sync-dot ' + s;
  el.title = { local:'Solo en este dispositivo', idle:'Sin sincronizar', syncing:'Sincronizando…',
    ok:'Sincronizado', error:'Error al sincronizar', offline:'Sin conexión: se sincroniza al volver' }[s] || '';
}

// ── FECHAS Y FORMATO ───────────────────────────────────────────
function fmt(n) {
  const v=Math.round(parseFloat(n)||0);
  return (v<0?'-$':'$') + new Intl.NumberFormat('es-CO', { maximumFractionDigits:0 }).format(Math.abs(v));
}
function fmtDate(d) {
  if (!d) return '—';
  return parseLocal(d).toLocaleDateString('es-CO',{day:'numeric',month:'short',year:'numeric'});
}
function fmtDateShort(d) {
  if (!d) return '—';
  return parseLocal(d).toLocaleDateString('es-CO',{day:'numeric',month:'short'});
}
function sum(arr, field) { return arr.reduce((a,r)=>a+(parseFloat(r[field])||0),0); }
function monthKey(d) { return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`; }
function monthLabel(d) { return d.toLocaleDateString('es-CO',{month:'long',year:'numeric'}); }
// Fechas siempre en hora local (no UTC): toISOString() da el día siguiente después de las 7 pm en Colombia
function isoLocal(d) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
function hoyLocal() { return isoLocal(new Date()); }
function parseLocal(s) { const [y,m,d]=String(s).slice(0,10).split('-').map(Number); return new Date(y,(m||1)-1,d||1); }
function daysUntil(s) {
  if (!s) return null;
  return Math.round((parseLocal(s)-parseLocal(hoyLocal()))/86400000);
}
// Suma meses sin desbordarse: 31 ene + 1 mes = 28/29 feb. diaAncla conserva el día original (31) en los meses siguientes.
function addMonths(dateStr, n, diaAncla) {
  if (!dateStr) return null;
  const d=parseLocal(dateStr);
  const dia=parseInt(diaAncla)||d.getDate();
  const y=d.getFullYear(), m=d.getMonth()+n;
  const ultimo=new Date(y,m+1,0).getDate();
  return isoLocal(new Date(y,m,Math.min(dia,ultimo)));
}
function addDays(dateStr, n) { const d=parseLocal(dateStr); d.setDate(d.getDate()+n); return isoLocal(d); }
function diaDe(dateStr) { return dateStr ? parseLocal(dateStr).getDate() : null; }

const RECURRENCIAS=['Única vez','Semanal','Quincenal','Mensual','Bimestral','Trimestral','Semestral','Anual'];
const RECURRENCIA_MESES={'Mensual':1,'Bimestral':2,'Trimestral':3,'Semestral':6,'Anual':12};
const RECURRENCIA_DIAS={'Semanal':7,'Quincenal':15};
function siguienteFecha(dateStr, recurrencia, diaAncla) {
  if (!dateStr) return null;
  if (RECURRENCIA_DIAS[recurrencia]) return addDays(dateStr, RECURRENCIA_DIAS[recurrencia]);
  return addMonths(dateStr, RECURRENCIA_MESES[recurrencia]||1, diaAncla);
}

function esc(v) {
  return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function catIcon(cat) {
  return {'Salario':'💼','Freelance':'💻','Honorarios':'🧾','Arriendo ingreso':'🏠','Dividendos':'📊','Bono':'🎁',
    'Alimentación':'🍽️','Mercado':'🛒','Transporte':'🚗','Salud':'💊','Educación':'📚','Entretenimiento':'🎬',
    'Ropa':'👕','Hogar':'🏠','Tecnología':'📱','Deporte':'⚽','Mascotas':'🐾','Arriendo gasto':'🔑',
    'Energía':'⚡','Agua':'💧','Gas':'🔥','Internet':'📡','Teléfono':'📞','TV/Streaming':'📺',
    'Celular':'📱','Suscripción':'🔄','Impuesto':'🏛️','Cuota':'💳','Préstamo':'🤝','Abono crédito':'💳',
    'Acciones':'📈','Fondos':'📊','CDT':'🏦','Cripto':'₿','Finca raíz':'🏢'}[cat]||'💸';
}
// Acepta "1.500.000", "1,500,000", "1500000", "1.500.000,50" y "1,5"
function parseMoney(str) {
  if (typeof str==='number') return str;
  if (!str) return 0;
  let s=String(str).replace(/[^0-9.,-]/g,'');
  const lastDot=s.lastIndexOf('.'), lastComma=s.lastIndexOf(',');
  if (lastDot>=0&&lastComma>=0) {
    const dec=lastDot>lastComma?'.':',';
    s=s.split(dec==='.'?',':'.').join('');
    s=s.replace(dec,'.');
  } else {
    const sep=lastDot>=0?'.':lastComma>=0?',':null;
    if (sep) {
      const parts=s.split(sep);
      const miles=parts.length>2||(parts.length===2&&parts[1].length===3&&parts[0].length>0&&parts[0]!=='0'&&parts[0]!=='-0');
      s=miles?parts.join(''):parts.join('.');
    }
  }
  return parseFloat(s)||0;
}
function num(v) { return (v===''||v==null)?null:(typeof v==='number'?v:parseMoney(v)); }

// ── MATEMÁTICA DE CRÉDITOS ─────────────────────────────────────
// Tasa efectiva anual → mensual equivalente: (1+EA)^(1/12) − 1
function tasaMensualDesdeEA(ea) { return (Math.pow(1+ea/100,1/12)-1)*100; }
function pmt(saldo, r, n) {
  if (n<=0) return 0;
  if (!r) return saldo/n;
  return saldo*r*Math.pow(1+r,n)/(Math.pow(1+r,n)-1);
}
// Plan de pagos desde el saldo actual con una cuota fija (sin seguro). infinito=true si la cuota no cubre el interés.
function planPagos(saldo, r, cuota, desde, dia) {
  const filas=[]; let s=saldo, fecha=desde;
  if (cuota<=s*r+0.005 && s>0) return { filas, infinito:true, interes:Infinity };
  let interes=0;
  while (s>0.5 && filas.length<1200) {
    const im=s*r;
    let cap=Math.min(s, cuota-im);
    // Residuos de redondeo de pocos pesos se suman a esta cuota en vez de crear una cuota extra
    if (s-cap<Math.max(1,cuota*0.01)) cap=s;
    s-=cap; interes+=im;
    filas.push({ n:filas.length+1, fecha, cuota:im+cap, interes:im, capital:cap, saldo:Math.max(0,s) });
    fecha=fecha?addMonths(fecha,1,dia):null;
  }
  return { filas, infinito:false, interes };
}
function saldoTeorico(monto, r, n, pagadas) {
  const c=pmt(monto,r,n); let s=monto;
  for (let i=0;i<pagadas&&s>0;i++) s=Math.max(0,s-(c-s*r));
  return s;
}

function creditInfo(c) {
  const monto=num(c.monto_total)||0, r=(num(c.tasa_interes)||0)/100;
  const nTot=parseInt(c.cuotas_totales)||0, pagadas=parseInt(c.cuotas_pagadas)||0;
  const seguro=num(c.seguro)||0;
  let cuota=num(c.valor_cuota);
  if (!cuota && nTot>0) cuota=pmt(monto,r,nTot);
  cuota=cuota||0;
  let saldo=num(c.saldo_pendiente);
  if (saldo==null) saldo=nTot>0?saldoTeorico(monto,r,nTot,pagadas):monto;
  const conPlan=cuota>0;
  const dia=parseInt(c.dia_pago)||diaDe(c.fecha_proximo_pago);
  const plan=conPlan&&saldo>0?planPagos(saldo,r,cuota,c.fecha_proximo_pago,dia):{filas:[],infinito:false,interes:0};
  const restantes=plan.filas.length;
  const fin=restantes&&c.fecha_proximo_pago?plan.filas[restantes-1].fecha:null;
  const interesSig=saldo*r, capitalSig=Math.max(0,Math.min(saldo,cuota-interesSig));
  const pct=monto>0?Math.max(0,Math.min(100,Math.round((monto-saldo)/monto*100))):0;
  const meDeben=c.direccion==='Me deben';
  const esPersona=c.tipo_credito==='Persona';
  return { monto, r, nTot, pagadas, seguro, cuota, saldo, conPlan, dia, plan, restantes, fin, interesSig, capitalSig, pct, meDeben, esPersona };
}

// ── PANEL DE INICIO ────────────────────────────────────────────
function renderDashboard() {
  const el=document.getElementById('view-dashboard');
  const ym=monthKey(navMonth);
  const ingMes=DB.ingresos.filter(r=>(r.fecha||'').startsWith(ym));
  const gasMes=DB.gastos.filter(r=>(r.fecha||'').startsWith(ym));
  const totalIng=sum(ingMes,'monto'), totalGas=sum(gasMes,'monto'), balance=totalIng-totalGas;
  const prev=new Date(navMonth.getFullYear(),navMonth.getMonth()-1,1), prevYm=monthKey(prev);
  const prevBal=sum(DB.ingresos.filter(r=>(r.fecha||'').startsWith(prevYm)),'monto')
               -sum(DB.gastos.filter(r=>(r.fecha||'').startsWith(prevYm)),'monto');
  const diff=balance-prevBal;
  const alerts=getAlerts(DIAS_AVISO);
  const recent=[...DB.ingresos.map(r=>({...r,tipo:'inc'})),...DB.gastos.map(r=>({...r,tipo:'exp'}))]
    .filter(r=>r.fecha).sort((a,b)=>b.fecha.localeCompare(a.fecha)).slice(0,6);
  const hasData=DB.ingresos.length||DB.gastos.length;
  const deuda=DB.creditos.filter(c=>c.direccion!=='Me deben').reduce((a,c)=>a+creditInfo(c).saldo,0);
  const cx=resumenCaja();

  el.innerHTML=`
    <div class="page-header">
      <div><div class="page-title">Inicio</div><div class="page-sub">Tu panorama financiero</div></div>
    </div>
    <div class="month-nav">
      <button class="month-btn" onclick="changeMonth(-1)"><i data-lucide="chevron-left"></i></button>
      <div class="month-label">${monthLabel(navMonth)}</div>
      <button class="month-btn" onclick="changeMonth(1)"><i data-lucide="chevron-right"></i></button>
    </div>
    <div class="hero-card">
      <div class="hero-eyebrow">Balance del mes</div>
      <div class="hero-amount ${balance>=0?'pos':'neg'}">${fmt(balance)}</div>
      <div class="hero-trend ${diff>=0?'up':'down'}">${diff>=0?'↑':'↓'} ${fmt(Math.abs(diff))} vs mes anterior</div>
      <div class="hero-row">
        <div class="hero-stat"><div class="hero-stat-label">Ingresos</div><div class="hero-stat-val inc">${fmt(totalIng)}</div></div>
        <div class="hero-stat" style="padding-left:20px;border-left:1px solid rgba(255,255,255,0.1)">
          <div class="hero-stat-label">Gastos</div><div class="hero-stat-val exp">${fmt(totalGas)}</div>
        </div>
      </div>
    </div>
    <div class="cash-card">
      <div class="cash-col"><div class="cash-l">Disponible hoy</div><div class="cash-v ${cx.disponible>=0?'pos':'neg'}">${fmt(cx.disponible)}</div></div>
      <div class="cash-op">−</div>
      <div class="cash-col"><div class="cash-l">Por pagar este mes</div><div class="cash-v neg">${fmt(cx.porPagar)}</div></div>
      <div class="cash-op">=</div>
      <div class="cash-col"><div class="cash-l">Te quedaría</div><div class="cash-v ${cx.quedaria>=0?'pos':'neg'}">${fmt(cx.quedaria)}</div></div>
      <div class="cash-foot">Disponible = todos tus ingresos menos todos tus gastos registrados hasta hoy${cx.porCobrar?` · te deben ${fmt(cx.porCobrar)} este mes`:''}</div>
    </div>
    <div class="stats-row">
      <div class="stat-card"><div class="stat-icon green">🏦</div><div class="stat-label">Ahorros</div><div class="stat-value green">${fmt(sum(DB.ahorros,'monto'))}</div></div>
      <div class="stat-card"><div class="stat-icon blue">📈</div><div class="stat-label">Inversión</div><div class="stat-value blue">${fmt(sum(DB.inversiones,'monto_actual'))}</div></div>
      <div class="stat-card"><div class="stat-icon red">💳</div><div class="stat-label">Deuda</div><div class="stat-value red">${fmt(deuda)}</div></div>
    </div>
    ${alerts.map(alertHTML).join('')}
    ${DB_API.enabled?'<div id="ai-card" class="ai-card"></div>':''}
    ${hasData?`
      <div class="charts-grid">
        <div class="chart-card"><div class="chart-title">Ingresos vs Gastos</div><canvas id="ch-bars"></canvas></div>
        <div class="chart-card"><div class="chart-title">Gastos del mes por categoría</div><canvas id="ch-donut"></canvas></div>
      </div>`:''}
    <div class="section-title">Últimas transacciones<span class="section-link" onclick="navigate('movimientos')">Ver todas →</span></div>
    ${recent.length
      ?`<div class="tx-list">${recent.map(r=>txItem(r,r.tipo)).join('')}</div>`
      :emptyState('📋','Sin movimientos aún','Registra tu primer ingreso o gasto.','Registrar','openTypePicker()')}
  `;
  if(hasData) setTimeout(()=>{drawBars();drawDonut();},50);
  pintarResumen();
}

// ── RESUMEN SEMANAL CON IA (DeepSeek vía la función "resumen-semanal" de Supabase) ──
let resumenIA=JSON.parse(localStorage.getItem('resumen-ia')||'null'), resumenCargando=false, resumenError='';
function mdSimple(t){
  const lineas=esc(t).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>').split(/\n+/).map(l=>l.trim()).filter(Boolean);
  let html='',enLista=false;
  for(const l of lineas){
    const m=l.match(/^(?:[-*•]|\d+\.)\s+(.*)$/);
    if(m){if(!enLista){html+='<ul>';enLista=true;}html+=`<li>${m[1]}</li>`;}
    else{if(enLista){html+='</ul>';enLista=false;}html+=`<p>${l.replace(/^#+\s*/,'')}</p>`;}
  }
  return html+(enLista?'</ul>':'');
}
function pintarResumen(){
  const el=document.getElementById('ai-card'); if(!el)return;
  const r=resumenIA;
  el.innerHTML=`
    <div class="ai-head">
      <div><div class="ai-title">🤖 Resumen semanal</div>
        <div class="ai-sub">${r?`Semana del ${fmtDateShort(r.desde)} al ${fmtDate(r.hasta)}`:'Análisis de tus gastos con IA'}</div></div>
      <button class="btn btn-gray btn-sm" onclick="generarResumen(true)" ${resumenCargando?'disabled':''}><i data-lucide="refresh-cw"></i>${resumenCargando?' Analizando…':''}</button>
    </div>
    ${resumenError?`<div class="ai-err">${esc(resumenError)}</div>`:''}
    ${r?`<div class="ai-body">${mdSimple(r.texto)}</div>`
      :(!resumenCargando&&!resumenError?'<div class="ai-sub">Pulsa el botón para generar el primer resumen. Después se genera solo cada semana.</div>':'')}`;
  lucide.createIcons();
}
async function cargarResumen(){
  if(!DB_API.enabled||!navigator.onLine)return;
  const {data,error}=await DB_API.client.from('resumenes').select('id,desde,hasta,texto,creado').order('creado',{ascending:false}).limit(1);
  if(error)return;
  resumenIA=data[0]||null;
  localStorage.setItem('resumen-ia',JSON.stringify(resumenIA));
  pintarResumen();
  // Automático: uno por semana, al abrir la app, si hay gastos registrados
  const hoy=hoyLocal();
  const viejo=!resumenIA||daysUntil(resumenIA.hasta)<=-7;
  if(viejo&&DB.gastos.length&&localStorage.getItem('resumen-intento')!==hoy){
    localStorage.setItem('resumen-intento',hoy);
    generarResumen(false);
  }
}
async function generarResumen(manual){
  if(resumenCargando)return;
  if(!navigator.onLine){toast('Sin conexión','err');return;}
  resumenCargando=true;resumenError='';pintarResumen();
  try{
    await DB_API.sync();
    const {data,error}=await DB_API.client.functions.invoke('resumen-semanal',{body:{hasta:hoyLocal()}});
    if(error){
      let msg=error.message;
      try{const j=await error.context.json();if(j.error)msg=j.error;}catch(e){}
      throw new Error(msg);
    }
    if(data?.error)throw new Error(data.error);
    resumenIA=data;localStorage.setItem('resumen-ia',JSON.stringify(data));
    if(manual)toast('🤖 Resumen listo');
  }catch(e){resumenError='No se pudo generar el resumen: '+(e.message||e);}
  finally{resumenCargando=false;pintarResumen();}
}

// Caja: lo que tienes hoy y lo que falta pagar hasta fin de mes (pagos fijos y cuotas aún no pagados)
function resumenCaja(){
  const hoy=hoyLocal(), finMes=isoLocal(new Date(new Date().getFullYear(),new Date().getMonth()+1,0));
  const disponible=sum(DB.ingresos.filter(r=>r.fecha&&r.fecha<=hoy),'monto')-sum(DB.gastos.filter(r=>r.fecha&&r.fecha<=hoy),'monto');
  let porPagar=0, porCobrar=0;
  DB.pagos_programados.forEach(p=>{
    if(p.pagado==='Si'||!p.fecha_pago)return;
    let f=p.fecha_pago, veces=parseInt(p.veces_pagadas)||0, guard=0;
    // cuenta también las repeticiones que caen dentro del mes (p. ej. mercado quincenal)
    while(f&&f<=finMes&&guard++<40){
      if(p.duracion==='Hasta una fecha'&&p.fecha_fin&&f>p.fecha_fin)break;
      if(p.duracion==='Un número de pagos'&&parseInt(p.veces_total)&&veces>=parseInt(p.veces_total))break;
      porPagar+=parseFloat(p.monto)||0; veces++;
      if(p.recurrencia==='Única vez'||!p.recurrencia)break;
      f=siguienteFecha(f,p.recurrencia,p.dia_ancla||diaDe(p.fecha_pago));
    }
  });
  DB.creditos.forEach(c=>{
    const ci=creditInfo(c);
    if(ci.saldo<=0||!c.fecha_proximo_pago||c.fecha_proximo_pago>finMes)return;
    const v=ci.conPlan?Math.min(ci.cuota,ci.saldo+ci.interesSig)+ci.seguro:ci.saldo;
    if(ci.meDeben)porCobrar+=v; else porPagar+=v;
  });
  return {disponible,porPagar,porCobrar,quedaria:disponible-porPagar};
}

function changeMonth(d){
  navMonth=new Date(navMonth.getFullYear(),navMonth.getMonth()+d,1);
  render(currentView);
}

// ── AVISOS ─────────────────────────────────────────────────────
// Un aviso se queda hasta que pagues o pulses "Olvidar" (que oculta solo esa fecha; la siguiente vuelve a avisar).
function getAlerts(days){
  const alerts=[];
  DB.creditos.forEach(c=>{
    const ci=creditInfo(c);
    if(!c.fecha_proximo_pago||ci.saldo<=0||c.olvidado===c.fecha_proximo_pago)return;
    const d=daysUntil(c.fecha_proximo_pago);
    if(d===null||d>days)return;
    const monto=ci.conPlan?Math.min(ci.cuota,ci.saldo+ci.interesSig)+ci.seguro:ci.saldo;
    alerts.push({d,cls:d<=2?'red':'orange',icon:d<0?'🚨':ci.meDeben?'🤝':'⏰',
      title:`${ci.meDeben?'Cobrar a':'Cuota'} ${ci.esPersona&&c.entidad?c.entidad:c.nombre||'crédito'} — ${fmt(monto)}`,
      sub:diasTexto(d,c.fecha_proximo_pago),
      action:ci.meDeben?'Recibí':'Pagar',onclick:`openPagoCredito('${c.id}')`,
      forget:`olvidarAviso('creditos','${c.id}')`});
  });
  DB.pagos_programados.forEach(p=>{
    if(p.pagado==='Si'||!p.fecha_pago||p.olvidado===p.fecha_pago)return;
    const d=daysUntil(p.fecha_pago);
    if(d===null||d>days)return;
    alerts.push({d,cls:d<=2?'red':'orange',icon:d<0?'🚨':'📅',
      title:`${p.descripcion||'Pago'} — ${p.tipo_monto==='Variable'?'≈ ':''}${fmt(p.monto)}`,
      sub:diasTexto(d,p.fecha_pago),
      action:'Pagar',onclick:`openPagoProgramado('${p.id}')`,
      forget:`olvidarAviso('pagos_programados','${p.id}')`});
  });
  return alerts.sort((a,b)=>a.d-b.d);
}
function diasTexto(d,fecha){
  if(d<0)return `Vencido hace ${-d} día${d===-1?'':'s'} · ${fmtDate(fecha)}`;
  if(d===0)return `Vence hoy · ${fmtDate(fecha)}`;
  if(d===1)return `Vence mañana · ${fmtDate(fecha)}`;
  return `Vence en ${d} días · ${fmtDate(fecha)}`;
}
function alertHTML(a){
  return `<div class="alert-banner ${a.cls}">
    <div class="alert-icon">${a.icon}</div>
    <div class="alert-text"><div class="alert-title">${esc(a.title)}</div><div class="alert-sub">${esc(a.sub)}</div></div>
    <div class="alert-actions">
      <button class="alert-btn ghost" onclick="${a.forget}" title="No volver a avisar de esta fecha">Olvidar</button>
      <button class="alert-btn ${a.cls}" onclick="${a.onclick}">${a.action}</button>
    </div>
  </div>`;
}
async function olvidarAviso(section,id){
  const r=DB[section].find(x=>x.id===id); if(!r)return;
  const fecha=section==='creditos'?r.fecha_proximo_pago:r.fecha_pago;
  await dbUpdate(section,id,{olvidado:fecha});
  toast('🔕 No te recordaré esta fecha');render(currentView);
}

// ── MOVIMIENTOS ────────────────────────────────────────────────
function renderMovimientos(){
  const el=document.getElementById('view-movimientos');
  const ym=monthKey(navMonth);
  let rows=movTab==='inc'?DB.ingresos.map(r=>({...r,tipo:'inc'}))
          :movTab==='exp'?DB.gastos.map(r=>({...r,tipo:'exp'}))
          :[...DB.ingresos.map(r=>({...r,tipo:'inc'})),...DB.gastos.map(r=>({...r,tipo:'exp'}))];
  rows=rows.filter(r=>(r.fecha||'').startsWith(ym)).sort((a,b)=>b.fecha.localeCompare(a.fecha));
  const totalInc=sum(DB.ingresos.filter(r=>(r.fecha||'').startsWith(ym)),'monto');
  const totalExp=sum(DB.gastos.filter(r=>(r.fecha||'').startsWith(ym)),'monto');

  el.innerHTML=`
    <div class="page-header">
      <div><div class="page-title">Movimientos</div><div class="page-sub">${rows.length} registros en el mes</div></div>
      <div class="page-header-right">
        <button class="btn btn-blue btn-sm" onclick="openSheet('ingresos')" title="Nuevo ingreso"><i data-lucide="plus"></i></button>
        <button class="btn btn-red btn-sm" onclick="openSheet('gastos')" title="Nuevo gasto"><i data-lucide="minus"></i></button>
      </div>
    </div>
    <div class="month-nav">
      <button class="month-btn" onclick="changeMonth(-1)"><i data-lucide="chevron-left"></i></button>
      <div class="month-label">${monthLabel(navMonth)}</div>
      <button class="month-btn" onclick="changeMonth(1)"><i data-lucide="chevron-right"></i></button>
    </div>
    <div class="filter-tabs">
      <button class="f-tab ${movTab==='all'?'active':''}" onclick="setMovTab('all')">Todos</button>
      <button class="f-tab ${movTab==='inc'?'active':''}" onclick="setMovTab('inc')">Ingresos</button>
      <button class="f-tab ${movTab==='exp'?'active':''}" onclick="setMovTab('exp')">Gastos</button>
    </div>
    <div style="display:flex;gap:14px;margin-bottom:14px;font-size:13px;">
      <span style="color:var(--green);font-weight:700">${fmt(totalInc)}</span>
      <span style="color:var(--text-3)">·</span>
      <span style="color:var(--red);font-weight:700">${fmt(totalExp)}</span>
    </div>
    ${rows.length
      ?`<div class="tx-list">${rows.map(r=>txItem(r,r.tipo,true)).join('')}</div>`
      :emptyState('🔄','Sin movimientos este mes','Registra ingresos y gastos aquí.','Registrar','openTypePicker()')}
  `;
}

function setMovTab(tab){movTab=tab;render('movimientos');}

function txItem(r, tipo, showActions=false){
  const isInc=tipo==='inc', section=isInc?'ingresos':'gastos';
  const btns=showActions?`
    <div class="tx-btns">
      <button class="tx-btn edit" onclick="editRow('${section}','${r.id}')"><i data-lucide="pencil"></i></button>
      <button class="tx-btn" onclick="deleteRow('${section}','${r.id}')"><i data-lucide="trash-2"></i></button>
    </div>`:'';
  return `<div class="tx-item">
    <div class="tx-ico ${tipo}">${catIcon(r.categoria)}</div>
    <div class="tx-info">
      <div class="tx-name">${esc(r.descripcion||r.categoria||(isInc?'Ingreso':'Gasto'))}</div>
      <div class="tx-meta">${esc(r.categoria||'—')} · ${fmtDateShort(r.fecha)}</div>
    </div>
    ${btns}
    <div class="tx-amount ${tipo}">${isInc?'+':'-'}${fmt(r.monto)}</div>
  </div>`;
}

// ── CRÉDITOS Y PRÉSTAMOS ───────────────────────────────────────
function renderCreditos(){
  const el=document.getElementById('view-creditos');
  const saldados=DB.creditos.filter(c=>creditInfo(c).saldo<=0);
  const vivos=DB.creditos.filter(c=>creditInfo(c).saldo>0);
  const debo=vivos.filter(c=>c.direccion!=='Me deben');
  const meDeben=vivos.filter(c=>c.direccion==='Me deben');
  const totalDeuda=debo.reduce((a,c)=>a+creditInfo(c).saldo,0);
  const totalCobrar=meDeben.reduce((a,c)=>a+creditInfo(c).saldo,0);
  el.innerHTML=`
    <div class="page-header">
      <div><div class="page-title">Créditos</div>
        <div class="page-sub">Debo: <strong style="color:var(--red)">${fmt(totalDeuda)}</strong>${meDeben.length?` · Me deben: <strong style="color:var(--green)">${fmt(totalCobrar)}</strong>`:''}</div>
      </div>
      <button class="btn btn-blue btn-sm" onclick="openSheet('creditos')"><i data-lucide="plus"></i></button>
    </div>
    ${DB.creditos.length?`
      ${debo.length?`<div class="credit-list">${debo.map(creditCard).join('')}</div>`:''}
      ${meDeben.length?`<div class="section-title mt-20">🤝 Me deben</div><div class="credit-list">${meDeben.map(creditCard).join('')}</div>`:''}
      ${!vivos.length?'<div class="amort-footer">🎉 No tienes créditos con saldo pendiente.</div>':''}
      ${saldados.length?`<details class="pagados-box mt-20"><summary>✅ Créditos pagados (${saldados.length})</summary>
        <div class="credit-list">${saldados.map(creditCard).join('')}</div></details>`:''}`
      :emptyState('💳','Sin créditos ni préstamos','Agrega créditos de bancos o préstamos\ncon amigos y familia.','Agregar',"openSheet('creditos')")}
  `;
}

function creditCard(c){
  const ci=creditInfo(c);
  const {monto,saldo,cuota,seguro,pct,meDeben,esPersona}=ci;
  const color=pct>=70?'var(--green)':pct>=35?'var(--orange)':'var(--red)';
  const d=daysUntil(c.fecha_proximo_pago);
  const nextCls=d!==null&&saldo>0?(d<=2?'urgent':d<=10?'warn':''):'';
  const nextLabel=d!==null&&saldo>0?(d<0?'¡Vencida!':d===0?'Hoy':`en ${d}d`):'';
  const titulo=c.entidad||(esPersona?'Persona':'Entidad');
  const tipoTxt=esPersona?(meDeben?'Me debe':'Le debo'):'Banco';
  const tasaTxt=ci.r?(c.tasa_tipo==='E.A.'?`${esc(c.tasa_ingresada)}% EA`:`${+(ci.r*100).toFixed(3)}% mes`):'0%';

  return `<div class="credit-card">
    <div class="cc-header">
      <div><div class="cc-bank">${esc(titulo)} · ${tipoTxt}</div><div class="cc-name">${esc(c.nombre||'Crédito')}</div></div>
      <div class="cc-emoji">${esPersona?'🤝':'💳'}</div>
    </div>
    <div class="cc-progress-labels">
      <span>${meDeben?'Recibido':'Pagado'} ${fmt(Math.max(0,monto-saldo))}</span>
      <span style="font-weight:700">${pct}%</span>
      <span>Saldo ${fmt(saldo)}</span>
    </div>
    <div class="cc-bar"><div class="cc-fill" style="width:${pct}%;background:${color}"></div></div>

    <div class="cc-stats">
      <div class="cc-stat"><div class="cc-stat-l">Cuota</div><div class="cc-stat-v">${cuota?fmt(cuota+seguro):'Libre'}</div></div>
      <div class="cc-stat"><div class="cc-stat-l">Cuotas</div><div class="cc-stat-v">${ci.nTot?`${ci.pagadas}/${ci.nTot}`:(ci.pagadas||'—')}</div></div>
      <div class="cc-stat"><div class="cc-stat-l">Tasa</div><div class="cc-stat-v">${tasaTxt}</div></div>
    </div>

    ${saldo>0&&cuota>0&&!ci.plan.infinito?`
    <div class="amort-box">
      <div class="amort-title">Próxima cuota</div>
      <div class="amort-row">
        <div class="amort-item"><div class="amort-label">Interés</div><div class="amort-val red">${fmt(ci.interesSig)}</div></div>
        <div class="amort-sep">+</div>
        <div class="amort-item"><div class="amort-label">Capital</div><div class="amort-val green">${fmt(ci.capitalSig)}</div></div>
        ${seguro?`<div class="amort-sep">+</div><div class="amort-item"><div class="amort-label">Seguro</div><div class="amort-val">${fmt(seguro)}</div></div>`:''}
        <div class="amort-sep">=</div>
        <div class="amort-item"><div class="amort-label">Total</div><div class="amort-val blue">${fmt(ci.interesSig+ci.capitalSig+seguro)}</div></div>
      </div>
      <div class="amort-footer">Quedan <strong>${ci.restantes}</strong> cuotas · intereses por pagar ${fmt(ci.plan.interes)}</div>
    </div>`:''}
    ${ci.plan.infinito?`<div class="amort-box"><div class="amort-footer" style="color:var(--red)">⚠️ La cuota no alcanza a cubrir el interés: la deuda nunca termina. Revisa la tasa o la cuota.</div></div>`:''}

    ${c.fecha_inicio||c.fecha_proximo_pago?`
    <div class="credit-timeline">
      <div class="ct-labels">
        <span>${c.fecha_inicio?`📅 Inicio<br><strong>${fmtDate(c.fecha_inicio)}</strong>`:'&nbsp;'}</span>
        <span style="text-align:center">${c.fecha_proximo_pago&&saldo>0?`🔔 ${meDeben?'Cobro':'Próx. pago'}<br><strong>${fmtDate(c.fecha_proximo_pago)}</strong>${nextLabel?`<br><span class="${nextCls}">${nextLabel}</span>`:''}`:''}</span>
        <span style="text-align:right">${ci.fin&&saldo>0?`🏁 Terminas<br><strong>${fmtDate(ci.fin)}</strong>`:'&nbsp;'}</span>
      </div>
      <div class="ct-bar"><div class="ct-fill" style="width:${pct}%;background:${color}">
        ${pct>10?`<span class="ct-pct">${pct}%</span>`:''}
      </div>${pct<=10?`<span class="ct-pct-out">${pct}%</span>`:''}</div>
    </div>`:''}

    <div class="cc-actions">
      <button class="btn btn-gray btn-sm" onclick="editRow('creditos','${c.id}')" title="Editar"><i data-lucide="pencil"></i></button>
      <button class="btn btn-red btn-sm" onclick="deleteRow('creditos','${c.id}')" title="Eliminar"><i data-lucide="trash-2"></i></button>
      <button class="btn btn-gray btn-sm" onclick="openTablaCredito('${c.id}')" title="Plan de pagos e historial"><i data-lucide="table-2"></i></button>
      ${saldo>0?`
        <button class="btn btn-gray btn-sm" onclick="openAbono('${c.id}')"><i data-lucide="calculator"></i> Abonar</button>
        <button class="btn btn-green btn-sm" onclick="openPagoCredito('${c.id}')"><i data-lucide="check-circle-2"></i> ${meDeben?'Recibí':'Pagar'}</button>`
        :'<span class="badge badge-green" style="padding:6px 12px">✅ Saldado</span>'}
    </div>
  </div>`;
}

// Formulario de crédito / préstamo
function renderCreditoForm(row){
  const v=f=>esc(row?(row[f]??''):'');
  const tipoSel=row?(row.tipo_credito==='Persona'?(row.direccion==='Me deben'?'me':'debo'):'banco'):'banco';
  const tasaIng=row?(row.tasa_ingresada??row.tasa_interes??''):'';
  document.getElementById('sheet-body').innerHTML=`
    <div class="sheet-title">${row?'✏️ Editar crédito':'💳 Nuevo crédito o préstamo'}</div>
    <div class="sheet-sub">La cuota, el próximo pago y la fecha final se calculan solos</div>
    <form id="sh-form" onsubmit="saveFormCredito(event)" oninput="recalcCredito()">
      <div class="form-group"><label class="form-label">Tipo</label>
        <select id="cr-tipo" class="form-control" onchange="recalcCredito()">
          <option value="banco"${tipoSel==='banco'?' selected':''}>Crédito con banco o entidad</option>
          <option value="debo"${tipoSel==='debo'?' selected':''}>Préstamo de una persona (yo le debo)</option>
          <option value="me"${tipoSel==='me'?' selected':''}>Le presté a alguien (me debe)</option>
        </select></div>
      <div class="form-row">
        <div class="form-group"><label class="form-label">Descripción</label>
          <input type="text" name="nombre" class="form-control" value="${v('nombre')}" placeholder="Libre inversión" required></div>
        <div class="form-group"><label class="form-label" id="lbl-entidad">Banco</label>
          <input type="text" name="entidad" class="form-control" value="${v('entidad')}" placeholder="Bancolombia" required></div>
      </div>
      <div class="calc-box">
        <div class="calc-title">📐 Condiciones</div>
        <div class="form-group"><label class="form-label">Monto prestado</label>
          <input type="text" inputmode="decimal" name="monto_total" id="cr-monto" class="form-control amount" value="${v('monto_total')}" placeholder="0" required></div>
        <div class="form-row">
          <div class="form-group"><label class="form-label">Tasa de interés (%)</label>
            <input type="text" inputmode="decimal" id="cr-tasa" class="form-control" value="${esc(tasaIng)}" placeholder="0"></div>
          <div class="form-group"><label class="form-label">La tasa es</label>
            <select id="cr-tasa-tipo" class="form-control" onchange="recalcCredito()">
              <option value="Mensual"${row?.tasa_tipo!=='E.A.'?' selected':''}>Mensual (M.V.)</option>
              <option value="E.A."${row?.tasa_tipo==='E.A.'?' selected':''}>Efectiva anual (E.A.)</option>
            </select></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label class="form-label">Número de cuotas</label>
            <input type="text" inputmode="numeric" id="cr-cuotas" class="form-control" value="${v('cuotas_totales')}" placeholder="0 = sin cuotas"></div>
          <div class="form-group"><label class="form-label">Cuotas ya pagadas</label>
            <input type="text" inputmode="numeric" id="cr-pagadas" class="form-control" value="${v('cuotas_pagadas')||'0'}" placeholder="0"></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label class="form-label">Fecha desembolso</label>
            <input type="date" id="cr-inicio" class="form-control" value="${v('fecha_inicio')}"></div>
          <div class="form-group"><label class="form-label">Próximo pago</label>
            <input type="date" id="cr-prox" class="form-control" value="${v('fecha_proximo_pago')}"${row?' data-touched="1"':''}></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label class="form-label">Seguro / manejo al mes</label>
            <input type="text" inputmode="decimal" id="cr-seguro" class="form-control" value="${v('seguro')}" placeholder="0"></div>
          <div class="form-group"><label class="form-label">Cuota sin seguro</label>
            <input type="text" inputmode="decimal" id="cr-cuota" class="form-control" value="${v('valor_cuota')}" placeholder="auto"></div>
        </div>
        <div class="form-group"><label class="form-label">Saldo actual (si lo sabes por el extracto)</label>
          <input type="text" inputmode="decimal" id="cr-saldo" class="form-control" value="${v('saldo_pendiente')}" placeholder="auto"></div>
        <div id="calc-result" class="calc-result hidden"></div>
      </div>
      ${row?'':`<label class="check-row"><input type="checkbox" id="cr-mov"> <span id="cr-mov-txt">Registrar el dinero recibido como ingreso (si te lo consignaron)</span></label>`}
      <div class="form-actions">
        <button type="button" class="btn btn-gray" onclick="closeSheet()">Cancelar</button>
        <button type="submit" class="btn btn-blue">${row?'Guardar':'Guardar crédito'}</button>
      </div>
    </form>`;
  const fi=document.getElementById('cr-inicio');
  if(!fi.value)fi.value=hoyLocal();
  document.getElementById('cr-prox').addEventListener('input',e=>{e.target.dataset.touched='1';});
  recalcCredito();
}

function leerCreditoForm(){
  const g=id=>document.getElementById(id);
  const tasaIng=parseMoney(g('cr-tasa').value);
  const tasaTipo=g('cr-tasa-tipo').value;
  const tasaMes=tasaTipo==='E.A.'?tasaMensualDesdeEA(tasaIng):tasaIng;
  return {
    tipo:g('cr-tipo').value, monto:parseMoney(g('cr-monto').value), tasaIng, tasaTipo, tasaMes,
    cuotas:parseInt(g('cr-cuotas').value)||0, pagadas:parseInt(g('cr-pagadas').value)||0,
    inicio:g('cr-inicio').value, prox:g('cr-prox').value,
    seguro:parseMoney(g('cr-seguro').value), cuotaManual:num(g('cr-cuota').value), saldoManual:num(g('cr-saldo').value)
  };
}

function recalcCredito(){
  const g=id=>document.getElementById(id);
  if(!g('cr-tipo'))return;
  const x=leerCreditoForm();
  g('lbl-entidad').textContent=x.tipo==='banco'?'Banco':'Persona';
  if(g('cr-mov-txt'))g('cr-mov-txt').textContent=x.tipo==='me'?'Registrar el dinero que prestaste como gasto':'Registrar el dinero recibido como ingreso (si te lo consignaron)';
  g('sh-form').entidad.placeholder=x.tipo==='banco'?'Bancolombia':'Nombre';
  // Próximo pago automático hasta que el usuario lo cambie a mano
  if(x.inicio&&!g('cr-prox').dataset.touched&&x.cuotas>0) g('cr-prox').value=addMonths(x.inicio,x.pagadas+1);
  const r=x.tasaMes/100;
  const cuotaAuto=x.cuotas>0?pmt(x.monto,r,x.cuotas):0;
  const saldoAuto=x.cuotas>0?saldoTeorico(x.monto,r,x.cuotas,x.pagadas):x.monto;
  g('cr-cuota').placeholder=cuotaAuto?`auto: ${Math.round(cuotaAuto)}`:'opcional';
  g('cr-saldo').placeholder=`auto: ${Math.round(saldoAuto)}`;
  const cuota=x.cuotaManual||cuotaAuto, saldo=x.saldoManual??saldoAuto;
  const res=g('calc-result');
  if(!x.monto){res.classList.add('hidden');return;}
  const prox=g('cr-prox').value;
  const plan=cuota>0?planPagos(saldo,r,cuota,prox||null,diaDe(prox)):null;
  const ult=plan&&!plan.infinito&&plan.filas.length?plan.filas[plan.filas.length-1]:null;
  res.classList.remove('hidden');
  res.innerHTML=`
    <div class="calc-preview">
      <div class="calc-prev-item"><div class="calc-prev-l">Cuota total</div><div class="calc-prev-v blue">${cuota?fmt(cuota+x.seguro):'Libre'}</div></div>
      <div class="calc-prev-item"><div class="calc-prev-l">Saldo hoy</div><div class="calc-prev-v">${fmt(saldo)}</div></div>
      <div class="calc-prev-item"><div class="calc-prev-l">Intereses que faltan</div><div class="calc-prev-v red">${plan?(plan.infinito?'∞':fmt(plan.interes)):'—'}</div></div>
      <div class="calc-prev-item"><div class="calc-prev-l">Terminas</div><div class="calc-prev-v">${ult&&ult.fecha?fmtDate(ult.fecha):'—'}</div></div>
    </div>
    ${x.tasaTipo==='E.A.'&&x.tasaIng?`<div class="amort-footer">${x.tasaIng}% E.A. equivale a ${x.tasaMes.toFixed(3)}% mensual</div>`:''}
    ${plan?.infinito?`<div class="amort-footer" style="color:var(--red)">⚠️ Esa cuota no cubre el interés mensual.</div>`:''}`;
}

async function saveFormCredito(e){
  e.preventDefault();
  const x=leerCreditoForm();
  const f=document.getElementById('sh-form');
  const r=x.tasaMes/100;
  const cuotaAuto=x.cuotas>0?pmt(x.monto,r,x.cuotas):0;
  const data={
    tipo_credito:x.tipo==='banco'?'Banco':'Persona',
    direccion:x.tipo==='me'?'Me deben':'Debo',
    nombre:f.nombre.value.trim(), entidad:f.entidad.value.trim(),
    monto_total:x.monto, tasa_ingresada:x.tasaIng, tasa_tipo:x.tasaTipo, tasa_interes:+x.tasaMes.toFixed(6),
    cuotas_totales:x.cuotas, cuotas_pagadas:x.pagadas,
    fecha_inicio:x.inicio||null, fecha_proximo_pago:x.prox||null, dia_pago:diaDe(x.prox),
    seguro:x.seguro||0,
    valor_cuota:Math.round(x.cuotaManual||cuotaAuto)||0,
    saldo_pendiente:Math.round(x.saldoManual??(x.cuotas>0?saldoTeorico(x.monto,r,x.cuotas,x.pagadas):x.monto)),
  };
  const old=editId?DB.creditos.find(c=>c.id===editId):null;
  if(old&&old.fecha_proximo_pago!==data.fecha_proximo_pago)data.olvidado=null;
  if(editId){await dbUpdate('creditos',editId,data);toast('✅ Crédito actualizado');}
  else{
    const id=DB_API.uuid();
    await DB_API.put('creditos',{...data,id,historial:[]});
    if(document.getElementById('cr-mov')?.checked&&x.monto>0){
      const meDeben=data.direccion==='Me deben';
      await DB_API.put(meDeben?'gastos':'ingresos',{fecha:data.fecha_inicio||hoyLocal(),
        descripcion:`${meDeben?'Préstamo a':'Desembolso:'} ${data.entidad||data.nombre}`,monto:x.monto,categoria:'Préstamo',
        ...(meDeben?{forma_pago:'Transferencia'}:{fuente:data.entidad})});
    }
    DB=await DB_API.loadAllData();
    toast('✅ Crédito registrado');
  }
  closeSheet();render(currentView);
}

// Estado anterior de un crédito o pago fijo, para poder deshacer el último pago si se borra su gasto
const SNAP_CREDITO=['saldo_pendiente','cuotas_pagadas','fecha_proximo_pago','valor_cuota','cuotas_totales','olvidado'];
const SNAP_PAGO=['fecha_pago','veces_pagadas','pagado','ultimo_pago','monto','olvidado'];
function snap(r,keys){const o={};keys.forEach(k=>o[k]=r[k]??null);return o;}

// Pagar una cuota (o registrar un pago a un préstamo sin cuotas fijas)
function openPagoCredito(id){
  const c=DB.creditos.find(x=>x.id===id); if(!c)return;
  const ci=creditInfo(c);
  const sugerido=ci.conPlan?Math.round(Math.min(ci.cuota,ci.saldo+ci.interesSig)+ci.seguro):'';
  editId=id; editSection='creditos';
  document.getElementById('sheet-body').innerHTML=`
    <div class="sheet-title">${ci.meDeben?'🤝 Registrar pago recibido':'💳 Pagar cuota'}</div>
    <div class="sheet-sub">${esc(c.nombre||'')} · saldo ${fmt(ci.saldo)}</div>
    <form id="sh-form" onsubmit="savePagoCredito(event)">
      <div class="form-group"><label class="form-label">Valor ${ci.meDeben?'recibido':'pagado'}</label>
        <input type="text" inputmode="decimal" name="monto" class="form-control amount" value="${sugerido}" placeholder="0" required></div>
      <div class="form-row">
        <div class="form-group"><label class="form-label">Fecha</label>
          <input type="date" name="fecha" class="form-control" value="${hoyLocal()}" required></div>
        <div class="form-group"><label class="form-label">Forma de pago</label>
          <select name="forma_pago" class="form-control">${['Débito','Transferencia','Efectivo','Nequi/Daviplata','Crédito'].map(o=>`<option>${o}</option>`).join('')}</select></div>
      </div>
      <div class="amort-footer">Primero se cubre el interés del mes${ci.seguro?' y el seguro':''}; el resto baja el saldo. Queda registrado en ${ci.meDeben?'Ingresos':'Gastos'}.</div>
      <div class="form-actions">
        <button type="button" class="btn btn-gray" onclick="closeSheet()">Cancelar</button>
        <button type="submit" class="btn btn-green">Registrar</button>
      </div>
    </form>`;
  document.getElementById('overlay').classList.remove('hidden');
}

async function savePagoCredito(e){
  e.preventDefault();
  const f=e.target; f.querySelector('[type=submit]').disabled=true;
  const c=DB.creditos.find(x=>x.id===editId); if(!c)return closeSheet();
  const ci=creditInfo(c);
  const monto=parseMoney(f.monto.value), fecha=f.fecha.value||hoyLocal();
  const seguro=ci.conPlan?Math.min(ci.seguro,monto):0;
  const interes=Math.max(0,Math.min(ci.saldo*ci.r,monto-seguro));
  const capital=Math.max(0,Math.min(ci.saldo,monto-seguro-interes));
  const nuevoSaldo=Math.round(Math.max(0,ci.saldo-capital));
  const histId=DB_API.uuid();
  const changes={
    saldo_pendiente:nuevoSaldo,
    historial:[...(c.historial||[]),{id:histId,fecha,tipo:'cuota',monto,interes:Math.round(interes),capital:Math.round(capital),seguro,antes:snap(c,SNAP_CREDITO)}],
    olvidado:null,
  };
  if(ci.conPlan)changes.cuotas_pagadas=ci.pagadas+1;
  if(nuevoSaldo>0&&c.fecha_proximo_pago)changes.fecha_proximo_pago=addMonths(c.fecha_proximo_pago,1,ci.dia);
  await dbUpdate('creditos',c.id,changes);
  await dbPut(ci.meDeben?'ingresos':'gastos',{fecha,descripcion:`${ci.meDeben?'Pago de':'Cuota:'} ${c.nombre||c.entidad||'crédito'}`,
    monto,categoria:ci.meDeben?'Préstamo':(ci.esPersona?'Préstamo':'Cuota'),forma_pago:f.forma_pago.value,
    origen:{seccion:'creditos',id:c.id,hist:histId}});
  closeSheet();
  toast(nuevoSaldo>0?`✅ Registrado · Saldo: ${fmt(nuevoSaldo)}`:'🎉 ¡Crédito saldado!');
  render(currentView);
}

// Simulador de abono a capital: reducir plazo o reducir cuota
function openAbono(id){
  const c=DB.creditos.find(x=>x.id===id); if(!c)return;
  const ci=creditInfo(c);
  editId=id; editSection='creditos';
  document.getElementById('sheet-body').innerHTML=`
    <div class="sheet-title">🧮 Abono a capital</div>
    <div class="sheet-sub">${esc(c.nombre||'')} · saldo ${fmt(ci.saldo)}${ci.conPlan?` · cuota ${fmt(ci.cuota+ci.seguro)}`:''}</div>
    <form id="sh-form" onsubmit="saveAbono(event)" oninput="simularAbono()" onchange="simularAbono()">
      <div class="form-group"><label class="form-label">¿Cuánto quieres abonar?</label>
        <input type="text" inputmode="decimal" name="monto" class="form-control amount" placeholder="0" required></div>
      ${ci.conPlan?`
      <div class="form-group"><label class="form-label">El abono debe</label>
        <select name="modo" class="form-control">
          <option value="plazo">Reducir el plazo (misma cuota, terminas antes)</option>
          <option value="cuota">Reducir la cuota (mismo plazo, pagas menos al mes)</option>
        </select></div>`:''}
      <div class="form-group"><label class="form-label">Fecha</label>
        <input type="date" name="fecha" class="form-control" value="${hoyLocal()}"></div>
      <div id="sim-result"></div>
      <div class="form-actions">
        <button type="button" class="btn btn-gray" onclick="closeSheet()">Cerrar</button>
        <button type="submit" class="btn btn-blue">Aplicar abono</button>
      </div>
    </form>`;
  document.getElementById('overlay').classList.remove('hidden');
  simularAbono();
}

function calcAbono(c, abono){
  const ci=creditInfo(c);
  const A=Math.min(Math.max(0,abono),ci.saldo), S2=ci.saldo-A;
  const base=ci.plan;
  if(!ci.conPlan||base.infinito||!base.filas.length) return { ci, A, S2, base };
  const plazo=planPagos(S2,ci.r,ci.cuota,c.fecha_proximo_pago,ci.dia);
  const nuevaCuota=pmt(S2,ci.r,base.filas.length);
  const cuota=planPagos(S2,ci.r,nuevaCuota,c.fecha_proximo_pago,ci.dia);
  return { ci, A, S2, base, plazo, nuevaCuota, cuota };
}

function simularAbono(){
  const f=document.getElementById('sh-form'); if(!f||!document.getElementById('sim-result'))return;
  const c=DB.creditos.find(x=>x.id===editId); if(!c)return;
  const abono=parseMoney(f.monto.value);
  const s=calcAbono(c,abono);
  const out=document.getElementById('sim-result');
  if(!abono){out.innerHTML=s.ci.conPlan&&!s.base.infinito&&s.base.filas.length?`<div class="amort-footer">Hoy: ${s.base.filas.length} cuotas restantes, terminas ${s.ci.fin?fmtDate(s.ci.fin):'—'}, intereses por pagar ${fmt(s.base.interes)}.</div>`:'';return;}
  if(!s.plazo){out.innerHTML=`<div class="amort-footer">Nuevo saldo: <strong>${fmt(s.S2)}</strong>${abono>s.ci.saldo?' (el abono supera el saldo; se toma solo el saldo)':''}</div>`;return;}
  const finDe=p=>p.filas.length&&p.filas[p.filas.length-1].fecha?fmtDate(p.filas[p.filas.length-1].fecha):(p.filas.length?'—':'Hoy');
  const modo=f.modo?.value||'plazo';
  out.innerHTML=`
    <div class="sim-grid">
      <div class="sim-col"><div class="sim-h">Sin abono</div>
        <div>${s.base.filas.length} cuotas de ${fmt(s.ci.cuota+s.ci.seguro)}</div>
        <div>Terminas: <strong>${finDe(s.base)}</strong></div>
        <div>Intereses: <span class="red">${fmt(s.base.interes)}</span></div></div>
      <div class="sim-col ${modo==='plazo'?'sel':''}"><div class="sim-h">Reducir plazo</div>
        <div>${s.plazo.filas.length} cuotas de ${fmt(s.ci.cuota+s.ci.seguro)}</div>
        <div>Terminas: <strong>${finDe(s.plazo)}</strong></div>
        <div>Ahorras: <strong class="green">${fmt(s.base.interes-s.plazo.interes)}</strong></div>
        <div class="muted">${s.base.filas.length-s.plazo.filas.length} cuotas menos</div></div>
      <div class="sim-col ${modo==='cuota'?'sel':''}"><div class="sim-h">Reducir cuota</div>
        <div>${s.cuota.filas.length} cuotas de ${fmt(s.nuevaCuota+s.ci.seguro)}</div>
        <div>Terminas: <strong>${finDe(s.cuota)}</strong></div>
        <div>Ahorras: <strong class="green">${fmt(s.base.interes-s.cuota.interes)}</strong></div>
        <div class="muted">${fmt(s.ci.cuota-s.nuevaCuota)} menos al mes</div></div>
    </div>
    <div class="amort-footer">Al hacer el abono, dile al banco cuál de las dos opciones quieres: algunos lo aplican a la cuota si no lo pides.</div>`;
}

async function saveAbono(e){
  e.preventDefault();
  const f=e.target;
  const c=DB.creditos.find(x=>x.id===editId); if(!c)return closeSheet();
  const s=calcAbono(c,parseMoney(f.monto.value));
  if(!s.A){toast('Escribe el valor del abono','err');return;}
  if(!confirm(`¿Aplicar abono de ${fmt(s.A)}? Quedará registrado en ${s.ci.meDeben?'Ingresos':'Gastos'}.`))return;
  const fecha=f.fecha.value||hoyLocal();
  const modo=f.modo?.value||'plazo';
  const histId=DB_API.uuid();
  const changes={
    saldo_pendiente:Math.round(s.S2),
    historial:[...(c.historial||[]),{id:histId,fecha,tipo:'abono',modo,monto:s.A,capital:s.A,interes:0,antes:snap(c,SNAP_CREDITO)}],
  };
  if(s.plazo){
    if(modo==='cuota')changes.valor_cuota=Math.round(s.nuevaCuota);
    else changes.cuotas_totales=s.ci.pagadas+s.plazo.filas.length;
  }
  await dbUpdate('creditos',c.id,changes);
  await dbPut(s.ci.meDeben?'ingresos':'gastos',{fecha,descripcion:`Abono: ${c.nombre||c.entidad||'crédito'}`,
    monto:s.A,categoria:s.ci.meDeben?'Préstamo':'Abono crédito',forma_pago:'Transferencia',
    origen:{seccion:'creditos',id:c.id,hist:histId}});
  closeSheet();toast(`✅ Abono aplicado · Saldo: ${fmt(s.S2)}`);render(currentView);
}

// Plan de pagos completo + historial
function openTablaCredito(id){
  const c=DB.creditos.find(x=>x.id===id); if(!c)return;
  const ci=creditInfo(c);
  const hist=[...(c.historial||[])].sort((a,b)=>b.fecha.localeCompare(a.fecha));
  const ult=(c.historial||[])[(c.historial||[]).length-1], ultimoId=ult&&ult.antes?ult.id:null;
  document.getElementById('sheet-body').innerHTML=`
    <div class="sheet-title">📋 ${esc(c.nombre||'Crédito')}</div>
    <div class="sheet-sub">Saldo ${fmt(ci.saldo)}${ci.fin?` · terminas ${fmtDate(ci.fin)}`:''}</div>
    ${ci.plan.filas.length?`
    <div class="section-title">Plan de pagos</div>
    <div class="table-wrap"><table class="amort-table">
      <thead><tr><th>#</th><th>Fecha</th><th>Cuota</th><th>Interés</th><th>Capital</th><th>Saldo</th></tr></thead>
      <tbody>${ci.plan.filas.map(f=>`<tr><td>${ci.pagadas+f.n}</td><td>${f.fecha?fmtDateShort(f.fecha)+' '+f.fecha.slice(2,4):'—'}</td><td>${fmt(f.cuota+ci.seguro)}</td><td>${fmt(f.interes)}</td><td>${fmt(f.capital)}</td><td>${fmt(f.saldo)}</td></tr>`).join('')}</tbody>
    </table></div>`:'<div class="amort-footer">Sin cuotas fijas: registra los pagos cuando los hagas.</div>'}
    <div class="section-title mt-20">Historial</div>
    ${hist.length?`<div class="table-wrap"><table class="amort-table">
      <thead><tr><th>Fecha</th><th>Tipo</th><th>Valor</th><th>Interés</th><th>Capital</th><th></th></tr></thead>
      <tbody>${hist.map(h=>`<tr><td>${fmtDate(h.fecha)}</td><td>${h.tipo==='abono'?'Abono':'Cuota'}</td><td>${fmt(h.monto)}</td><td>${fmt(h.interes)}</td><td>${fmt(h.capital)}</td>
        <td>${ultimoId&&h.id===ultimoId?`<button class="btn btn-gray btn-sm" onclick="deshacerUltimoPago('creditos','${c.id}')">↩️ Deshacer</button>`:''}</td></tr>`).join('')}</tbody>
    </table></div>
    <div class="amort-footer">¿Marcaste una cuota como pagada por error? Pulsa "Deshacer" en la más reciente: se borra el gasto y el saldo, las cuotas y la fecha vuelven a como estaban.</div>`:'<div class="amort-footer">Todavía no hay pagos registrados aquí.</div>'}
    <div class="form-actions"><button type="button" class="btn btn-gray btn-full" onclick="closeSheet()">Cerrar</button></div>`;
  document.getElementById('overlay').classList.remove('hidden');
}

// ── PENDIENTES POR MES ─────────────────────────────────────────
// Todo lo que falta pagar (pagos fijos y cuotas de créditos), agrupado por mes. Lo vencido se suma al mes actual.
const MESES_PENDIENTES=6;
function pendientesPorMes(meses=MESES_PENDIENTES){
  const hoy=new Date(), mes0=monthKey(hoy);
  const fin=isoLocal(new Date(hoy.getFullYear(),hoy.getMonth()+meses,0));
  const items=[];
  DB.pagos_programados.forEach(p=>{
    if(p.pagado==='Si'||!p.fecha_pago)return;
    let f=p.fecha_pago, veces=parseInt(p.veces_pagadas)||0, guard=0;
    while(f&&f<=fin&&guard++<200){
      if(p.duracion==='Hasta una fecha'&&p.fecha_fin&&f>p.fecha_fin)break;
      if(p.duracion==='Un número de pagos'&&parseInt(p.veces_total)&&veces>=parseInt(p.veces_total))break;
      items.push({fecha:f,nombre:p.descripcion||'Pago',monto:parseFloat(p.monto)||0,aprox:p.tipo_monto==='Variable',
        icono:catIcon(p.categoria),primero:f===p.fecha_pago,accion:`openPagoProgramado('${p.id}')`});
      veces++;
      if(p.recurrencia==='Única vez'||!p.recurrencia)break;
      f=siguienteFecha(f,p.recurrencia,p.dia_ancla||diaDe(p.fecha_pago));
    }
  });
  DB.creditos.forEach(c=>{
    const ci=creditInfo(c);
    if(ci.meDeben||ci.saldo<=0||!c.fecha_proximo_pago)return;
    const nombre=ci.esPersona&&c.entidad?c.entidad:(c.nombre||'Crédito');
    if(ci.conPlan&&ci.plan.filas.length){
      ci.plan.filas.forEach(fl=>{ if(fl.fecha&&fl.fecha<=fin)
        items.push({fecha:fl.fecha,nombre:`Cuota ${ci.pagadas+fl.n}${ci.nTot?'/'+ci.nTot:''} · ${nombre}`,monto:Math.round(fl.cuota+ci.seguro),
          icono:'💳',primero:fl.n===1,accion:`openPagoCredito('${c.id}')`}); });
    } else if(c.fecha_proximo_pago<=fin){
      items.push({fecha:c.fecha_proximo_pago,nombre:`Deuda · ${nombre}`,monto:Math.round(ci.saldo),icono:'🤝',primero:true,accion:`openPagoCredito('${c.id}')`});
    }
  });
  const grupos={};
  items.forEach(it=>{
    it.vencido=it.fecha<hoyLocal();
    const k=it.fecha.slice(0,7)<mes0?mes0:it.fecha.slice(0,7);
    (grupos[k]=grupos[k]||{mes:k,items:[],total:0}).items.push(it);
    grupos[k].total+=it.monto;
  });
  return Object.values(grupos).sort((a,b)=>a.mes.localeCompare(b.mes))
    .map(g=>({...g,items:g.items.sort((a,b)=>a.fecha.localeCompare(b.fecha))}));
}

function renderPendientesMes(){
  const grupos=pendientesPorMes();
  if(!grupos.length)return '';
  const mes0=monthKey(new Date());
  return `<div class="section-title">Lo que falta pagar por mes</div>
    <div class="mes-list">${grupos.map(g=>{
      const [y,m]=g.mes.split('-').map(Number);
      const nombre=monthLabel(new Date(y,m-1,1));
      const venc=g.items.filter(i=>i.vencido).length;
      return `<details class="mes-card"${g.mes===mes0?' open':''}>
        <summary><span class="mes-head"><span class="mes-name">${g.mes===mes0?'Este mes · '+esc(nombre):esc(nombre.charAt(0).toUpperCase()+nombre.slice(1))}</span>
          <span class="mes-info">${g.items.length} pago${g.items.length===1?'':'s'}${venc?` · <span style="color:var(--red)">${venc} vencido${venc===1?'':'s'}</span>`:''}</span></span>
          <strong class="mes-total">${fmt(g.total)}</strong></summary>
        ${g.items.map(i=>`<div class="mes-item">
          <span>${i.icono}</span>
          <span class="mes-item-name">${esc(i.nombre)}<br><small${i.vencido?' style="color:var(--red)"':''}>${i.vencido?'Vencido · ':''}${fmtDateShort(i.fecha)}</small></span>
          <span class="mes-item-monto">${i.aprox?'≈':''}${fmt(i.monto)}</span>
          ${i.primero?`<button class="btn btn-green btn-sm" onclick="${i.accion}">Pagar</button>`:'<span class="mes-item-pad"></span>'}
        </div>`).join('')}
      </details>`;}).join('')}</div>
    <div class="amort-footer">Incluye pagos fijos y cuotas de créditos de los próximos ${MESES_PENDIENTES} meses. Lo vencido aparece en este mes. Los pagos variables (≈) usan el último valor.</div>
    <div class="section-title mt-20">Todos los pagos fijos</div>`;
}

// Pagos realizados en un mes (pagos fijos y cuotas/abonos de créditos que debo), según su historial
function pagosHechosMes(mes){
  const out=[];
  DB.pagos_programados.forEach(p=>(p.historial||[]).forEach(h=>{ if((h.fecha||'').startsWith(mes))
    out.push({fecha:h.fecha,nombre:p.descripcion||'Pago',monto:parseFloat(h.monto)||0,icono:catIcon(p.categoria)}); }));
  DB.creditos.forEach(c=>{ if(c.direccion==='Me deben')return;
    (c.historial||[]).forEach(h=>{ if((h.fecha||'').startsWith(mes))
      out.push({fecha:h.fecha,nombre:`${h.tipo==='abono'?'Abono':'Cuota'} · ${c.nombre||c.entidad||'Crédito'}`,monto:parseFloat(h.monto)||0,icono:'💳'}); }); });
  return out.sort((a,b)=>b.fecha.localeCompare(a.fecha));
}

// ── PAGOS PROGRAMADOS ──────────────────────────────────────────
function pagoEstado(p){
  if(p.pagado==='Si')return{cls:'gray',label:'Terminado',orden:3};
  const d=daysUntil(p.fecha_pago);
  if(d===null)return{cls:'gray',label:'—',orden:2};
  const pagadoMes=p.ultimo_pago&&p.ultimo_pago.startsWith(monthKey(new Date()));
  if(d<0)return{cls:'urgent',label:'Vencido',orden:0,d};
  if(d===0)return{cls:'urgent',label:'Hoy',orden:0,d};
  if(pagadoMes&&d>DIAS_AVISO)return{cls:'paid',label:'Pagado ✓',orden:1,d};
  if(d<=3)return{cls:'urgent',label:`${d}d`,orden:0,d};
  if(d<=10)return{cls:'soon',label:`${d}d`,orden:1,d};
  return{cls:'ok',label:`${d}d`,orden:1,d};
}

function renderPagos(){
  const el=document.getElementById('view-pagos');
  const activos=DB.pagos_programados.filter(p=>p.pagado!=='Si');
  const pronto=activos.filter(p=>{const d=daysUntil(p.fecha_pago);return d!==null&&d<=DIAS_AVISO;});
  const mesActual=monthKey(new Date());
  const pend=pendientesPorMes(1);
  const faltaMes=pend.length?pend[0].total:0;
  const lista=[...DB.pagos_programados].sort((a,b)=>{
    const ea=pagoEstado(a),eb=pagoEstado(b);
    return ea.orden-eb.orden||(a.fecha_pago||'').localeCompare(b.fecha_pago||'');
  });
  // Lo ya pagado (terminados o pagados este mes sin otro pago cerca) va a una sección plegada
  const yaPagado=p=>p.pagado==='Si'||pagoEstado(p).cls==='paid';
  const pendLista=lista.filter(p=>!yaPagado(p)), pagLista=lista.filter(yaPagado);
  const hechos=pagosHechosMes(mesActual);
  el.innerHTML=`
    <div class="page-header">
      <div>
        <div class="page-title">Pagos</div>
        <div class="page-sub">${pronto.length>0
          ?`${pronto.length} por pagar pronto · <strong style="color:var(--red)">${fmt(sum(pronto,'monto'))}</strong>`
          :'✅ Nada urgente'}${faltaMes?` · falta este mes ${fmt(faltaMes)}`:''}</div>
      </div>
      <button class="btn btn-blue btn-sm" onclick="openSheet('pagos_programados')"><i data-lucide="plus"></i></button>
    </div>
    ${renderPendientesMes()}
    ${lista.length
      ?`${pendLista.length?`<div class="pay-list">${pendLista.map(payItem).join('')}</div>`:'<div class="amort-footer">✅ No hay pagos fijos pendientes.</div>'}
        ${hechos.length||pagLista.length?`<details class="pagados-box mt-20"><summary>✅ Pagados (${hechos.length} este mes · ${fmt(sum(hechos,'monto'))})</summary>
          ${hechos.length?`<div class="mes-card" style="box-shadow:none">${hechos.map(h=>`<div class="mes-item">
            <span>${h.icono}</span><span class="mes-item-name">${esc(h.nombre)}<br><small>${fmtDateShort(h.fecha)}</small></span>
            <span class="mes-item-monto">${fmt(h.monto)}</span></div>`).join('')}</div>`:''}
          ${pagLista.length?`<div class="section-title mt-20" style="font-size:13px">Al día o terminados</div><div class="pay-list">${pagLista.map(x=>payItem(x,true)).join('')}</div>`:''}
        </details>`:''}`
      :emptyState('📅','Sin pagos programados',
          'Agrega arriendo, mercado, servicios,\nsuscripciones o cualquier pago que se repita.',
          'Programar',"openSheet('pagos_programados')")}
  `;
}

function duracionTexto(p){
  if(p.recurrencia==='Única vez'||!p.recurrencia)return 'Una vez';
  if(p.duracion==='Hasta una fecha'&&p.fecha_fin)return `${p.recurrencia} hasta ${fmtDate(p.fecha_fin)}`;
  if(p.duracion==='Un número de pagos'&&p.veces_total)return `${p.recurrencia} · ${parseInt(p.veces_pagadas)||0} de ${p.veces_total}`;
  return `${p.recurrencia} · siempre`;
}

function payItem(p,compacto){
  const est=pagoEstado(p), terminado=p.pagado==='Si'||!!compacto;
  const fin=p.pagado==='Si';
  return`<div class="pay-item${fin?' done':''}">
    <div class="pay-ico">${catIcon(p.categoria)}</div>
    <div class="pay-info">
      <div class="pay-name">${esc(p.descripcion||'Pago')}</div>
      <div class="pay-date">${fin?'':(compacto?'Próximo ':'')+fmtDateShort(p.fecha_pago)+' · '}${esc(duracionTexto(p))}
        ${p.ultimo_pago?`· <span style="color:var(--green);font-size:10px">Último: ${fmtDateShort(p.ultimo_pago)}</span>`:''}
        ${p.olvidado&&p.olvidado===p.fecha_pago?` · <span style="font-size:10px" title="Aviso olvidado">🔕</span>`:''}
      </div>
    </div>
    <div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px;min-width:0;flex-shrink:0">
      <div style="display:flex;align-items:center;gap:8px">
        <span class="pay-badge ${est.cls}">${est.label}</span>
        <div class="pay-amount">${p.tipo_monto==='Variable'?'≈':''}${fmt(p.monto)}</div>
      </div>
      <div style="display:flex;gap:6px">
        ${(p.historial||[]).length?`<button class="tx-btn edit" onclick="openHistorialPago('${p.id}')" title="Historial y deshacer"><i data-lucide="history"></i></button>`:''}
        <button class="tx-btn edit" onclick="editRow('pagos_programados','${p.id}')" title="Editar"><i data-lucide="pencil"></i></button>
        <button class="tx-btn" onclick="deleteRow('pagos_programados','${p.id}')" title="Eliminar"><i data-lucide="trash-2"></i></button>
      ${terminado?'':`
        ${p.recurrencia&&p.recurrencia!=='Única vez'?`<button class="btn btn-gray btn-sm" onclick="omitirPago('${p.id}')" title="Saltar esta fecha sin pagar"><i data-lucide="skip-forward"></i></button>`:''}
        <button class="btn btn-green btn-sm" onclick="openPagoProgramado('${p.id}')"><i data-lucide="check"></i> Pagar</button>`}
      </div>
    </div>
  </div>`;
}

// Avanza a la siguiente fecha y marca como terminado si se acabó la duración
function avanzarPago(p, pagadoAhora){
  const veces=(parseInt(p.veces_pagadas)||0)+(pagadoAhora?1:0);
  const ch={veces_pagadas:veces,olvidado:null};
  if(p.recurrencia==='Única vez'||!p.recurrencia){ch.pagado='Si';return ch;}
  const sig=siguienteFecha(p.fecha_pago,p.recurrencia,p.dia_ancla||diaDe(p.fecha_pago));
  ch.fecha_pago=sig;
  if(p.duracion==='Un número de pagos'&&parseInt(p.veces_total)&&veces>=parseInt(p.veces_total))ch.pagado='Si';
  if(p.duracion==='Hasta una fecha'&&p.fecha_fin&&sig>p.fecha_fin)ch.pagado='Si';
  return ch;
}

function openPagoProgramado(id){
  const p=DB.pagos_programados.find(x=>x.id===id); if(!p)return;
  editId=id; editSection='pagos_programados';
  const variable=p.tipo_monto==='Variable';
  const repite=p.recurrencia&&p.recurrencia!=='Única vez';
  document.getElementById('sheet-body').innerHTML=`
    <div class="sheet-title">✅ Registrar pago</div>
    <div class="sheet-sub">${esc(p.descripcion||'Pago')} · tocaba el ${fmtDate(p.fecha_pago)}</div>
    <form id="sh-form" onsubmit="savePagoProgramado(event)">
      <div class="form-group"><label class="form-label">Valor pagado${variable?' (cambia cada vez)':''}</label>
        <input type="text" inputmode="decimal" name="monto" class="form-control amount" value="${variable?'':esc(p.monto)}" placeholder="${variable?'Último: '+esc(p.monto||0):'0'}" required></div>
      <div class="form-row">
        <div class="form-group"><label class="form-label">Fecha</label>
          <input type="date" name="fecha" class="form-control" value="${hoyLocal()}" required></div>
        <div class="form-group"><label class="form-label">Forma de pago</label>
          <select name="forma_pago" class="form-control">${['Transferencia','Débito','Efectivo','Crédito','Nequi/Daviplata'].map(o=>`<option>${o}</option>`).join('')}</select></div>
      </div>
      <div class="amort-footer">Queda registrado en Gastos${repite?` y el próximo aviso pasa al ${fmtDate(siguienteFecha(p.fecha_pago,p.recurrencia,p.dia_ancla||diaDe(p.fecha_pago)))}`:''}.</div>
      <div class="form-actions">
        <button type="button" class="btn btn-gray" onclick="closeSheet()">Cancelar</button>
        <button type="submit" class="btn btn-green">Registrar</button>
      </div>
    </form>`;
  document.getElementById('overlay').classList.remove('hidden');
}

async function savePagoProgramado(e){
  e.preventDefault();
  const f=e.target; f.querySelector('[type=submit]').disabled=true;
  const p=DB.pagos_programados.find(x=>x.id===editId); if(!p)return closeSheet();
  const monto=parseMoney(f.monto.value), fecha=f.fecha.value||hoyLocal();
  const ch=avanzarPago(p,true);
  const histId=DB_API.uuid();
  ch.ultimo_pago=fecha;
  ch.historial=[...(p.historial||[]),{id:histId,fecha,monto,correspondia:p.fecha_pago,antes:snap(p,SNAP_PAGO)}];
  if(p.tipo_monto==='Variable')ch.monto=monto; // la próxima vez sugiere el último valor
  await dbUpdate('pagos_programados',p.id,ch);
  await dbPut('gastos',{fecha,descripcion:p.descripcion||'Pago programado',monto,
    categoria:p.categoria||'Otro',forma_pago:f.forma_pago.value,
    origen:{seccion:'pagos_programados',id:p.id,hist:histId}});
  closeSheet();toast(ch.pagado==='Si'?'✅ Pagado · ya no se repite':'✅ Pago registrado en Gastos');render(currentView);
}

async function omitirPago(id){
  const p=DB.pagos_programados.find(x=>x.id===id); if(!p)return;
  const sig=siguienteFecha(p.fecha_pago,p.recurrencia,p.dia_ancla||diaDe(p.fecha_pago));
  if(!confirm(`¿Saltar el pago del ${fmtDate(p.fecha_pago)} sin registrar gasto? El próximo será el ${fmtDate(sig)}.`))return;
  await dbUpdate('pagos_programados',id,avanzarPago(p,false));
  toast('⏭️ Fecha saltada');render(currentView);
}

// ── PATRIMONIO ─────────────────────────────────────────────────
function renderPatrimonio(){
  const el=document.getElementById('view-patrimonio');
  const totalAho=sum(DB.ahorros,'monto'), totalInv=sum(DB.inversiones,'monto_actual');
  const totalIni=sum(DB.inversiones,'monto_inicial');
  const rentPct=totalIni>0?((totalInv-totalIni)/totalIni*100).toFixed(1):'0.0';
  el.innerHTML=`
    <div class="page-header"><div><div class="page-title">Patrimonio</div><div class="page-sub">Ahorros e inversiones</div></div></div>
    <div class="patr-hero mb-20">
      <div class="patr-label">Patrimonio Total</div>
      <div class="patr-total">${fmt(totalAho+totalInv)}</div>
      <div class="patr-row">
        <div><div class="patr-stat-l">Ahorros</div><div class="patr-stat-v">${fmt(totalAho)}</div></div>
        <div style="padding-left:20px;border-left:1px solid rgba(255,255,255,0.15)">
          <div class="patr-stat-l">Inversiones</div>
          <div class="patr-stat-v">${fmt(totalInv)} <span style="font-size:12px;opacity:0.6">${parseFloat(rentPct)>=0?'+':''}${rentPct}%</span></div>
        </div>
      </div>
    </div>
    <div class="section-title">🏦 Ahorros<button class="btn btn-blue btn-sm" onclick="openSheet('ahorros')"><i data-lucide="plus"></i></button></div>
    ${DB.ahorros.length
      ?`<div class="patr-list mb-20">${DB.ahorros.map(r=>patriItem(r,'sav','monto',r.banco||'—')).join('')}</div>`
      :emptyState('🏦','Sin ahorros','Registra tus depósitos y metas.','Agregar',"openSheet('ahorros')")}
    <div class="divider"></div>
    <div class="section-title mt-20">📈 Inversiones<button class="btn btn-blue btn-sm" onclick="openSheet('inversiones')"><i data-lucide="plus"></i></button></div>
    ${DB.inversiones.length
      ?`<div class="patr-list">${DB.inversiones.map(r=>{
          const ret=parseFloat(r.monto_inicial)>0?((parseFloat(r.monto_actual)-parseFloat(r.monto_inicial))/parseFloat(r.monto_inicial)*100).toFixed(1):'0.0';
          return patriItem(r,'inv','monto_actual',r.tipo||'—',`<div class="patr-ret ${parseFloat(ret)>=0?'pos':'neg'}">${parseFloat(ret)>=0?'+':''}${ret}%</div>`);
        }).join('')}</div>`
      :emptyState('📈','Sin inversiones','Registra acciones, CDTs, cripto.','Agregar',"openSheet('inversiones')")}
  `;
}

function patriItem(r,ico,field,meta,extra=''){
  const section={sav:'ahorros',inv:'inversiones'}[ico];
  return`<div class="patr-item">
    <div class="patr-ico ${ico}">${ico==='sav'?'💵':'📊'}</div>
    <div class="patr-info">
      <div class="patr-name">${esc(r.nombre||r.descripcion||'—')}</div>
      <div class="patr-meta">${esc(meta)}${(r.fecha_inicio||r.fecha)?' · '+fmtDateShort(r.fecha_inicio||r.fecha):''}</div>
    </div>
    <div class="patr-btns">
      <button class="tx-btn edit" onclick="editRow('${section}','${r.id}')"><i data-lucide="pencil"></i></button>
      <button class="tx-btn" onclick="deleteRow('${section}','${r.id}')"><i data-lucide="trash-2"></i></button>
    </div>
    <div class="patr-right"><div class="patr-val">${fmt(r[field])}</div>${extra}</div>
  </div>`;
}

// ── GRÁFICAS ───────────────────────────────────────────────────
function getLast6(){
  return Array.from({length:6},(_,i)=>monthKey(new Date(navMonth.getFullYear(),navMonth.getMonth()-5+i,1)));
}
function destroyChart(id){if(charts[id]){charts[id].destroy();delete charts[id];}}
function drawBars(){
  const months=getLast6();
  const labels=months.map(m=>{const[y,mo]=m.split('-');return new Date(y,mo-1).toLocaleString('es',{month:'short'});});
  destroyChart('ch-bars');
  const ctx=document.getElementById('ch-bars');if(!ctx)return;
  charts['ch-bars']=new Chart(ctx,{type:'bar',data:{labels,datasets:[
    {label:'Ingresos',data:months.map(m=>sum(DB.ingresos.filter(r=>(r.fecha||'').startsWith(m)),'monto')),backgroundColor:'rgba(52,199,89,0.85)',borderRadius:5},
    {label:'Gastos',data:months.map(m=>sum(DB.gastos.filter(r=>(r.fecha||'').startsWith(m)),'monto')),backgroundColor:'rgba(255,59,48,0.75)',borderRadius:5}
  ]},options:{responsive:true,maintainAspectRatio:true,plugins:{
    legend:{labels:{color:'#6E6E73',font:{family:'Inter',size:10},boxWidth:10,padding:10}},
    tooltip:{backgroundColor:'#1D1D1F',titleColor:'#fff',bodyColor:'#AEAEB2',padding:10,cornerRadius:8,callbacks:{label:ctx=>' '+fmt(ctx.parsed.y??ctx.parsed)}}
  },scales:{
    x:{ticks:{color:'#AEAEB2',font:{family:'Inter',size:10}},grid:{display:false}},
    y:{ticks:{color:'#AEAEB2',font:{family:'Inter',size:10},callback:v=>fmt(v)},grid:{color:'rgba(0,0,0,0.05)'},border:{display:false}}
  }}});
}
function drawDonut(){
  const ym=monthKey(navMonth);
  const cats={};
  DB.gastos.filter(g=>(g.fecha||'').startsWith(ym)).forEach(g=>{const k=g.categoria||'Otro';cats[k]=(cats[k]||0)+(parseFloat(g.monto)||0);});
  const keys=Object.keys(cats).sort((a,b)=>cats[b]-cats[a]).slice(0,6);
  destroyChart('ch-donut');
  const ctx=document.getElementById('ch-donut');if(!ctx)return;
  if(!keys.length){ctx.replaceWith(Object.assign(document.createElement('div'),{className:'amort-footer',textContent:'Sin gastos este mes'}));return;}
  charts['ch-donut']=new Chart(ctx,{type:'doughnut',
    data:{labels:keys,datasets:[{data:keys.map(k=>cats[k]),
      backgroundColor:['#007AFF','#34C759','#FF3B30','#FF9500','#AF52DE','#32ADE6'],
      borderWidth:3,borderColor:'#FFFFFF',hoverOffset:5}]},
    options:{responsive:true,maintainAspectRatio:true,cutout:'65%',plugins:{
      legend:{position:'bottom',labels:{color:'#6E6E73',font:{family:'Inter',size:10},padding:8,boxWidth:9}},
      tooltip:{backgroundColor:'#1D1D1F',padding:10,cornerRadius:8,callbacks:{label:ctx=>' '+fmt(ctx.parsed)}}
    }}});
}

// ── HOJA (FORMULARIOS) ─────────────────────────────────────────
function overlayClick(e){if(e.target===e.currentTarget)closeSheet();}

function openTypePicker(){
  document.getElementById('sheet-body').innerHTML=`
    <div class="sheet-title">¿Qué registras?</div>
    <div class="sheet-sub">Elige el tipo</div>
    <div class="type-grid">
      <button class="type-card inc" onclick="openSheet('ingresos')">
        <div class="type-emoji">💰</div><div class="type-label">Ingreso</div><div class="type-hint">Salario, freelance…</div>
      </button>
      <button class="type-card exp" onclick="openSheet('gastos')">
        <div class="type-emoji">💸</div><div class="type-label">Gasto</div><div class="type-hint">Comida, servicios…</div>
      </button>
    </div>
    <div class="type-row">
      <button class="type-mini" onclick="openSheet('creditos')"><span class="e">💳</span> Crédito o préstamo</button>
      <button class="type-mini" onclick="openSheet('pagos_programados')"><span class="e">📅</span> Pago fijo</button>
      <button class="type-mini" onclick="openSheet('ahorros')"><span class="e">🏦</span> Ahorro</button>
      <button class="type-mini" onclick="openSheet('inversiones')"><span class="e">📈</span> Inversión</button>
    </div>
  `;
  document.getElementById('overlay').classList.remove('hidden');
}

const GAS_CATS=['Mercado','Alimentación','Transporte','Salud','Educación','Entretenimiento',
  'Ropa','Hogar','Tecnología','Deporte','Mascotas','Arriendo gasto',
  'Energía','Agua','Gas','Internet','Teléfono','TV/Streaming','Celular','Suscripción',
  'Cuota','Préstamo','Abono crédito','Impuesto','Otro'];

const FORM_CFG={
  ingresos:{title:'💰 Ingreso',editTitle:'✏️ Editar ingreso',sub:'¿Cuánto recibiste?',fields:[
    {name:'monto',label:'Monto',type:'money',placeholder:'0',required:true},
    {name:'descripcion',label:'Descripción',type:'text',placeholder:'¿De dónde?',required:true},
    {name:'categoria',label:'Categoría',type:'select',options:['Salario','Freelance','Honorarios','Arriendo ingreso','Dividendos','Bono','Préstamo','Otro']},
    {name:'fecha',label:'Fecha',type:'date',required:true},
    {name:'fuente',label:'Empresa / Fuente',type:'text',placeholder:'Opcional'},
  ]},
  gastos:{title:'💸 Gasto',editTitle:'✏️ Editar gasto',sub:'¿Cuánto gastaste?',fields:[
    {name:'monto',label:'Monto',type:'money',placeholder:'0',required:true},
    {name:'descripcion',label:'Descripción',type:'text',placeholder:'¿En qué?',required:true},
    {name:'categoria',label:'Categoría',type:'select',options:GAS_CATS},
    {name:'forma_pago',label:'Forma de pago',type:'select',options:['Efectivo','Débito','Crédito','Transferencia','Nequi/Daviplata']},
    {name:'fecha',label:'Fecha',type:'date',required:true},
  ]},
  ahorros:{title:'🏦 Ahorro',editTitle:'✏️ Editar ahorro',sub:'¿Cuánto ahorraste?',fields:[
    {name:'monto',label:'Monto ahorrado',type:'money',placeholder:'0',required:true},
    {name:'descripcion',label:'Descripción',type:'text',placeholder:'¿Para qué?',required:true},
    {name:'banco',label:'Banco / Cuenta',type:'text',placeholder:'Bancolombia…'},
    {name:'fecha',label:'Fecha',type:'date',required:true},
    {name:'meta',label:'Meta total (opcional)',type:'money',placeholder:'0'},
  ]},
  inversiones:{title:'📈 Inversión',editTitle:'✏️ Editar inversión',sub:'Registra tu inversión',fields:[
    {name:'nombre',label:'Nombre',type:'text',placeholder:'Acciones Ecopetrol',required:true},
    {name:'tipo',label:'Tipo',type:'select',options:['Acciones','Fondos','CDT','Cripto','Finca raíz','Bonos','Otro']},
    {name:'monto_inicial',label:'Monto invertido',type:'money',placeholder:'0',required:true},
    {name:'monto_actual',label:'Valor actual',type:'money',placeholder:'0',required:true},
    {name:'fecha_inicio',label:'Fecha inicio',type:'date'},
  ]},
  creditos:{title:'💳 Crédito',editTitle:'✏️ Editar crédito',sub:'',fields:'CREDITO_ESPECIAL'},
  pagos_programados:{title:'📅 Pago fijo o periódico',editTitle:'✏️ Editar pago',sub:'Arriendo, mercado, servicios, suscripciones…',fields:[
    {name:'monto',label:'Monto (aproximado si cambia)',type:'money',placeholder:'0',required:true},
    {name:'descripcion',label:'Descripción',type:'text',placeholder:'Arriendo, mercado…',required:true},
    {name:'categoria',label:'Categoría',type:'select',options:['Arriendo gasto','Mercado','Cuota','Préstamo','Energía','Agua','Gas','Internet','Teléfono','TV/Streaming','Celular','Suscripción','Educación','Salud','Transporte','Impuesto','Otro']},
    {name:'tipo_monto',label:'El valor es',type:'select',options:['Fijo','Variable']},
    {name:'fecha_pago',label:'Próxima fecha de pago',type:'date',required:true},
    {name:'recurrencia',label:'Se repite',type:'select',options:RECURRENCIAS,default:'Mensual'},
    {name:'duracion',label:'¿Hasta cuándo?',type:'select',options:['Siempre','Hasta una fecha','Un número de pagos'],showIf:{recurrencia:'!Única vez'}},
    {name:'fecha_fin',label:'Último pago',type:'date',showIf:{duracion:'Hasta una fecha',recurrencia:'!Única vez'},noDefault:true},
    {name:'veces_total',label:'Número de pagos en total',type:'text',inputmode:'numeric',placeholder:'12',showIf:{duracion:'Un número de pagos',recurrencia:'!Única vez'}},
  ]}
};

function openSheet(section,row=null){
  editId=row?row.id:null; editSection=section;
  const cfg=FORM_CFG[section]; if(!cfg)return;
  if(cfg.fields==='CREDITO_ESPECIAL'){renderCreditoForm(row);}
  else{
    let html='',i=0;
    while(i<cfg.fields.length){
      const f=cfg.fields[i];
      if(f.type==='money'||f.showIf){html+=buildField(f,row,f.type==='money'?'big':'');i++;}
      else{
        const next=cfg.fields[i+1];
        if(next&&next.type!=='money'&&!next.showIf){html+=`<div class="form-row">${buildField(f,row)}${buildField(next,row)}</div>`;i+=2;}
        else{html+=buildField(f,row);i++;}
      }
    }
    document.getElementById('sheet-body').innerHTML=`
      <div class="sheet-title">${row?cfg.editTitle:cfg.title}</div>
      <div class="sheet-sub">${cfg.sub}</div>
      <form id="sh-form" onsubmit="saveForm(event)" onchange="aplicarShowIf()">
        ${html}
        <div class="form-actions">
          <button type="button" class="btn btn-gray" onclick="closeSheet()">Cancelar</button>
          <button type="submit" class="btn btn-blue">${row?'Guardar cambios':'Guardar'}</button>
        </div>
      </form>`;
    document.querySelectorAll('#sh-form input[type="date"]:not([data-nodefault])').forEach(inp=>{if(!inp.value)inp.value=hoyLocal();});
    aplicarShowIf();
  }
  document.getElementById('overlay').classList.remove('hidden');
  lucide.createIcons();
}

function aplicarShowIf(){
  const f=document.getElementById('sh-form'); if(!f)return;
  f.querySelectorAll('[data-showif]').forEach(w=>{
    const cond=JSON.parse(w.dataset.showif);
    const ok=Object.entries(cond).every(([k,v])=>{
      const val=f.elements[k]?.value;
      return v.startsWith('!')?val!==v.slice(1):val===v;
    });
    w.style.display=ok?'':'none';
    w.querySelectorAll('input,select').forEach(i=>i.disabled=!ok);
  });
}

function buildField(f,row,size=''){
  const val=row?(row[f.name]??''):(f.default??'');
  const cls=`form-control${size==='big'?' amount':''}`;
  const req=f.required?'required':'';
  const wrap=inner=>`<div class="form-group"${f.showIf?` data-showif="${esc(JSON.stringify(f.showIf))}"`:''}><label class="form-label">${f.label}</label>${inner}</div>`;
  if(f.type==='select')return wrap(`<select name="${f.name}" class="form-control" ${req}>${f.options.map(o=>`<option value="${esc(o)}"${o===val?' selected':''}>${esc(o)}</option>`).join('')}</select>`);
  if(f.type==='money')return wrap(`<input type="text" inputmode="decimal" name="${f.name}" class="${cls}" value="${esc(val)}" ${req} placeholder="${f.placeholder||'0'}">`);
  return wrap(`<input type="${f.type}" name="${f.name}" class="${cls}" value="${esc(val)}" ${req} ${f.inputmode?`inputmode="${f.inputmode}"`:''} ${f.noDefault?'data-nodefault':''} ${f.placeholder?`placeholder="${f.placeholder}"`:''}>`);
}

function closeSheet(){
  document.getElementById('overlay').classList.add('hidden');
  editId=null;editSection=null;
}

async function saveForm(e){
  e.preventDefault();
  const data={};
  new FormData(document.getElementById('sh-form')).forEach((v,k)=>data[k]=typeof v==='string'?v.trim():v);
  ['monto','meta','monto_inicial','monto_actual'].forEach(k=>{if(data[k]!==undefined)data[k]=parseMoney(data[k]);});
  if(editSection==='pagos_programados'){
    data.dia_ancla=diaDe(data.fecha_pago);
    if(data.recurrencia==='Única vez'){data.duracion='';}
    if(data.veces_total!==undefined)data.veces_total=parseInt(data.veces_total)||null;
    const old=editId?DB.pagos_programados.find(p=>p.id===editId):null;
    // Al editar un pago terminado con una fecha nueva, vuelve a estar activo
    if(old&&old.pagado==='Si'&&data.fecha_pago!==old.fecha_pago)data.pagado='';
    if(old&&old.fecha_pago!==data.fecha_pago)data.olvidado=null;
  }
  try{
    if(editId){await dbUpdate(editSection,editId,data);toast('✅ Guardado');}
    else{await dbPut(editSection,data);toast('✅ Registrado');}
  }catch(err){toast('❌ No se pudo guardar: '+(err.message||err),'err');return;}
  closeSheet();render(currentView);
}

// ── ACCIONES Y DATOS ───────────────────────────────────────────
async function dbPut(section, data) {
  await DB_API.put(section, data);
  DB = await DB_API.loadAllData();
}
async function dbUpdate(section, id, changes) {
  const existing = (DB[section]||[]).find(r=>r.id===id);
  if (!existing) return;
  await DB_API.put(section, { ...existing, ...changes });
  DB = await DB_API.loadAllData();
}
// Deshace el último pago de un crédito o pago fijo: devuelve saldo, cuotas y fecha a como estaban
// y borra el gasto/ingreso que ese pago había creado (si todavía existe).
async function deshacerUltimoPago(seccion, id){
  const padre=(DB[seccion]||[]).find(r=>r.id===id); if(!padre)return;
  const hist=padre.historial||[], ultimo=hist[hist.length-1];
  if(!ultimo||!ultimo.antes){toast('No hay un pago para deshacer','err');return;}
  const nombre=padre.nombre||padre.descripcion||padre.entidad||'este registro';
  const mov=['gastos','ingresos'].map(sec=>({sec,row:(DB[sec]||[]).find(r=>r.origen&&r.origen.hist===ultimo.id)})).find(x=>x.row);
  if(!confirm(`¿Marcar como NO pagado el ${ultimo.tipo==='abono'?'abono':'pago'} de ${fmt(ultimo.monto)} del ${fmtDate(ultimo.fecha)} en "${nombre}"?\n\n`+
    `${mov?`Se borra el ${mov.sec==='gastos'?'gasto':'ingreso'} que creó, así que el dinero vuelve a tu disponible, y `:''}`+
    `${seccion==='creditos'?'el saldo, las cuotas y la fecha':'la fecha del pago'} vuelven a como estaban.`))return;
  await DB_API.put(seccion,{...padre,...ultimo.antes,historial:hist.slice(0,-1)});
  if(mov)await DB_API.remove(mov.sec,mov.row.id);
  DB=await DB_API.loadAllData();
  closeSheet();toast('↩️ Pago deshecho');render(currentView);
}

// Historial de un pago fijo, con opción de deshacer el último
function openHistorialPago(id){
  const p=DB.pagos_programados.find(x=>x.id===id); if(!p)return;
  const hist=[...(p.historial||[])].reverse();
  document.getElementById('sheet-body').innerHTML=`
    <div class="sheet-title">🧾 ${esc(p.descripcion||'Pago')}</div>
    <div class="sheet-sub">${esc(duracionTexto(p))}${p.pagado==='Si'?' · terminado':` · próximo ${fmtDate(p.fecha_pago)}`}</div>
    ${hist.length?`<div class="table-wrap"><table class="amort-table">
      <thead><tr><th>Pagado el</th><th>Correspondía</th><th>Valor</th><th></th></tr></thead>
      <tbody>${hist.map((h,i)=>`<tr><td>${fmtDate(h.fecha)}</td><td>${fmtDate(h.correspondia)}</td><td>${fmt(h.monto)}</td>
        <td>${i===0&&h.antes?`<button class="btn btn-gray btn-sm" onclick="deshacerUltimoPago('pagos_programados','${p.id}')">↩️ Deshacer</button>`:''}</td></tr>`).join('')}</tbody>
    </table></div>
    <div class="amort-footer">¿Lo marcaste pagado por error? Pulsa "Deshacer" en el más reciente: se borra el gasto y vuelve a quedar pendiente. Para corregir uno más antiguo, deshaz primero los siguientes.</div>`
    :'<div class="amort-footer">Todavía no hay pagos registrados.</div>'}
    <div class="form-actions"><button type="button" class="btn btn-gray btn-full" onclick="closeSheet()">Cerrar</button></div>`;
  document.getElementById('overlay').classList.remove('hidden');
}

async function dbDelete(section, id) {
  await DB_API.remove(section, id);
  DB = await DB_API.loadAllData();
}

function editRow(section,id){
  const row=(DB[section]||[]).find(r=>r.id===id);
  if(row)openSheet(section,row);
}

async function deleteRow(section,id){
  const row=(DB[section]||[]).find(r=>r.id===id);
  const o=row?.origen;
  const padre=o&&DB[o.seccion]?DB[o.seccion].find(r=>r.id===o.id):null;
  if(padre){
    const hist=padre.historial||[];
    const ultimo=hist[hist.length-1];
    const nombre=padre.nombre||padre.descripcion||padre.entidad||'el registro';
    if(ultimo&&ultimo.id===o.hist&&ultimo.antes){
      if(!confirm(`Este movimiento es un pago de "${nombre}". ¿Eliminarlo y deshacer el pago? El saldo, las cuotas y la fecha vuelven a como estaban.`))return;
      await DB_API.put(o.seccion,{...padre,...ultimo.antes,historial:hist.slice(0,-1)});
      await dbDelete(section,id);
      toast('↩️ Pago deshecho');render(currentView);return;
    }
    if(!confirm(`Este movimiento es un pago de "${nombre}", pero después hubo otros pagos, así que no se puede deshacer automáticamente. ¿Eliminar solo el movimiento? Revisa luego el saldo de "${nombre}".`))return;
    await DB_API.put(o.seccion,{...padre,historial:hist.filter(h=>h.id!==o.hist)});
    await dbDelete(section,id);
    toast('🗑️ Eliminado');render(currentView);return;
  }
  if(!confirm('¿Eliminar este registro?'))return;
  await dbDelete(section,id);
  toast('🗑️ Eliminado');render(currentView);
}

// ── AJUSTES: cuenta, avisos, calendario, copias ────────────────
async function openAjustes(){
  const user=DB_API.enabled?await DB_API.currentUser():null;
  const st=DB_API.syncState;
  const pend=await DB_API.pendientes();
  const notif=('Notification' in window)?Notification.permission:'no';
  document.getElementById('sheet-body').innerHTML=`
    <div class="sheet-title">⚙️ Ajustes</div>
    <div class="settings-list">
      <div class="settings-group">
        <div class="settings-h">Cuenta y sincronización</div>
        ${DB_API.enabled?`
          <div class="settings-row"><span>Sesión</span><strong>${esc(user?.email||'—')}</strong></div>
          <div class="settings-row"><span>Estado</span><strong>${{idle:'Sin sincronizar',syncing:'Sincronizando…',ok:'Sincronizado',error:'Error',offline:'Sin conexión'}[st.status]||st.status}${st.last?` · ${st.last.toLocaleTimeString('es-CO',{hour:'2-digit',minute:'2-digit'})}`:''}</strong></div>
          ${pend?`<div class="settings-row"><span>Cambios por subir</span><strong>${pend}</strong></div>`:''}
          ${st.error?`<div class="amort-footer" style="color:var(--red)">${esc(st.error)}</div>`:''}
          <button class="btn btn-gray btn-full" onclick="syncManual()"><i data-lucide="refresh-cw"></i> Sincronizar ahora</button>
          <button class="btn btn-gray btn-full" onclick="showCambioClave('voluntario')"><i data-lucide="key-round"></i> Cambiar contraseña</button>
          <button class="btn btn-gray btn-full" onclick="cerrarSesion()"><i data-lucide="log-out"></i> Cerrar sesión</button>
          <div class="amort-footer">Por seguridad la app pide tu contraseña después de ${INACTIVIDAD_MIN} minutos sin uso, y se bloquea tras ${MAX_INTENTOS} intentos fallidos.</div>`
        :`<div class="amort-footer">Modo local: los datos están solo en este dispositivo. Haz copias de seguridad seguido.</div>`}
      </div>
      <div class="settings-group">
        <div class="settings-h">Recordatorios</div>
        <div class="amort-footer">La app te avisa ${DIAS_AVISO} días antes de cada pago y sigue avisando hasta que lo pagues o pulses "Olvidar". Para que el celular te avise aunque la app esté cerrada, agrega los pagos a tu calendario.</div>
        ${notif==='no'?'':notif==='granted'?'<div class="settings-row"><span>Notificación al abrir la app</span><strong>Activada</strong></div>'
          :`<button class="btn btn-gray btn-full" onclick="activarNotificaciones()"><i data-lucide="bell"></i> Activar notificaciones</button>`}
        <button class="btn btn-blue btn-full" onclick="exportarCalendario()"><i data-lucide="calendar-plus"></i> Agregar pagos al calendario</button>
      </div>
      ${DB_API.enabled?`<div class="settings-group">
        <div class="settings-h">Resumen con IA</div>
        <div class="amort-footer">Cada semana se envían a DeepSeek los totales por categoría, tus 5 gastos más grandes, los pagos próximos y el saldo de tus deudas para escribir el resumen. No se envía tu correo ni tu nombre.</div>
      </div>`:''}
      <div class="settings-group">
        <div class="settings-h">Copias de seguridad</div>
        <button class="btn btn-gray btn-full" onclick="exportarBackup()"><i data-lucide="download"></i> Descargar copia (JSON)</button>
        <label class="btn btn-gray btn-full"><i data-lucide="upload"></i> Restaurar copia
          <input type="file" accept=".json,application/json" style="display:none" onchange="importarBackup(event)"></label>
        <button class="btn btn-gray btn-full" onclick="exportarCSV()"><i data-lucide="file-spreadsheet"></i> Exportar para Excel (CSV)</button>
      </div>
    </div>
    <div class="form-actions"><button type="button" class="btn btn-gray btn-full" onclick="closeSheet()">Cerrar</button></div>`;
  document.getElementById('overlay').classList.remove('hidden');
  lucide.createIcons();
}

async function syncManual(){
  toast('🔄 Sincronizando…');
  await syncAndRefresh();
  const st=DB_API.syncState;
  toast(st.status==='ok'?'✅ Sincronizado':st.status==='offline'?'📴 Sin conexión':'❌ '+(st.error||'Error'),st.status==='ok'?'ok':'err');
  openAjustes();
}

async function cerrarSesion(){
  if(!confirm('¿Cerrar sesión? Los datos se borran de este dispositivo pero quedan guardados en tu cuenta.'))return;
  closeSheet();
  await DB_API.signOut();
  localStorage.removeItem('resumen-ia');resumenIA=null;
  DB={ ingresos:[], gastos:[], ahorros:[], inversiones:[], creditos:[], pagos_programados:[] };
  showLogin();
}

async function activarNotificaciones(){
  const r=await Notification.requestPermission();
  if(r==='granted'){localStorage.removeItem('notif-dia');notificarPendientes(true);toast('🔔 Notificaciones activadas');}
  else toast('No se dio permiso de notificaciones','err');
  openAjustes();
}

// Una notificación al día (al abrir la app) con lo vencido y lo que vence hoy o mañana
async function notificarPendientes(forzar=false){
  if(!started||!('Notification' in window)||Notification.permission!=='granted')return;
  const hoy=hoyLocal();
  if(!forzar&&localStorage.getItem('notif-dia')===hoy)return;
  const urg=getAlerts(1);
  if(!urg.length)return;
  localStorage.setItem('notif-dia',hoy);
  const body=urg.slice(0,4).map(a=>`${a.title} (${a.sub.split(' · ')[0].toLowerCase()})`).join('\n')+(urg.length>4?`\n+${urg.length-4} más`:'');
  const opts={body,icon:'icon-192.png',badge:'icon-192.png',tag:'pagos-'+hoy};
  try{
    const reg=await navigator.serviceWorker?.getRegistration();
    if(reg)reg.showNotification(`💰 ${urg.length} pago${urg.length>1?'s':''} pendiente${urg.length>1?'s':''}`,opts);
    else new Notification('💰 Pagos pendientes',opts);
  }catch(e){}
}

function icsEsc(s){return String(s||'').replace(/[\\;,]/g,m=>'\\'+m).replace(/\n/g,'\\n');}
function icsFecha(d){return d.replace(/-/g,'');}
function rruleDe(recurrencia,dia){
  if(RECURRENCIA_DIAS[recurrencia])return recurrencia==='Semanal'?'FREQ=WEEKLY':'FREQ=DAILY;INTERVAL=15';
  const k=RECURRENCIA_MESES[recurrencia]||1;
  // Días 29-31: BYSETPOS=-1 toma el último día válido (30 abr, 28 feb) en vez de saltarse el mes
  const byday=dia>28?`;BYMONTHDAY=${Array.from({length:dia-27},(_,i)=>28+i).join(',')};BYSETPOS=-1`:'';
  return `FREQ=MONTHLY;INTERVAL=${k}${byday}`;
}
function exportarCalendario(){
  const ev=[], stamp=new Date().toISOString().replace(/[-:]/g,'').slice(0,15)+'Z';
  const alarma=['BEGIN:VALARM','ACTION:DISPLAY','DESCRIPTION:Pago mañana','TRIGGER:-PT15H','END:VALARM',
                'BEGIN:VALARM','ACTION:DISPLAY','DESCRIPTION:Pago hoy','TRIGGER:PT9H','END:VALARM'];
  const evento=(uid,fecha,titulo,desc,rrule)=>{
    ev.push('BEGIN:VEVENT',`UID:${uid}@misfinanzas`,`DTSTAMP:${stamp}`,`DTSTART;VALUE=DATE:${icsFecha(fecha)}`,
      `DTEND;VALUE=DATE:${icsFecha(addDays(fecha,1))}`,`SUMMARY:${icsEsc(titulo)}`,`DESCRIPTION:${icsEsc(desc)}`,
      ...(rrule?[`RRULE:${rrule}`]:[]),'TRANSP:TRANSPARENT',...alarma,'END:VEVENT');
  };
  DB.pagos_programados.filter(p=>p.pagado!=='Si'&&p.fecha_pago).forEach(p=>{
    let rrule=null;
    if(p.recurrencia&&p.recurrencia!=='Única vez'){
      rrule=rruleDe(p.recurrencia,parseInt(p.dia_ancla)||diaDe(p.fecha_pago));
      if(p.duracion==='Hasta una fecha'&&p.fecha_fin)rrule+=`;UNTIL=${icsFecha(p.fecha_fin)}`;
      else if(p.duracion==='Un número de pagos'&&parseInt(p.veces_total))rrule+=`;COUNT=${Math.max(1,parseInt(p.veces_total)-(parseInt(p.veces_pagadas)||0))}`;
    }
    evento(p.id,p.fecha_pago,`Pagar: ${p.descripcion||'pago'} (${fmt(p.monto)})`,`MisFinanzas · ${p.categoria||''}`,rrule);
  });
  DB.creditos.forEach(c=>{
    const ci=creditInfo(c);
    if(ci.saldo<=0||!c.fecha_proximo_pago)return;
    const rrule=ci.restantes>1?rruleDe('Mensual',ci.dia)+`;COUNT=${ci.restantes}`:null;
    evento(c.id,c.fecha_proximo_pago,`${ci.meDeben?'Cobrar':'Cuota'}: ${c.nombre||c.entidad} (${fmt(ci.cuota?ci.cuota+ci.seguro:ci.saldo)})`,
      `${c.entidad||''} · saldo ${fmt(ci.saldo)}`,rrule);
  });
  if(!ev.length){toast('No hay pagos pendientes para agregar','err');return;}
  const ics=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//MisFinanzas//ES','CALSCALE:GREGORIAN','METHOD:PUBLISH',...ev,'END:VCALENDAR'].join('\r\n');
  DB_API.download(`misfinanzas-pagos-${hoyLocal()}.ics`,ics,'text/calendar');
  toast('📅 Abre el archivo para agregarlo a tu calendario');
}

function exportarBackup(){
  const obj={app:'MisFinanzas',version:2,fecha:new Date().toISOString(),datos:DB};
  DB_API.download(`misfinanzas-copia-${hoyLocal()}.json`,JSON.stringify(obj,null,1),'application/json');
}

async function importarBackup(e){
  const file=e.target.files[0]; if(!file)return;
  try{
    const obj=JSON.parse(await file.text());
    if(!confirm('¿Restaurar esta copia? Se agregan los registros que falten y se actualizan los más antiguos; no se borra nada.'))return;
    const n=await DB_API.importBackup(obj);
    DB=await DB_API.loadAllData();
    closeSheet();toast(`✅ ${n} registros restaurados`);render(currentView);
  }catch(err){toast('❌ '+(err.message||'Archivo inválido'),'err');}
}

function exportarCSV(){
  // Un solo archivo con una columna "seccion" (los navegadores bloquean varias descargas seguidas)
  const rows=DB_API.STORES.flatMap(s=>(DB[s]||[]).map(r=>({seccion:s,...r})));
  if(!rows.length){toast('No hay datos para exportar','err');return;}
  DB_API.download(`misfinanzas-${hoyLocal()}.csv`,'\ufeff'+DB_API.toCSV(rows),'text/csv');
  toast('📤 CSV exportado');
}

// ── AYUDAS ─────────────────────────────────────────────────────
function emptyState(emoji,title,text,btnLabel,onclick){
  return`<div class="empty">
    <div class="empty-emoji">${emoji}</div>
    <div class="empty-title">${title}</div>
    <div class="empty-text">${text.replace(/\n/g,'<br>')}</div>
    <button class="btn btn-blue" onclick="${onclick}"><i data-lucide="plus"></i> ${btnLabel}</button>
  </div>`;
}

function toast(msg,type='ok'){
  const el=document.createElement('div');
  el.className=`toast ${type}`;el.textContent=msg;
  document.getElementById('toasts').appendChild(el);
  setTimeout(()=>el.style.opacity='0',2700);
  setTimeout(()=>el.remove(),3000);
}
