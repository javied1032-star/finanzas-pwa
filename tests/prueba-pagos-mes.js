const p=require('puppeteer-core');
let fails=0; const ok=(c,m)=>{console.log((c?'✓ ':'✗ ')+m); if(!c)fails++;};
(async()=>{
const b=await p.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox'],headless:'new'});
const pg=await b.newPage(); await pg.setViewport({width:400,height:850,deviceScaleFactor:2});
await pg.emulateTimezone('America/Bogota');
await pg.setRequestInterception(true);
pg.on('request',r=>{ if(r.url().includes('config.js')) r.respond({status:200,contentType:'application/javascript',body:"window.FINANZAS_CONFIG={supabaseUrl:'',supabaseKey:''};"}); else if(!r.url().startsWith('http://localhost')) r.abort(); else r.continue(); });
const errs=[]; pg.on('pageerror',e=>errs.push(e.message));
pg.on('dialog',d=>d.accept());
await pg.goto('http://localhost:3000/',{waitUntil:'networkidle0'});
const ev=s=>pg.evaluate(s); const W=ms=>new Promise(r=>setTimeout(r,ms||300));
const submit=async()=>{await ev(`document.querySelector('#sh-form [type=submit]').click()`);await W(350);};
const setv=(sel,v)=>pg.$eval(sel,(e,v)=>{e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))},v);
const hoy=await ev('hoyLocal()'); const mes0=hoy.slice(0,7); console.log('hoy',hoy);
await ev(`openSheet('ingresos')`); await setv('[name=monto]','5.000.000'); await setv('[name=descripcion]','Salario'); await setv('[name=fecha]',hoy); await submit();
await ev(`openSheet('pagos_programados')`); await setv('[name=monto]','1.200.000'); await setv('[name=descripcion]','Arriendo'); await setv('[name=fecha_pago]','2026-12-31'); await submit();
await ev(`openSheet('pagos_programados')`); await setv('[name=monto]','90.000'); await setv('[name=descripcion]','Internet'); await setv('[name=fecha_pago]','2026-12-20'); await submit(); // vencido
await ev(`openSheet('creditos')`); await setv('[name=nombre]','Moto'); await setv('[name=entidad]','Davivienda');
await setv('#cr-monto','12.000.000'); await setv('#cr-tasa','1,8'); await setv('#cr-cuotas','24'); await setv('#cr-inicio','2026-12-30'); await submit();
const cid=await ev(`DB.creditos[0].id`); const cuota=await ev(`Math.round(creditInfo(DB.creditos[0]).cuota)`);
console.log('credito prox', await ev(`DB.creditos[0].fecha_proximo_pago`), 'cuota', cuota);
let g=await ev('pendientesPorMes()');
ok(g.length===6,'6 meses de pendientes: '+g.map(x=>x.mes).join(','));
ok(g[0].mes===mes0,'Primer grupo es este mes');
ok(g[0].items.some(i=>i.nombre==='Internet'&&i.vencido),'Internet vencido aparece en este mes');
const ene=g.find(x=>x.mes==='2027-01');
ok(ene&&ene.items.filter(i=>i.nombre==='Arriendo').length===1&&ene.items.filter(i=>i.nombre.startsWith('Cuota')).length===1,'Enero: 1 arriendo + 1 cuota');
ok(Math.abs(ene.total-(1200000+90000+cuota))<=2,`Total enero ${ene.total} = arriendo+internet+cuota`);
// pagar arriendo y deshacer
let disp0=(await ev('resumenCaja()')).disponible;
const arr=await ev(`DB.pagos_programados.find(p=>p.descripcion==='Arriendo').id`);
await ev(`openPagoProgramado('${arr}')`); await submit();
let cx=await ev('resumenCaja()'); ok(cx.disponible===disp0-1200000,'Pagar arriendo descuenta 1.2M del disponible: '+cx.disponible);
ok(await ev(`DB.pagos_programados.find(p=>p.id==='${arr}').fecha_pago`)==='2027-01-31','Arriendo pasa a 31-ene');
await ev(`render('pagos')`); await W();
ok(await ev(`!!document.querySelector('[onclick="openHistorialPago(\\'${arr}\\')"]')`),'Botón de historial visible en el arriendo');
await ev(`openHistorialPago('${arr}')`); await W();
await ev(`document.querySelector('#sheet-body button[onclick^="deshacerUltimoPago"]').click()`); await W(500);
cx=await ev('resumenCaja()'); ok(cx.disponible===disp0,'Deshacer devuelve el dinero: '+cx.disponible);
ok(await ev(`DB.pagos_programados.find(p=>p.id==='${arr}').fecha_pago`)==='2026-12-31','Arriendo vuelve al 31-dic');
ok(await ev(`!DB.gastos.some(g=>g.descripcion==='Arriendo')`),'El gasto del arriendo se borró');
// pagar cuota y deshacer desde tabla
await ev(`openPagoCredito('${cid}')`); await submit();
cx=await ev('resumenCaja()'); ok(cx.disponible===disp0-cuota,'Pagar cuota descuenta '+cuota);
let c=await ev(`DB.creditos[0]`); ok(c.cuotas_pagadas===1,'Cuota 1 pagada');
await ev(`openTablaCredito('${cid}')`); await W();
await ev(`document.querySelector('#sheet-body button[onclick^="deshacerUltimoPago"]').click()`); await W(500);
c=await ev(`DB.creditos[0]`); cx=await ev('resumenCaja()');
ok(c.cuotas_pagadas===0&&c.saldo_pendiente===12000000&&(c.historial||[]).length===0&&cx.disponible===disp0,`Deshacer cuota: pagadas ${c.cuotas_pagadas}, saldo ${c.saldo_pendiente}, disponible ${cx.disponible}`);
// vista
await ev(`navigate('pagos')`); await W(400);
ok(await ev(`document.querySelectorAll('.mes-card').length`)===6,'Vista muestra 6 meses');
await W(3500); await pg.screenshot({path:'/tmp/pagos-mes.png'});
console.log('ERRORES JS:',errs.length?errs:'ninguno'); console.log(fails?`FALLAN ${fails}`:'TODO OK');
await b.close(); process.exit(fails?1:0);
})();
