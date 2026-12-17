// Prueba de seguridad del inicio de sesión con Supabase simulado
const p=require('puppeteer-core');
let fails=0; const ok=(c,m)=>{console.log((c?'✓ ':'✗ ')+m); if(!c)fails++;};
const HOST='https://zkffggqgitgsldxllavc.supabase.co';
const b64=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
let meta={clave_cambiada:false}; let calls={token:0,put:0,putBody:null};
const user=()=>({id:'11111111-1111-4111-8111-111111111111',aud:'authenticated',role:'authenticated',email:'ana@ejemplo.com',user_metadata:meta,app_metadata:{provider:'email'},created_at:'2026-12-01T00:00:00Z'});
const sess=()=>{const exp=Math.floor(Date.now()/1000)+3600;return {access_token:'h.'+b64({sub:user().id,exp,email:'ana@ejemplo.com',role:'authenticated',aud:'authenticated'})+'.s',token_type:'bearer',expires_in:3600,expires_at:exp,refresh_token:'r',user:user()};};
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'*'};
(async()=>{
const b=await p.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox'],headless:'new'});
const pg=await b.newPage(); await pg.setViewport({width:400,height:850});
await pg.setRequestInterception(true);
pg.on('request',r=>{const u=r.url();
  if(u.includes('config.js')) return r.respond({status:200,contentType:'application/javascript',body:`window.FINANZAS_CONFIG={supabaseUrl:'${HOST}',supabaseKey:'sb_publishable_x'};`});
  if(u.startsWith(HOST)){
    if(r.method()==='OPTIONS') return r.respond({status:200,headers:cors});
    const j=(s,o)=>r.respond({status:s,headers:cors,contentType:'application/json',body:JSON.stringify(o)});
    if(u.includes('/auth/v1/token')){calls.token++;const bd=JSON.parse(r.postData()||'{}');
      return bd.password==='Temporal123x'||bd.password==='NuevaClave99'?j(200,sess()):j(400,{code:'invalid_credentials',error_code:'invalid_credentials',msg:'Invalid login credentials'});}
    if(u.includes('/auth/v1/user')&&r.method()==='PUT'){calls.put++;const bd=JSON.parse(r.postData());calls.putBody=bd;meta={...meta,...bd.data};return j(200,user());}
    if(u.includes('/auth/v1/user')) return j(200,user());
    if(u.includes('/auth/v1/logout')) return r.respond({status:204,headers:cors});
    if(u.includes('/auth/v1/recover')) return j(200,{});
    if(u.includes('/rest/v1/')) return j(200,[]);
    return j(404,{});
  }
  if(!u.startsWith('http://localhost')) return r.abort(); r.continue(); });
const errs=[]; pg.on('pageerror',e=>errs.push(e.message));
const csp=[]; pg.on('console',m=>{if(/Content Security Policy|CSP/i.test(m.text()))csp.push(m.text())});
pg.on('dialog',d=>d.accept());
await pg.goto('http://localhost:3000/',{waitUntil:'networkidle0'});
const ev=s=>pg.evaluate(s); const W=ms=>new Promise(r=>setTimeout(r,ms||400));
ok(await ev(`!document.getElementById('login').classList.contains('hidden')`),'Sin sesión muestra el inicio');
ok(!(await ev(`document.getElementById('login').innerText`)).includes('Crear cuenta'),'Ya no hay botón "Crear cuenta"');
const login=async(pw)=>{await ev(`(()=>{const f=document.getElementById('login-form');f.email.value='ana@ejemplo.com';f.password.value='${pw}';f.requestSubmit();})()`);await W(600);return ev(`(document.getElementById('login-msg')||{}).textContent||''`);};
let m=await login('mala1'); ok(/quedan 4 intentos/.test(m),'Fallo 1: '+m);
for(let i=2;i<=4;i++) m=await login('mala'+i);
ok(/queda 1 intento/.test(m),'Fallo 4: '+m);
m=await login('mala5'); ok(/Espera 15 minutos/.test(m),'Fallo 5 bloquea: '+m);
const t0=calls.token; m=await login('Temporal123x'); ok(/Bloqueado/.test(m)&&calls.token===t0,'Bloqueado: ni siquiera intenta con la clave correcta: '+m);
// segundo bloqueo dura 30 min
await ev(`(()=>{const f=JSON.parse(localStorage.getItem('login-fallos'));f.hasta=0;localStorage.setItem('login-fallos',JSON.stringify(f));})()`);
for(let i=1;i<=5;i++) m=await login('otra'+i);
ok(/Espera 30 minutos/.test(m),'El segundo bloqueo se duplica: '+m);
await ev(`localStorage.removeItem('login-fallos')`);
// entrar con clave temporal -> obliga a cambiar
await login('Temporal123x');
ok(await ev(`!!document.getElementById('clave-form')`),'Con clave temporal pide crear una nueva');
const setc=async(a,b)=>{await ev(`(()=>{const f=document.getElementById('clave-form');f.p1.value='${a}';f.p2.value='${b}';f.requestSubmit();})()`);await W(600);return ev(`(document.getElementById('clave-msg')||{}).textContent||''`);};
m=await setc('NuevaClave99','NuevaClave98'); ok(/no coinciden/.test(m),'Rechaza si no coinciden');
m=await setc('corta1A','corta1A'); ok(/Mínimo 10/.test(m),'Rechaza clave corta');
m=await setc('sinmayuscula99','sinmayuscula99'); ok(/Mínimo 10/.test(m)&&calls.put===0,'Rechaza sin mayúscula');
await setc('NuevaClave99','NuevaClave99');
ok(calls.put===1&&calls.putBody.password==='NuevaClave99'&&calls.putBody.data.clave_cambiada===true,'Guarda la clave y marca clave_cambiada');
ok(await ev(`document.getElementById('login').classList.contains('hidden')`),'Entra a la app después de cambiarla');
ok(await ev(`localStorage.getItem('login-fallos')===null`),'Contador de fallos en cero tras entrar');
// inactividad
await ev(`localStorage.setItem('ultima-actividad',String(Date.now()-16*60000)); document.dispatchEvent(new Event('visibilitychange'))`); await W(500);
ok(await ev(`!!document.getElementById('bloqueo-form')`),'Tras 16 min sin uso pide la contraseña');
const unlock=async(pw)=>{await ev(`(()=>{const f=document.getElementById('bloqueo-form');f.password.value='${pw}';f.requestSubmit();})()`);await W(600);return ev(`(document.getElementById('bloqueo-msg')||document.getElementById('login-msg')||{}).textContent||''`);};
m=await unlock('mala'); ok(/quedan 4/.test(m),'Desbloqueo fallido cuenta intentos: '+m);
m=await unlock('NuevaClave99'); ok(await ev(`document.getElementById('login').classList.contains('hidden')`),'Desbloquea con la clave correcta');
// 5 fallos en desbloqueo cierran sesión
await ev(`localStorage.setItem('ultima-actividad',String(Date.now()-16*60000)); document.dispatchEvent(new Event('visibilitychange'))`); await W(500);
for(let i=1;i<=5;i++) m=await unlock('mala'+i);
ok(await ev(`!!document.getElementById('login-form')`)&&/sesión se cerró/.test(m),'5 fallos en el desbloqueo cierran la sesión: '+m);
// recarga con sesión cerrada y "olvidé"
await ev(`localStorage.removeItem('login-fallos')`);
await ev(`(()=>{document.getElementById('login-form').email.value='ana@ejemplo.com';olvideClave();})()`); await W(500);
m=await ev(`document.getElementById('login-msg').textContent`); ok(/Si ese correo está autorizado/.test(m),'Olvidé mi contraseña: '+m);
ok(csp.length===0,'Sin bloqueos de CSP '+csp.join(' | '));
console.log('ERRORES JS:',errs.length?errs:'ninguno'); console.log(fails?`FALLAN ${fails}`:'TODO OK');
await b.close(); process.exit(fails?1:0);
})();
