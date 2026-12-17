// ── STATE ──────────────────────────────────────────────────────
let DB = { ingresos:[], gastos:[], ahorros:[], inversiones:[], creditos:[], pagos_programados:[] };
let charts = {};
let navMonth = new Date();
let currentView = 'dashboard';
let movTab = 'all';
let editId = null;
let editSection = null;

// ── INIT ───────────────────────────────────────────────────────
window.addEventListener('DOMContentLoaded', async () => {
  DB = await DB_API.loadAllData();
  setupNav();
  render('dashboard');
  lucide.createIcons();
});

function setupNav() {
  document.querySelectorAll('.bn-item').forEach(a => {
    a.addEventListener('click', () => {
      document.querySelectorAll('.bn-item').forEach(x => x.classList.remove('active'));
      a.classList.add('active');
      render(a.dataset.view);
    });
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

// ── DB HELPERS ─────────────────────────────────────────────────
async function dbPut(section, data) {
  if (!data.id) data.id = crypto.randomUUID();
  await DB_API.put(section, data);
  DB = await DB_API.loadAllData();
}
async function dbUpdate(section, id, changes) {
  const existing = (DB[section]||[]).find(r=>r.id===id);
  if (!existing) return;
  await DB_API.put(section, { ...existing, ...changes });
  DB = await DB_API.loadAllData();
}
async function dbDelete(section, id) {
  await DB_API.remove(section, id);
  DB = await DB_API.loadAllData();
}

// ── FORMATTERS ─────────────────────────────────────────────────
function fmt(n) {
  return '$' + new Intl.NumberFormat('es-CO', { maximumFractionDigits:0 }).format(parseFloat(n)||0);
}
function fmtDate(d) {
  if (!d) return '—';
  return new Date(d+'T12:00:00').toLocaleDateString('es-CO',{day:'numeric',month:'short',year:'numeric'});
}
function fmtDateShort(d) {
  if (!d) return '—';
  return new Date(d+'T12:00:00').toLocaleDateString('es-CO',{day:'numeric',month:'short'});
}
function sum(arr, field) { return arr.reduce((a,r)=>a+(parseFloat(r[field])||0),0); }
function monthKey(d) { return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`; }
function monthLabel(d) { return d.toLocaleDateString('es-CO',{month:'long',year:'numeric'}); }
function daysUntil(s) {
  if (!s) return null;
  return Math.ceil((new Date(s+'T12:00:00')-new Date())/86400000);
}
function nextMonthDate(dateStr) {
  if (!dateStr) return null;
  const d = new Date(dateStr+'T12:00:00');
  d.setMonth(d.getMonth()+1);
  return d.toISOString().slice(0,10);
}
function catIcon(cat) {
  return {'Salario':'💼','Freelance':'💻','Honorarios':'🧾','Arriendo ingreso':'🏠','Dividendos':'📊','Bono':'🎁',
    'Alimentación':'🍽️','Transporte':'🚗','Salud':'💊','Educación':'📚','Entretenimiento':'🎬',
    'Ropa':'👕','Hogar':'🏠','Tecnología':'📱','Deporte':'⚽','Mascotas':'🐾','Arriendo gasto':'🔑',
    'Energía':'⚡','Agua':'💧','Gas':'🔥','Internet':'📡','Teléfono':'📞','TV/Streaming':'📺',
    'Celular':'📱','Suscripción':'🔄','Impuesto':'🏛️','Cuota':'💳',
    'Acciones':'📈','Fondos':'📊','CDT':'🏦','Cripto':'₿','Finca raíz':'🏢'}[cat]||'💸';
}
function parseMoney(str) {
  if (!str && str!==0) return 0;
  return parseFloat(String(str).replace(/[^0-9.,-]/g,'').replace(',','.'))||0;
}

// ── AMORTIZACIÓN ───────────────────────────────────────────────
function calcAmortizacion(monto, tasaMensual, numCuotas, cuotasPagadas=0) {
  const r=tasaMensual/100, n=numCuotas;
  const cuota=(!r||r===0)?(n>0?monto/n:0):monto*r*Math.pow(1+r,n)/(Math.pow(1+r,n)-1);
  let saldo=monto, totalInteres=0;
  for(let i=0;i<cuotasPagadas;i++){
    const im=saldo*r, cap=cuota-im;
    saldo=Math.max(0,saldo-cap); totalInteres+=im;
  }
  const interesSig=saldo*r, capitalSig=Math.max(0,cuota-interesSig);
  return{cuota,saldo,totalInteres,interesSig,capitalSig,totalPagar:cuota*n,totalInteresTotal:cuota*n-monto};
}

// ── DASHBOARD ──────────────────────────────────────────────────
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
  const alerts=getAlerts(7);
  const recent=[...DB.ingresos.map(r=>({...r,tipo:'inc'})),...DB.gastos.map(r=>({...r,tipo:'exp'}))]
    .filter(r=>r.fecha).sort((a,b)=>b.fecha.localeCompare(a.fecha)).slice(0,6);
  const hasData=DB.ingresos.length||DB.gastos.length;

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
    <div class="stats-row">
      <div class="stat-card"><div class="stat-icon green">🏦</div><div class="stat-label">Ahorros</div><div class="stat-value green">${fmt(sum(DB.ahorros,'monto'))}</div></div>
      <div class="stat-card"><div class="stat-icon blue">📈</div><div class="stat-label">Inversión</div><div class="stat-value blue">${fmt(sum(DB.inversiones,'monto_actual'))}</div></div>
      <div class="stat-card"><div class="stat-icon red">💳</div><div class="stat-label">Deuda</div><div class="stat-value red">${fmt(sum(DB.creditos,'saldo_pendiente'))}</div></div>
    </div>
    ${alerts.map(a=>`
      <div class="alert-banner ${a.cls}">
        <div class="alert-icon">${a.icon}</div>
        <div class="alert-text"><div class="alert-title">${a.title}</div><div class="alert-sub">${a.sub}</div></div>
        ${a.action?`<button class="alert-btn ${a.cls}" onclick="${a.onclick}">${a.action}</button>`:''}
      </div>`).join('')}
    ${hasData?`
      <div class="charts-grid">
        <div class="chart-card"><div class="chart-title">Ingresos vs Gastos</div><canvas id="ch-bars"></canvas></div>
        <div class="chart-card"><div class="chart-title">Por categoría</div><canvas id="ch-donut"></canvas></div>
      </div>`:''}
    <div class="section-title">Últimas transacciones<span class="section-link" onclick="navigate('movimientos')">Ver todas →</span></div>
    ${recent.length
      ?`<div class="tx-list">${recent.map(r=>txItem(r,r.tipo)).join('')}</div>`
      :emptyState('📋','Sin movimientos aún','Registra tu primer ingreso o gasto.','Registrar','openTypePicker()')}
    <div style="height:12px"></div>
    <button class="btn btn-gray btn-full" onclick="exportarCSV()"><i data-lucide="download"></i> Exportar datos CSV</button>
  `;
  if(hasData) setTimeout(()=>{drawBars();drawDonut();},50);
  lucide.createIcons();
}

function changeMonth(d){
  navMonth=new Date(navMonth.getFullYear(),navMonth.getMonth()+d,1);
  renderDashboard(); lucide.createIcons();
}

function getAlerts(days){
  const alerts=[];
  DB.creditos.forEach(c=>{
    if(!c.fecha_proximo_pago||parseFloat(c.saldo_pendiente)<=0)return;
    const d=daysUntil(c.fecha_proximo_pago);
    if(d!==null&&d<=days) alerts.push({cls:d<=2?'red':'orange',icon:d<=2?'🚨':'⏰',
      title:`Cuota ${c.nombre} — ${fmt(c.valor_cuota)}`,
      sub:d<=0?'Vencida':`Vence en ${d}d · ${fmtDate(c.fecha_proximo_pago)}`,
      action:'Pagar cuota',onclick:`pagarCuota('${c.id}')`});
  });
  DB.pagos_programados.filter(p=>!isPagadoEsteMes(p)&&p.fecha_pago).forEach(p=>{
    const d=daysUntil(p.fecha_pago);
    if(d!==null&&d<=days) alerts.push({cls:d<=2?'red':'orange',icon:d<=2?'🚨':'📅',
      title:`${p.descripcion} — ${fmt(p.monto)}`,
      sub:d<=0?'Vencido':`Vence en ${d}d · ${fmtDate(p.fecha_pago)}`,
      action:'Pagar',onclick:`pagarEsteMes('${p.id}')`});
  });
  return alerts;
}

// ── MOVIMIENTOS ────────────────────────────────────────────────
function renderMovimientos(){
  const el=document.getElementById('view-movimientos');
  const ym=monthKey(navMonth);
  let rows=movTab==='inc'?DB.ingresos.map(r=>({...r,tipo:'inc'}))
          :movTab==='exp'?DB.gastos.map(r=>({...r,tipo:'exp'}))
          :[...DB.ingresos.map(r=>({...r,tipo:'inc'})),...DB.gastos.map(r=>({...r,tipo:'exp'}))];
  rows=rows.filter(r=>r.fecha).sort((a,b)=>b.fecha.localeCompare(a.fecha));
  const totalInc=sum(DB.ingresos.filter(r=>(r.fecha||'').startsWith(ym)),'monto');
  const totalExp=sum(DB.gastos.filter(r=>(r.fecha||'').startsWith(ym)),'monto');

  el.innerHTML=`
    <div class="page-header">
      <div><div class="page-title">Movimientos</div><div class="page-sub">${rows.length} registros</div></div>
      <div class="page-header-right">
        <button class="btn btn-blue btn-sm" onclick="openSheet('ingresos')"><i data-lucide="plus"></i></button>
        <button class="btn btn-red btn-sm" onclick="openSheet('gastos')"><i data-lucide="plus"></i></button>
      </div>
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
      :emptyState('🔄','Sin movimientos','Registra ingresos y gastos aquí.','Registrar','openTypePicker()')}
  `;
  lucide.createIcons();
}

function setMovTab(tab){movTab=tab;renderMovimientos();lucide.createIcons();}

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
      <div class="tx-name">${r.descripcion||r.categoria||(isInc?'Ingreso':'Gasto')}</div>
      <div class="tx-meta">${r.categoria||'—'} · ${fmtDateShort(r.fecha)}</div>
    </div>
    ${btns}
    <div class="tx-amount ${tipo}">${isInc?'+':'-'}${fmt(r.monto)}</div>
  </div>`;
}

// ── CRÉDITOS ───────────────────────────────────────────────────
function renderCreditos(){
  const el=document.getElementById('view-creditos');
  const totalDeuda=sum(DB.creditos,'saldo_pendiente');
  el.innerHTML=`
    <div class="page-header">
      <div><div class="page-title">Créditos</div>
        <div class="page-sub">Deuda: <strong style="color:var(--red)">${fmt(totalDeuda)}</strong></div>
      </div>
      <button class="btn btn-blue btn-sm" onclick="openSheet('creditos')"><i data-lucide="plus"></i></button>
    </div>
    ${DB.creditos.length
      ?`<div class="credit-list">${DB.creditos.map(creditCard).join('')}</div>`
      :emptyState('💳','Sin créditos','Agrega monto, tasa y plazo —\nla cuota se calcula automáticamente.','Agregar',"openSheet('creditos')")}
  `;
  lucide.createIcons();
}

function creditCard(c){
  const monto=parseFloat(c.monto_total)||0, tasa=parseFloat(c.tasa_interes)||0;
  const nCuotas=parseInt(c.cuotas_totales)||0, pagadas=parseInt(c.cuotas_pagadas)||0;
  let saldo,cuota,interesSig,capitalSig;
  if(monto>0&&nCuotas>0){
    const am=calcAmortizacion(monto,tasa,nCuotas,pagadas);
    saldo=parseFloat(c.saldo_pendiente)||am.saldo; cuota=parseFloat(c.valor_cuota)||am.cuota;
    interesSig=saldo*(tasa/100); capitalSig=Math.max(0,cuota-interesSig);
  }else{
    saldo=parseFloat(c.saldo_pendiente)||0; cuota=parseFloat(c.valor_cuota)||0;
    interesSig=0; capitalSig=cuota;
  }
  const pagado=monto-saldo, pct=monto>0?Math.round((pagado/monto)*100):0;
  const color=pct>=70?'var(--green)':pct>=35?'var(--orange)':'var(--red)';
  const d=daysUntil(c.fecha_proximo_pago);
  const nextCls=d!==null&&saldo>0?(d<=2?'urgent':d<=10?'warn':''):'';
  const nextLabel=d!==null&&saldo>0?(d<=0?'¡Vencida!':d===0?'Hoy':`en ${d}d`):'';
  const cuotasRest=nCuotas-pagadas;
  const inicio=c.fecha_inicio?new Date(c.fecha_inicio+'T12:00:00'):null;
  const proxPago=c.fecha_proximo_pago?new Date(c.fecha_proximo_pago+'T12:00:00'):null;
  const fin=inicio&&nCuotas>0?new Date(inicio.getFullYear(),inicio.getMonth()+nCuotas,inicio.getDate()):null;
  const fmtD=d=>d.toLocaleDateString('es-CO',{day:'numeric',month:'short',year:'numeric'});

  return `<div class="credit-card">
    <div class="cc-header">
      <div><div class="cc-bank">${c.entidad||'Entidad'}</div><div class="cc-name">${c.nombre||'Crédito'}</div></div>
      <div class="cc-emoji">💳</div>
    </div>
    <div class="cc-progress-labels">
      <span>Pagado ${fmt(pagado)}</span>
      <span style="font-weight:700">${pct}%</span>
      <span>Saldo ${fmt(saldo)}</span>
    </div>
    <div class="cc-bar"><div class="cc-fill" style="width:${pct}%;background:${color}"></div></div>

    <div class="cc-stats">
      <div class="cc-stat"><div class="cc-stat-l">Cuota</div><div class="cc-stat-v">${fmt(cuota)}</div></div>
      <div class="cc-stat"><div class="cc-stat-l">Cuotas</div><div class="cc-stat-v">${pagadas}/${nCuotas||'—'}</div></div>
      <div class="cc-stat"><div class="cc-stat-l">Tasa</div><div class="cc-stat-v">${tasa?tasa+'%':'—'}</div></div>
    </div>

    ${saldo>0&&cuota>0?`
    <div class="amort-box">
      <div class="amort-title">Próxima cuota</div>
      <div class="amort-row">
        <div class="amort-item"><div class="amort-label">Interés</div><div class="amort-val red">${fmt(interesSig)}</div></div>
        <div class="amort-sep">+</div>
        <div class="amort-item"><div class="amort-label">Capital</div><div class="amort-val green">${fmt(capitalSig)}</div></div>
        <div class="amort-sep">=</div>
        <div class="amort-item"><div class="amort-label">Total</div><div class="amort-val blue">${fmt(cuota)}</div></div>
      </div>
      ${cuotasRest>0?`<div class="amort-footer">Quedan <strong>${cuotasRest}</strong> cuotas</div>`:''}
    </div>`:''}

    ${inicio||proxPago?`
    <div class="credit-timeline">
      <div class="ct-labels">
        <span>${inicio?`📅 Inicio<br><strong>${fmtD(inicio)}</strong>`:'&nbsp;'}</span>
        <span style="text-align:center">${proxPago&&saldo>0?`🔔<br><strong>${fmtD(proxPago)}</strong>${nextLabel?`<br><span class="${nextCls}">${nextLabel}</span>`:''}`:''}</span>
        <span style="text-align:right">${fin?`🏁 Fin<br><strong>${fmtD(fin)}</strong>`:'&nbsp;'}</span>
      </div>
      <div class="ct-bar"><div class="ct-fill" style="width:${pct}%;background:${color}">
        ${pct>10?`<span class="ct-pct">${pct}%</span>`:''}
      </div>${pct<=10?`<span class="ct-pct-out">${pct}%</span>`:''}</div>
      <div class="ct-sub">${pagadas} de ${nCuotas||'?'} · ${cuotasRest} restantes</div>
    </div>`:''}

    <div class="cc-actions">
      <button class="btn btn-gray btn-sm" onclick="editRow('creditos','${c.id}')"><i data-lucide="pencil"></i></button>
      <button class="btn btn-red btn-sm" onclick="deleteRow('creditos','${c.id}')"><i data-lucide="trash-2"></i></button>
      ${saldo>0
        ?`<button class="btn btn-green btn-sm" onclick="pagarCuota('${c.id}')"><i data-lucide="check-circle-2"></i> Pagar ${fmt(cuota)}</button>`
        :'<span class="badge badge-green" style="padding:6px 12px">✅ Saldado</span>'}
    </div>
  </div>`;
}

// ── PAGOS PROGRAMADOS ──────────────────────────────────────────
function isPagadoEsteMes(p){
  if(p.pagado==='Si') return true;
  if(!p.ultimo_pago) return false;
  return p.ultimo_pago.startsWith(monthKey(new Date()));
}

function renderPagos(){
  const el=document.getElementById('view-pagos');
  const pendientes=DB.pagos_programados.filter(p=>!isPagadoEsteMes(p));
  const totalPend=sum(pendientes,'monto');
  el.innerHTML=`
    <div class="page-header">
      <div>
        <div class="page-title">Pagos</div>
        <div class="page-sub">${pendientes.length>0
          ?`${pendientes.length} pendiente${pendientes.length===1?'':'s'} · <strong style="color:var(--red)">${fmt(totalPend)}</strong>`
          :'✅ Todo al día'}</div>
      </div>
      <button class="btn btn-blue btn-sm" onclick="openSheet('pagos_programados')"><i data-lucide="plus"></i></button>
    </div>
    ${DB.pagos_programados.length
      ?`<div class="pay-list">${DB.pagos_programados
          .sort((a,b)=>{const aP=isPagadoEsteMes(a),bP=isPagadoEsteMes(b);
            if(aP&&!bP)return 1;if(!aP&&bP)return-1;
            return(a.fecha_pago||'').localeCompare(b.fecha_pago||'');
          }).map(payItem).join('')}</div>`
      :emptyState('📅','Sin pagos programados',
          'Agrega arriendos, suscripciones o\ncualquier pago recurrente.',
          'Programar',"openSheet('pagos_programados')")}
  `;
  lucide.createIcons();
}

function payItem(p){
  const pagadoMes=isPagadoEsteMes(p), esUnica=p.recurrencia==='Única vez'||!p.recurrencia;
  const d=daysUntil(p.fecha_pago);
  let badgeCls='ok',badgeLabel='Pendiente';
  if(pagadoMes&&esUnica){badgeCls='paid';badgeLabel='Pagado ✓';}
  else if(pagadoMes){badgeCls='paid';badgeLabel='Pagado ✓';}
  else if(d!==null&&d<0){badgeCls='urgent';badgeLabel='Vencido';}
  else if(d!==null&&d<=3){badgeCls='urgent';badgeLabel=`${d}d`;}
  else if(d!==null&&d<=10){badgeCls='soon';badgeLabel=`${d}d`;}
  else if(d===null){badgeCls='gray';badgeLabel='—';}

  return`<div class="pay-item">
    <div class="pay-ico">${catIcon(p.categoria)}</div>
    <div class="pay-info">
      <div class="pay-name">${p.descripcion||'Pago'}</div>
      <div class="pay-date">${fmtDateShort(p.fecha_pago)} · ${p.recurrencia||'—'}
        ${p.ultimo_pago?`· <span style="color:var(--green);font-size:10px">Último: ${fmtDateShort(p.ultimo_pago)}</span>`:''}
      </div>
    </div>
    <div class="pay-actions">
      <button class="tx-btn edit" onclick="editRow('pagos_programados','${p.id}')"><i data-lucide="pencil"></i></button>
      <button class="tx-btn" onclick="deleteRow('pagos_programados','${p.id}')"><i data-lucide="trash-2"></i></button>
    </div>
    <div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px;min-width:0">
      <div style="display:flex;align-items:center;gap:8px">
        <span class="pay-badge ${badgeCls}">${badgeLabel}</span>
        <div class="pay-amount">${fmt(p.monto)}</div>
      </div>
      ${!pagadoMes
        ?`<button class="btn btn-green btn-sm" onclick="pagarEsteMes('${p.id}')"><i data-lucide="check"></i> ${esUnica?'Marcar pagado':'Pagar este mes'}</button>`
        :`<span style="font-size:11px;color:var(--green)">✓ Pagado este mes</span>`}
    </div>
  </div>`;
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
  lucide.createIcons();
}

function patriItem(r,ico,field,meta,extra=''){
  const section={sav:'ahorros',inv:'inversiones'}[ico];
  return`<div class="patr-item">
    <div class="patr-ico ${ico}">${ico==='sav'?'💵':'📊'}</div>
    <div class="patr-info">
      <div class="patr-name">${r.nombre||r.descripcion||'—'}</div>
      <div class="patr-meta">${meta}${(r.fecha_inicio||r.fecha)?' · '+fmtDateShort(r.fecha_inicio||r.fecha):''}</div>
    </div>
    <div class="patr-btns">
      <button class="tx-btn edit" onclick="editRow('${section}','${r.id}')"><i data-lucide="pencil"></i></button>
      <button class="tx-btn" onclick="deleteRow('${section}','${r.id}')"><i data-lucide="trash-2"></i></button>
    </div>
    <div class="patr-right"><div class="patr-val">${fmt(r[field])}</div>${extra}</div>
  </div>`;
}

// ── CHARTS ─────────────────────────────────────────────────────
function getLast6(){
  return Array.from({length:6},(_,i)=>{
    const d=new Date(navMonth.getFullYear(),navMonth.getMonth()-5+i,1);
    return monthKey(d);
  });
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
  const cats={};
  DB.gastos.forEach(g=>{const k=g.categoria||'Otro';cats[k]=(cats[k]||0)+(parseFloat(g.monto)||0);});
  const keys=Object.keys(cats).sort((a,b)=>cats[b]-cats[a]).slice(0,6);
  destroyChart('ch-donut');
  const ctx=document.getElementById('ch-donut');if(!ctx||!keys.length)return;
  charts['ch-donut']=new Chart(ctx,{type:'doughnut',
    data:{labels:keys,datasets:[{data:keys.map(k=>cats[k]),
      backgroundColor:['#007AFF','#34C759','#FF3B30','#FF9500','#AF52DE','#32ADE6'],
      borderWidth:3,borderColor:'#FFFFFF',hoverOffset:5}]},
    options:{responsive:true,maintainAspectRatio:true,cutout:'65%',plugins:{
      legend:{position:'bottom',labels:{color:'#6E6E73',font:{family:'Inter',size:10},padding:8,boxWidth:9}},
      tooltip:{backgroundColor:'#1D1D1F',padding:10,cornerRadius:8,callbacks:{label:ctx=>' '+fmt(ctx.parsed)}}
    }}});
}

// ── SHEET ──────────────────────────────────────────────────────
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
      <button class="type-mini" onclick="openSheet('creditos')"><span class="e">💳</span> Crédito</button>
      <button class="type-mini" onclick="openSheet('pagos_programados')"><span class="e">📅</span> Pago prog.</button>
      <button class="type-mini" onclick="openSheet('ahorros')"><span class="e">🏦</span> Ahorro</button>
      <button class="type-mini" onclick="openSheet('inversiones')"><span class="e">📈</span> Inversión</button>
    </div>
  `;
  document.getElementById('overlay').classList.remove('hidden');
  lucide.createIcons();
}

const GAS_CATS=['Alimentación','Transporte','Salud','Educación','Entretenimiento',
  'Ropa','Hogar','Tecnología','Deporte','Mascotas','Arriendo gasto',
  'Energía','Agua','Gas','Internet','Teléfono','TV/Streaming','Celular','Suscripción',
  'Cuota','Impuesto','Otro'];

const FORM_CFG={
  ingresos:{title:'💰 Ingreso',editTitle:'✏️ Editar ingreso',sub:'¿Cuánto recibiste?',fields:[
    {name:'monto',label:'Monto',type:'money',placeholder:'0',required:true},
    {name:'descripcion',label:'Descripción',type:'text',placeholder:'¿De dónde?',required:true},
    {name:'categoria',label:'Categoría',type:'select',options:['Salario','Freelance','Honorarios','Arriendo ingreso','Dividendos','Bono','Otro']},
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
  pagos_programados:{title:'📅 Pago programado',editTitle:'✏️ Editar pago',sub:'Pago recurrente o futuro',fields:[
    {name:'monto',label:'Monto',type:'money',placeholder:'0',required:true},
    {name:'descripcion',label:'Descripción',type:'text',placeholder:'¿Qué vas a pagar?',required:true},
    {name:'fecha_pago',label:'Fecha de pago',type:'date',required:true},
    {name:'categoria',label:'Categoría',type:'select',options:['Arriendo gasto','Cuota','Energía','Agua','Gas','Internet','Teléfono','TV/Streaming','Celular','Suscripción','Impuesto','Otro']},
    {name:'recurrencia',label:'Recurrencia',type:'select',options:['Única vez','Mensual','Bimestral','Trimestral','Semestral','Anual']},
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
      if(f.type==='money'){html+=buildField(f,row,'big');i++;}
      else{
        const next=cfg.fields[i+1];
        if(next&&next.type!=='money'){html+=`<div class="form-row">${buildField(f,row)}${buildField(next,row)}</div>`;i+=2;}
        else{html+=buildField(f,row);i++;}
      }
    }
    document.getElementById('sheet-body').innerHTML=`
      <div class="sheet-title">${row?cfg.editTitle:cfg.title}</div>
      <div class="sheet-sub">${cfg.sub}</div>
      <form id="sh-form" onsubmit="saveForm(event)">
        ${html}
        <div class="form-actions">
          <button type="button" class="btn btn-gray" onclick="closeSheet()">Cancelar</button>
          <button type="submit" class="btn btn-blue">${row?'Guardar cambios':'Guardar'}</button>
        </div>
      </form>`;
  }
  document.querySelectorAll('#sh-form input[type="date"]').forEach(inp=>{if(!inp.value)inp.value=new Date().toISOString().slice(0,10);});
  document.getElementById('overlay').classList.remove('hidden');
  lucide.createIcons();
}

function renderCreditoForm(row){
  const v=field=>row?(row[field]||''):'';
  document.getElementById('sheet-body').innerHTML=`
    <div class="sheet-title">${row?'✏️ Editar crédito':'💳 Nuevo crédito'}</div>
    <div class="sheet-sub">Fechas y cuota se calculan automáticamente</div>
    <form id="sh-form" onsubmit="saveFormCredito(event)">
      <div class="form-row">
        <div class="form-group"><label class="form-label">Nombre</label>
          <input type="text" name="nombre" class="form-control" value="${v('nombre')}" placeholder="Crédito libre" required></div>
        <div class="form-group"><label class="form-label">Banco</label>
          <input type="text" name="entidad" class="form-control" value="${v('entidad')}" placeholder="Bancolombia" required></div>
      </div>
      <div class="calc-box">
        <div class="calc-title">📐 Calculadora</div>
        <div class="form-group"><label class="form-label">Monto del crédito</label>
          <input type="text" inputmode="numeric" id="calc-monto" class="form-control amount" value="${v('monto_total')}" placeholder="0" oninput="recalcCredito()"></div>
        <div class="form-row">
          <div class="form-group"><label class="form-label">Tasa mensual (%)</label>
            <input type="text" inputmode="decimal" id="calc-tasa" class="form-control" value="${v('tasa_interes')}" placeholder="1.5" oninput="recalcCredito()"></div>
          <div class="form-group"><label class="form-label">Total cuotas</label>
            <input type="text" inputmode="numeric" id="calc-cuotas" class="form-control" value="${v('cuotas_totales')}" placeholder="36" oninput="recalcCredito()"></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label class="form-label">Fecha desembolso</label>
            <input type="date" id="calc-fecha-inicio" name="fecha_inicio" class="form-control" value="${v('fecha_inicio')}" onchange="recalcCredito()"></div>
          <div class="form-group"><label class="form-label">Cuotas pagadas</label>
            <input type="text" inputmode="numeric" id="calc-pagadas" name="cuotas_pagadas" class="form-control" value="${v('cuotas_pagadas')||'0'}" placeholder="0" oninput="recalcCredito()"></div>
        </div>
        <div id="calc-result" class="calc-result hidden"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label class="form-label">Cuota mensual <span style="color:var(--blue);font-size:9px">(auto)</span></label>
          <input type="text" name="valor_cuota" id="calc-cuota-out" class="form-control" value="${v('valor_cuota')}" readonly style="background:var(--blue-l);color:var(--blue);font-weight:700"></div>
        <div class="form-group"><label class="form-label">Próx. pago <span style="color:var(--blue);font-size:9px">(auto)</span></label>
          <input type="date" name="fecha_proximo_pago" id="calc-fecha-pago" class="form-control" value="${v('fecha_proximo_pago')}" readonly style="background:var(--blue-l);color:var(--blue);font-weight:700"></div>
      </div>
      <input type="hidden" name="monto_total" id="h-monto">
      <input type="hidden" name="tasa_interes" id="h-tasa">
      <input type="hidden" name="cuotas_totales" id="h-cuotas">
      <input type="hidden" name="saldo_pendiente" id="h-saldo">
      <div class="form-actions">
        <button type="button" class="btn btn-gray" onclick="closeSheet()">Cancelar</button>
        <button type="submit" class="btn btn-blue">${row?'Guardar':'Guardar crédito'}</button>
      </div>
    </form>`;
  const fi=document.getElementById('calc-fecha-inicio');
  if(fi&&!fi.value)fi.value=new Date().toISOString().slice(0,10);
  if(row)setTimeout(recalcCredito,100);
}

function recalcCredito(){
  const monto=parseMoney(document.getElementById('calc-monto')?.value);
  const tasa=parseFloat((document.getElementById('calc-tasa')?.value||'').replace(',','.'))||0;
  const cuotas=parseInt(document.getElementById('calc-cuotas')?.value)||0;
  const pagadas=parseInt(document.getElementById('calc-pagadas')?.value)||0;
  const fechaInicioStr=document.getElementById('calc-fecha-inicio')?.value;
  document.getElementById('h-monto').value=monto;
  document.getElementById('h-tasa').value=tasa;
  document.getElementById('h-cuotas').value=cuotas;
  if(fechaInicioStr&&cuotas>0){
    const inicio=new Date(fechaInicioStr+'T12:00:00');
    const proxPago=new Date(inicio); proxPago.setMonth(proxPago.getMonth()+pagadas);
    if(proxPago<=new Date())proxPago.setMonth(proxPago.getMonth()+1);
    const el=document.getElementById('calc-fecha-pago');
    if(el)el.value=proxPago.toISOString().slice(0,10);
  }
  if(!monto||!cuotas){document.getElementById('calc-result').classList.add('hidden');return;}
  const am=calcAmortizacion(monto,tasa,cuotas,pagadas);
  document.getElementById('calc-cuota-out').value=Math.round(am.cuota);
  document.getElementById('h-saldo').value=Math.round(am.saldo);
  const result=document.getElementById('calc-result');
  result.classList.remove('hidden');
  result.innerHTML=`
    <div class="calc-preview">
      <div class="calc-prev-item"><div class="calc-prev-l">Cuota</div><div class="calc-prev-v blue">${fmt(am.cuota)}</div></div>
      <div class="calc-prev-item"><div class="calc-prev-l">Total</div><div class="calc-prev-v">${fmt(am.totalPagar)}</div></div>
      <div class="calc-prev-item"><div class="calc-prev-l">Intereses</div><div class="calc-prev-v red">${fmt(am.totalInteresTotal)}</div></div>
      <div class="calc-prev-item"><div class="calc-prev-l">Saldo hoy</div><div class="calc-prev-v">${fmt(am.saldo)}</div></div>
    </div>`;
}

function buildField(f,row,size=''){
  const val=row?(row[f.name]??''):'';
  const cls=`form-control${size==='big'?' amount':''}`;
  const req=f.required?'required':'';
  if(f.type==='select')return`<div class="form-group"><label class="form-label">${f.label}</label>
    <select name="${f.name}" class="form-control" ${req}>${f.options.map(o=>`<option value="${o}"${o===val?' selected':''}>${o}</option>`).join('')}</select></div>`;
  if(f.type==='money')return`<div class="form-group"><label class="form-label">${f.label}</label>
    <input type="text" inputmode="numeric" name="${f.name}" class="${cls}" value="${val}" ${req} placeholder="${f.placeholder||'0'}"></div>`;
  return`<div class="form-group"><label class="form-label">${f.label}</label>
    <input type="${f.type}" name="${f.name}" class="${cls}" value="${val}" ${req} ${f.placeholder?`placeholder="${f.placeholder}"`:''} ></div>`;
}

function closeSheet(){
  document.getElementById('overlay').classList.add('hidden');
  editId=null;editSection=null;
}

async function saveForm(e){
  e.preventDefault();
  const data={};
  new FormData(document.getElementById('sh-form')).forEach((v,k)=>data[k]=v);
  ['monto','meta','monto_inicial','monto_actual'].forEach(k=>{if(data[k]!==undefined)data[k]=parseMoney(data[k]);});
  if(editId){await dbUpdate(editSection,editId,data);toast('✅ Guardado');}
  else{await dbPut(editSection,data);toast('✅ Registrado');}
  closeSheet();render(currentView);
}

async function saveFormCredito(e){
  e.preventDefault();
  const data={};
  new FormData(document.getElementById('sh-form')).forEach((v,k)=>data[k]=v);
  ['monto_total','valor_cuota','tasa_interes','saldo_pendiente','cuotas_totales','cuotas_pagadas'].forEach(k=>{
    if(data[k])data[k]=parseMoney(data[k]);
  });
  if(!data.saldo_pendiente||data.saldo_pendiente===0)data.saldo_pendiente=data.monto_total;
  if(editId){await dbUpdate('creditos',editId,data);toast('✅ Crédito actualizado');}
  else{await dbPut('creditos',data);toast('✅ Crédito registrado');}
  closeSheet();render(currentView);
}

// ── ACCIONES ───────────────────────────────────────────────────
function editRow(section,id){
  const row=(DB[section]||[]).find(r=>r.id===id);
  if(row)openSheet(section,row);
}

async function deleteRow(section,id){
  if(!confirm('¿Eliminar?'))return;
  await dbDelete(section,id);
  toast('🗑️ Eliminado');render(currentView);
}

async function pagarEsteMes(id){
  const p=DB.pagos_programados.find(x=>x.id===id); if(!p)return;
  const hoy=new Date().toISOString().slice(0,10);
  const esUnica=p.recurrencia==='Única vez'||!p.recurrencia;
  const updates={ultimo_pago:hoy};
  if(esUnica)updates.pagado='Si';
  else updates.fecha_pago=nextMonthDate(p.fecha_pago)||hoy;
  await dbUpdate('pagos_programados',id,updates);
  await dbPut('gastos',{fecha:p.fecha_pago||hoy,descripcion:p.descripcion||'Pago programado',
    monto:parseMoney(p.monto),categoria:p.categoria||'Otro',forma_pago:'Transferencia'});
  toast('✅ Pago registrado en Gastos');render(currentView);
}

async function pagarCuota(id){
  const c=DB.creditos.find(x=>x.id===id); if(!c)return;
  const monto=parseFloat(c.monto_total)||0, tasa=parseFloat(c.tasa_interes)||0;
  const nCuotas=parseInt(c.cuotas_totales)||0, pagadas=parseInt(c.cuotas_pagadas)||0;
  const cuota=parseFloat(c.valor_cuota)||0, saldo=parseFloat(c.saldo_pendiente)||0;
  let nuevoSaldo;
  if(monto>0&&nCuotas>0){const am=calcAmortizacion(monto,tasa,nCuotas,pagadas+1);nuevoSaldo=Math.max(0,am.saldo);}
  else nuevoSaldo=Math.max(0,saldo-cuota);
  await dbUpdate('creditos',id,{saldo_pendiente:Math.round(nuevoSaldo),cuotas_pagadas:pagadas+1,
    fecha_proximo_pago:nuevoSaldo>0?nextMonthDate(c.fecha_proximo_pago):c.fecha_proximo_pago});
  await dbPut('gastos',{fecha:new Date().toISOString().slice(0,10),descripcion:`Cuota: ${c.nombre}`,
    monto:cuota,categoria:'Cuota',forma_pago:'Débito'});
  toast(`💳 Cuota pagada · Saldo: ${fmt(nuevoSaldo)}`);render(currentView);
}

// ── EXPORT CSV ─────────────────────────────────────────────────
async function exportarCSV(){
  DB_API.STORES.forEach(s=>DB_API.exportCSV(s,DB[s]||[]));
  toast('📤 CSVs exportados');
}

// ── HELPERS ────────────────────────────────────────────────────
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
