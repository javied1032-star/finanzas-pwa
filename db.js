// ── IndexedDB wrapper ──────────────────────────────────────────
const DB_NAME    = 'MisFinanzas';
const DB_VERSION = 1;
const STORES     = ['ingresos','gastos','ahorros','inversiones','creditos','pagos_programados'];

let _db = null;

function openDB() {
  if (_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      STORES.forEach(name => {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: 'id', autoIncrement: false });
        }
      });
    };
    req.onsuccess = e => { _db = e.target.result; resolve(_db); };
    req.onerror   = () => reject(req.error);
  });
}

function tx(store, mode = 'readonly') {
  return _db.transaction(store, mode).objectStore(store);
}

function getAll(store) {
  return openDB().then(db => new Promise((res, rej) => {
    const r = tx(store).getAll();
    r.onsuccess = () => res(r.result);
    r.onerror   = () => rej(r.error);
  }));
}

function put(store, row) {
  if (!row.id) row.id = crypto.randomUUID();
  return openDB().then(db => new Promise((res, rej) => {
    const r = tx(store,'readwrite').put(row);
    r.onsuccess = () => res(row);
    r.onerror   = () => rej(r.error);
  }));
}

function remove(store, id) {
  return openDB().then(db => new Promise((res, rej) => {
    const r = tx(store,'readwrite').delete(id);
    r.onsuccess = () => res();
    r.onerror   = () => rej(r.error);
  }));
}

async function loadAllData() {
  await openDB();
  const results = {};
  await Promise.all(STORES.map(async s => { results[s] = await getAll(s); }));
  return results;
}

// Exportar a CSV (descarga)
function exportCSV(section, rows) {
  if (!rows.length) return;
  const keys = Object.keys(rows[0]);
  const csv  = [keys.join(','), ...rows.map(r => keys.map(k => JSON.stringify(r[k]??'')).join(','))].join('\n');
  const blob = new Blob([csv], { type:'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `finanzas-${section}-${new Date().toISOString().slice(0,10)}.csv`;
  a.click();
}

window.DB_API = { loadAllData, put, remove, exportCSV, STORES };
