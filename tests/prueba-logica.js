const p=require('puppeteer-core');
let fails=0; const ok=(c,m)=>{console.log((c?'✓ ':'✗ ')+m); if(!c)fails++;};
(async()=>{
const b=await p.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox'],headless:'new'});
const pg=await b.newPage(); await pg.setViewport({width:400,height:850});
await pg.emulateTimezone('America/Bogota');
await pg.setRequestInterception(true);
pg.on('request',r=>{ if(r.url().includes('config.js')) r.respond({status:200,contentType:'application/javascript',body:"window.FINANZAS_CONFIG={supabaseUrl:'',supabaseKey:''};"}); else if(!r.url().startsWith('http://localhost')) r.abort(); else r.continue(); });
const errs=[]; pg.on('pageerror',e=>errs.push(e.message));
pg.on('dialog',d=>d.accept());
await pg.goto('http://localhost:3000/',{waitUntil:'networkidle0'});
const ev=s=>pg.evaluate(s); const W=ms=>new Promise(r=>setTimeout(r,ms||250));
const submit=async()=>{await ev(`document.querySelector('#sh-form [type=submit]').click()`);await W(300);};
const setv=(sel,v)=>pg.$eval(sel,(e,v)=>{e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))},v);
const hoy=await ev('hoyLocal()'); console.log('hoy local',hoy);
// Ingreso salario
await ev(`openSheet('ingresos')`); await setv('[name=monto]','5.000.000'); await setv('[name=descripcion]','Salario'); await setv('[name=fecha]',hoy); await submit();
// gasto manual
await ev(`openSheet('gastos')`); await setv('[name=monto]','150.000'); await setv('[name=descripcion]','Restaurante'); await submit();
let cx=await ev('resumenCaja()'); ok(cx.disponible===4850000,'Disponible tras ingreso 5M y gasto 150k = '+cx.disponible);
// pago fijo arriendo vence en 10 días, mensual siempre
await ev(`openSheet('pagos_programados')`); await setv('[name=monto]','1.200.000'); await setv('[name=descripcion]','Arriendo');
await setv('[name=fecha_pago]','2026-12-31'); await submit();
cx=await ev('resumenCaja()'); ok(cx.porPagar===1200000&&cx.quedaria===3650000,`Por pagar 1.2M, quedaría ${cx.quedaria}`);
const arr=await ev(`DB.pagos_programados[0].id`);
await ev(`openPagoProgramado('${arr}')`); await submit();
let a=await ev(`DB.pagos_programados.find(p=>p.id==='${arr}')`);
ok(a.fecha_pago==='2027-01-31','Arriendo 31-dic pasa a 31-ene: '+a.fecha_pago);
cx=await ev('resumenCaja()'); ok(cx.disponible===3650000&&cx.porPagar===0,`Tras pagar: disponible ${cx.disponible}, por pagar ${cx.porPagar}`);
ok(await ev(`DB.gastos.some(g=>g.descripcion==='Arriendo'&&g.monto===1200000&&g.fecha==='${hoy}')`),'Gasto de arriendo registrado hoy');
// avanzar de nuevo: 31 ene -> 28 feb -> 31 mar (ancla)
await ev(`openPagoProgramado('${arr}')`); await submit();
a=await ev(`DB.pagos_programados.find(p=>p.id==='${arr}')`); ok(a.fecha_pago==='2027-02-28','31-ene → 28-feb: '+a.fecha_pago);
await ev(`omitirPago('${arr}')`); await W();
a=await ev(`DB.pagos_programados.find(p=>p.id==='${arr}')`); ok(a.fecha_pago==='2027-03-31','Omitir: 28-feb → 31-mar (conserva el día 31): '+a.fecha_pago);
ok(await ev(`DB.gastos.filter(g=>g.descripcion==='Arriendo').length`)===2,'Omitir no crea gasto');
// deshacer último pago borrando su gasto (no es el último del historial porque omitir no agrega historial) 
const gLast=await ev(`(()=>{const p=DB.pagos_programados.find(p=>p.id==='${arr}');const h=p.historial[p.historial.length-1].id;return DB.gastos.find(g=>g.origen&&g.origen.hist===h).id})()`);
await ev(`deleteRow('gastos','${gLast}')`); await W(400);
a=await ev(`DB.pagos_programados.find(p=>p.id==='${arr}')`);
ok(a.fecha_pago==='2027-01-31'&&a.historial.length===1,'Borrar el gasto deshace el pago: fecha '+a.fecha_pago+', historial '+a.historial.length);
cx=await ev('resumenCaja()'); ok(cx.disponible===3650000,'Disponible vuelve a subir: '+cx.disponible);
// Pago con número de pagos = 2
await ev(`openSheet('pagos_programados')`); await setv('[name=monto]','80.000'); await setv('[name=descripcion]','Curso');
await setv('[name=fecha_pago]','2026-12-20'); await pg.select('[name=duracion]','Un número de pagos'); await ev(`aplicarShowIf()`); await setv('[name=veces_total]','2'); await submit();
const cur=await ev(`DB.pagos_programados.find(p=>p.descripcion==='Curso').id`);
await ev(`openPagoProgramado('${cur}')`); await submit(); await ev(`openPagoProgramado('${cur}')`); await submit();
a=await ev(`DB.pagos_programados.find(p=>p.id==='${cur}')`); ok(a.pagado==='Si'&&a.veces_pagadas===2,'Curso termina tras 2 pagos');
// Mercado variable quincenal hasta fecha
await ev(`openSheet('pagos_programados')`); await setv('[name=monto]','400.000'); await setv('[name=descripcion]','Mercado'); await pg.select('[name=tipo_monto]','Variable');
await setv('[name=fecha_pago]','2026-12-01'); await pg.select('[name=recurrencia]','Quincenal'); await ev(`aplicarShowIf()`);
await pg.select('[name=duracion]','Hasta una fecha'); await ev(`aplicarShowIf()`); await setv('[name=fecha_fin]','2026-12-31'); await submit();
cx=await ev('resumenCaja()'); ok(cx.porPagar===1200000,'Mercado 1, 16 y 31 dic: por pagar '+cx.porPagar);
const mer=await ev(`DB.pagos_programados.find(p=>p.descripcion==='Mercado').id`);
let al=await ev(`getAlerts(7).map(a=>a.title)`); ok(al.some(t=>t.startsWith('Mercado')),'Mercado vencido aparece en avisos');
await ev(`olvidarAviso('pagos_programados','${mer}')`); await W();
al=await ev(`getAlerts(7).map(a=>a.title)`); ok(!al.some(t=>t.startsWith('Mercado')),'Olvidar quita el aviso');
await ev(`openPagoProgramado('${mer}')`); await setv('[name=monto]','385.500'); await submit();
a=await ev(`DB.pagos_programados.find(p=>p.id==='${mer}')`); ok(a.fecha_pago==='2026-12-16'&&a.monto===385500&&!a.olvidado,'Mercado: siguiente 16-dic, sugiere 385.500, aviso vuelve');
await ev(`openPagoProgramado('${mer}')`); await setv('[name=monto]','410.000'); await submit();
a=await ev(`DB.pagos_programados.find(p=>p.id==='${mer}')`); ok(a.pagado!=='Si'&&a.fecha_pago==='2026-12-31','Mercado sigue activo hasta el 31-dic ('+a.fecha_pago+')');
await ev(`openPagoProgramado('${mer}')`); await setv('[name=monto]','390.000'); await submit();
a=await ev(`DB.pagos_programados.find(p=>p.id==='${mer}')`); ok(a.pagado==='Si','Mercado termina después del pago del 31-dic');
// Crédito banco 12M, 1.8% mensual, 24 cuotas, sin pagos
await ev(`openSheet('creditos')`); await setv('[name=nombre]','Moto'); await setv('[name=entidad]','Davivienda');
await setv('#cr-monto','12.000.000'); await setv('#cr-tasa','1,8'); await setv('#cr-cuotas','24'); await setv('#cr-inicio','2026-11-30'); await submit();
const cid=await ev(`DB.creditos.find(c=>c.nombre==='Moto').id`);
let c=await ev(`(()=>{const c=DB.creditos.find(c=>c.id==='${cid}');const i=creditInfo(c);return {c,i:{saldo:i.saldo,cuota:i.cuota,rest:i.restantes,fin:i.fin}}})()`);
const cuotaEsperada=12000000*0.018*Math.pow(1.018,24)/(Math.pow(1.018,24)-1);
ok(Math.abs(c.c.valor_cuota-Math.round(cuotaEsperada))<=1,'Cuota '+c.c.valor_cuota+' ≈ '+Math.round(cuotaEsperada));
ok(c.c.fecha_proximo_pago==='2026-12-30'&&c.i.rest===24&&c.i.fin==='2028-11-30','Próximo 30-dic, 24 cuotas, fin 30-nov-2028: '+c.c.fecha_proximo_pago+' '+c.i.rest+' '+c.i.fin);
const disp0=(await ev('resumenCaja()')).disponible;
await ev(`openPagoCredito('${cid}')`); await submit();
c=await ev(`DB.creditos.find(c=>c.id==='${cid}')`);
const h=c.historial[0];
ok(h.interes===216000&&Math.abs(h.capital-(c.valor_cuota-216000))<=1,'Cuota 1: interés 216.000, capital '+h.capital);
ok(c.saldo_pendiente===Math.round(12000000-h.capital)&&c.cuotas_pagadas===1&&c.fecha_proximo_pago==='2027-01-30','Saldo '+c.saldo_pendiente+', 1 pagada, próximo 30-ene');
ok((await ev('resumenCaja()')).disponible===disp0-c.valor_cuota,'La cuota se descuenta del disponible');
// abono reduciendo plazo
const before=await ev(`creditInfo(DB.creditos.find(c=>c.id==='${cid}'))`);
await ev(`openAbono('${cid}')`); await setv('[name=monto]','3.000.000'); await submit();
const after=await ev(`creditInfo(DB.creditos.find(c=>c.id==='${cid}'))`);
ok(after.saldo===Math.round(before.saldo-3000000)&&after.restantes<before.restantes&&after.cuota===before.cuota,`Abono 3M plazo: ${before.restantes}→${after.restantes} cuotas, misma cuota`);
ok(after.plan.interes<before.plan.interes,'Abono reduce intereses: ahorro '+Math.round(before.plan.interes-after.plan.interes));
// deshacer abono
const gAb=await ev(`DB.gastos.find(g=>g.descripcion==='Abono: Moto').id`);
await ev(`deleteRow('gastos','${gAb}')`); await W(400);
const und=await ev(`creditInfo(DB.creditos.find(c=>c.id==='${cid}'))`);
ok(und.saldo===before.saldo&&und.restantes===before.restantes,'Borrar el abono lo deshace: saldo '+und.saldo);
// abono reduciendo cuota
await ev(`openAbono('${cid}')`); await setv('[name=monto]','3.000.000'); await pg.select('[name=modo]','cuota'); await submit();
const ac=await ev(`creditInfo(DB.creditos.find(c=>c.id==='${cid}'))`);
ok(ac.restantes===before.restantes&&ac.cuota<before.cuota,`Abono cuota: ${Math.round(before.cuota)}→${Math.round(ac.cuota)}, mismas ${ac.restantes} cuotas`);
// préstamo persona sin interés, sin cuotas
await ev(`openSheet('creditos')`); await pg.select('#cr-tipo','debo'); await setv('[name=nombre]','Préstamo'); await setv('[name=entidad]','Ana'); await setv('#cr-monto','1.000.000'); await submit();
const pid=await ev(`DB.creditos.find(c=>c.entidad==='Ana').id`);
await ev(`openPagoCredito('${pid}')`); await setv('[name=monto]','400.000'); await submit();
c=await ev(`DB.creditos.find(c=>c.id==='${pid}')`); ok(c.saldo_pendiente===600000,'Préstamo de Ana: pago 400k deja 600k');
await ev(`openPagoCredito('${pid}')`); await setv('[name=monto]','600.000'); await submit();
c=await ev(`creditInfo(DB.creditos.find(c=>c.id==='${pid}'))`); ok(c.saldo===0,'Préstamo de Ana saldado');
// me deben
await ev(`openSheet('creditos')`); await pg.select('#cr-tipo','me'); await setv('[name=nombre]','Le presté'); await setv('#cr-monto','500.000'); await setv('[name=entidad]','Luis'); await setv('#cr-cuotas','2');
await submit();
const mid=await ev(`DB.creditos.find(c=>c.entidad==='Luis').id`);
const ing0=await ev(`DB.ingresos.length`);
await ev(`openPagoCredito('${mid}')`); await submit();
ok(await ev(`DB.ingresos.length`)===ing0+1,'Pago de Luis entra como ingreso');
const deuda=await ev(`DB.creditos.filter(c=>c.direccion!=='Me deben').reduce((a,c)=>a+creditInfo(c).saldo,0)`);
await ev(`navigate('dashboard')`); await W(300);
const txt=await ev(`document.querySelector('.stats-row').innerText`);
ok(txt.includes(new Intl.NumberFormat('es-CO').format(Math.round(deuda))),'Deuda del inicio no incluye lo que me deben');
// balance del mes = ingresos - gastos
const bal=await ev(`(()=>{const ym=monthKey(new Date());return sum(DB.ingresos.filter(r=>r.fecha.startsWith(ym)),'monto')-sum(DB.gastos.filter(r=>r.fecha.startsWith(ym)),'monto')})()`);
const hero=await ev(`document.querySelector('.hero-amount').innerText`);
ok(hero.replace(/\D/g,'')===String(Math.abs(Math.round(bal))),'Balance del mes '+hero);
await pg.screenshot({path:'/tmp/d1.png',fullPage:true});
// parseMoney extremos
ok(await ev(`[parseMoney('1.500.000'),parseMoney('1,5'),parseMoney('$ 2.350.000,50'),parseMoney('12'),parseMoney('0,018')].join('|')`)==='1500000|1.5|2350000.5|12|0.018','parseMoney');
console.log('ERRORES JS:',errs.length?errs:'ninguno'); console.log(fails?`${fails} FALLAS`:'TODO OK');
await b.close();
})();
