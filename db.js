// ── Datos: IndexedDB local + sincronización con Supabase ───────
// Cada registro se guarda primero en el dispositivo (funciona sin internet) y queda marcado
// como pendiente (_dirty). sync() sube los pendientes a la tabla "registros" y baja lo que
// cambió en otros dispositivos. Gana el cambio más reciente (updated_at).
const DB_NAME    = 'MisFinanzas';
const DB_VERSION = 2;
const STORES     = ['ingresos','gastos','ahorros','inversiones','creditos','pagos_programados'];
const META       = 'meta';

let _db = null;

function uuid() {
  if (crypto.randomUUID) { try { return crypto.randomUUID(); } catch (e) {} }
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}

function openDB() {
  if (_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      STORES.forEach(name => {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
      });
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
    };
    req.onsuccess = e => { _db = e.target.result; resolve(_db); };
    req.onerror   = () => reject(req.error);
  });
}

function reqP(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function store(name, mode = 'readonly') { const db = await openDB(); return db.transaction(name, mode).objectStore(name); }

async function rawAll(name)        { return reqP((await store(name)).getAll()); }
async function rawGet(name, id)    { return reqP((await store(name)).get(id)); }
async function rawPut(name, row)   { return reqP((await store(name, 'readwrite')).put(row)); }
async function metaGet(key)        { return reqP((await store(META)).get(key)); }
async function metaSet(key, value) { return reqP((await store(META, 'readwrite')).put(value, key)); }

function limpio(row) {
  const o = {};
  for (const k in row) if (!k.startsWith('_')) o[k] = row[k];
  return o;
}

async function getAll(name) {
  return (await rawAll(name)).filter(r => !r._deleted).map(limpio);
}

async function put(name, row) {
  const r = { ...limpio(row) };
  if (!r.id) r.id = uuid();
  r.updated_at = new Date().toISOString();
  r._dirty = 1;
  await rawPut(name, r);
  scheduleSync();
  return limpio(r);
}

async function remove(name, id) {
  const r = (await rawGet(name, id)) || { id };
  r._deleted = true; r._dirty = 1; r.updated_at = new Date().toISOString();
  await rawPut(name, r);
  scheduleSync();
}

async function loadAllData() {
  await openDB();
  const results = {};
  await Promise.all(STORES.map(async s => { results[s] = await getAll(s); }));
  return results;
}

async function clearLocal() {
  const db = await openDB();
  await Promise.all([...STORES, META].map(s => reqP(db.transaction(s, 'readwrite').objectStore(s).clear())));
}

// ── Supabase ───────────────────────────────────────────────────
const CFG = window.FINANZAS_CONFIG || {};
const sb = (CFG.supabaseUrl && CFG.supabaseKey && window.supabase)
  ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, { auth: { persistSession: true, autoRefreshToken: true } })
  : null;

let syncState = { status: sb ? 'idle' : 'local', last: null, error: null };
let _syncTimer = null, _syncing = null;
const listeners = new Set();
function emit() { listeners.forEach(fn => { try { fn(syncState); } catch (e) {} }); }
function setSync(p) { syncState = { ...syncState, ...p }; emit(); }

function scheduleSync(ms = 1500) {
  if (!sb) return;
  clearTimeout(_syncTimer);
  _syncTimer = setTimeout(() => sync().catch(() => {}), ms);
}

async function currentUser() {
  if (!sb) return null;
  const { data } = await sb.auth.getSession();
  return data.session?.user || null;
}

async function sync() {
  if (!sb) return { changed: false };
  if (_syncing) return _syncing;
  _syncing = (async () => {
    const user = await currentUser();
    if (!user) return { changed: false };
    if (!navigator.onLine) { setSync({ status: 'offline' }); return { changed: false }; }
    setSync({ status: 'syncing', error: null });
    try {
      // 1) Subir pendientes (también registros antiguos sin updated_at)
      const pend = [];
      for (const s of STORES) {
        for (const r of await rawAll(s)) {
          if (r._dirty || !r.updated_at) {
            if (!r.updated_at) r.updated_at = new Date().toISOString();
            pend.push({ s, r });
          }
        }
      }
      for (let i = 0; i < pend.length; i += 200) {
        const lote = pend.slice(i, i + 200);
        const { error } = await sb.from('registros').upsert(lote.map(({ s, r }) => ({
          id: r.id, user_id: user.id, seccion: s, data: limpio(r),
          updated_at: r.updated_at, deleted: !!r._deleted
        })));
        if (error) throw error;
        for (const { s, r } of lote) {
          const actual = await rawGet(s, r.id);
          if (actual && actual.updated_at === r.updated_at) { delete actual._dirty; await rawPut(s, actual); }
          else if (!actual) { /* nada */ }
        }
      }
      // 2) Bajar todo lo del usuario y quedarse con lo más reciente
      let changed = false, from = 0;
      const PAGE = 1000;
      while (true) {
        const { data, error } = await sb.from('registros')
          .select('id,seccion,data,updated_at,deleted').order('id').range(from, from + PAGE - 1);
        if (error) throw error;
        for (const row of data) {
          if (!STORES.includes(row.seccion)) continue;
          const local = await rawGet(row.seccion, row.id);
          const remotoNuevo = !local
            || (!local._dirty && local.updated_at !== row.updated_at)
            || (local._dirty && row.updated_at > local.updated_at);
          if (remotoNuevo) {
            await rawPut(row.seccion, { ...row.data, id: row.id, updated_at: row.updated_at, ...(row.deleted ? { _deleted: true } : {}) });
            changed = true;
          }
        }
        if (data.length < PAGE) break;
        from += PAGE;
      }
      const last = new Date();
      await metaSet('lastSync', last.toISOString());
      setSync({ status: 'ok', last });
      return { changed };
    } catch (e) {
      console.error('sync', e);
      setSync({ status: 'error', error: e.message || String(e) });
      return { changed: false };
    }
  })();
  try { return await _syncing; } finally { _syncing = null; }
}

async function signIn(email, password) {
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
  await prepararUsuario(data.user);
  return data.user;
}

async function signUp(email, password) {
  const { data, error } = await sb.auth.signUp({ email, password,
    options: { emailRedirectTo: location.origin + location.pathname } });
  if (error) throw error;
  if (data.session) await prepararUsuario(data.user);
  return data;
}

// Si en este dispositivo había datos de otra cuenta, se borran antes de bajar los nuevos.
async function prepararUsuario(user) {
  const anterior = await metaGet('userId');
  if (anterior && anterior !== user.id) await clearLocal();
  await metaSet('userId', user.id);
}

async function signOut() {
  await sync().catch(() => {});
  await sb.auth.signOut();
  await clearLocal();
}

async function pendientes() {
  let n = 0;
  for (const s of STORES) n += (await rawAll(s)).filter(r => r._dirty).length;
  return n;
}

// ── Copias y exportación ───────────────────────────────────────
function download(name, content, type) {
  const blob = new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function csvCell(v) {
  if (v == null) return '';
  if (typeof v === 'object') v = JSON.stringify(v);
  v = String(v);
  return /[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
}

function toCSV(rows) {
  const keys = [...new Set(rows.flatMap(r => Object.keys(r)))];
  return [keys.join(','), ...rows.map(r => keys.map(k => csvCell(r[k])).join(','))].join('\n');
}

async function importBackup(obj) {
  if (!obj || typeof obj !== 'object' || !obj.datos) throw new Error('El archivo no es una copia de MisFinanzas');
  let n = 0;
  for (const s of STORES) {
    for (const row of (obj.datos[s] || [])) {
      if (!row || typeof row !== 'object') continue;
      const local = row.id ? await rawGet(s, row.id) : null;
      if (local && !local._deleted && (local.updated_at || '') >= (row.updated_at || '')) continue;
      await rawPut(s, { ...limpio(row), id: row.id || uuid(), updated_at: row.updated_at || new Date().toISOString(), _dirty: 1 });
      n++;
    }
  }
  scheduleSync(100);
  return n;
}

window.DB_API = {
  STORES, uuid, loadAllData, put, remove, sync, scheduleSync, importBackup, toCSV, download,
  pendientes, signIn, signUp, signOut, currentUser,
  get enabled() { return !!sb; },
  get client() { return sb; },
  get syncState() { return syncState; },
  onSync(fn) { listeners.add(fn); return () => listeners.delete(fn); }
};
