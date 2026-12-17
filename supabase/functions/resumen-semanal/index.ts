// Edge Function "resumen-semanal": arma un resumen de la semana con DeepSeek.
// La llama la app con la sesión del usuario: solo lee sus propios datos (RLS) y guarda el
// resultado en la tabla "resumenes". La clave de DeepSeek vive en el secreto DEEPSEEK_API_KEY,
// nunca en la página.
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const n = (v: unknown) => {
  const x = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(x) ? x : 0;
};
const addDays = (iso: string, d: number) => {
  const [y, m, dd] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, dd + d));
  return t.toISOString().slice(0, 10);
};
const entre = (f: unknown, a: string, b: string) => typeof f === 'string' && f >= a && f <= b;
const redondo = (x: number) => Math.round(x);

// Resume los registros en cifras pequeñas: es lo único que se envía a DeepSeek.
export function armarDatos(rows: any[], hasta: string) {
  const por: Record<string, any[]> = {};
  for (const r of rows) (por[r.seccion] ??= []).push(r.data);
  const ingresos = por.ingresos ?? [], gastos = por.gastos ?? [];
  const desde = addDays(hasta, -6);
  const antDesde = addDays(hasta, -13), antHasta = addDays(hasta, -7);
  const mes = hasta.slice(0, 7);

  const gSem = gastos.filter(g => entre(g.fecha, desde, hasta));
  const iSem = ingresos.filter(i => entre(i.fecha, desde, hasta));
  const gAnt = gastos.filter(g => entre(g.fecha, antDesde, antHasta));
  const cat: Record<string, number> = {};
  for (const g of gSem) cat[g.categoria || 'Otro'] = (cat[g.categoria || 'Otro'] ?? 0) + n(g.monto);
  const catAnt: Record<string, number> = {};
  for (const g of gAnt) catAnt[g.categoria || 'Otro'] = (catAnt[g.categoria || 'Otro'] ?? 0) + n(g.monto);

  const prox7 = addDays(hasta, 7);
  const proximos: any[] = [];
  for (const p of por.pagos_programados ?? []) {
    if (p.pagado === 'Si' || !p.fecha_pago || p.fecha_pago > prox7) continue;
    proximos.push({ que: p.descripcion, monto: redondo(n(p.monto)), fecha: p.fecha_pago, vencido: p.fecha_pago < hasta });
  }
  const deudas: any[] = [];
  for (const c of por.creditos ?? []) {
    const saldo = n(c.saldo_pendiente);
    if (saldo <= 0) continue;
    deudas.push({ que: c.nombre, con: c.entidad, tipo: c.direccion === 'Me deben' ? 'me deben' : 'debo', saldo: redondo(saldo),
      cuota: redondo(n(c.valor_cuota) + n(c.seguro)), proximo_pago: c.fecha_proximo_pago ?? null,
      tasa_mensual: n(c.tasa_interes) });
    if (c.fecha_proximo_pago && c.fecha_proximo_pago <= prox7 && c.direccion !== 'Me deben')
      proximos.push({ que: `Cuota ${c.nombre}`, monto: redondo(n(c.valor_cuota) + n(c.seguro)), fecha: c.fecha_proximo_pago, vencido: c.fecha_proximo_pago < hasta });
  }
  const suma = (a: any[]) => redondo(a.reduce((s, x) => s + n(x.monto), 0));
  return {
    semana: { desde, hasta },
    ingresos_semana: suma(iSem),
    gastos_semana: suma(gSem),
    gastos_semana_anterior: suma(gAnt),
    gastos_por_categoria: Object.entries(cat).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ categoria: k, total: redondo(v), semana_anterior: redondo(catAnt[k] ?? 0) })),
    gastos_mas_grandes: [...gSem].sort((a, b) => n(b.monto) - n(a.monto)).slice(0, 5).map(g => ({ que: g.descripcion, categoria: g.categoria, monto: redondo(n(g.monto)), fecha: g.fecha })),
    numero_de_gastos: gSem.length,
    mes_en_curso: { ingresos: suma(ingresos.filter(i => (i.fecha ?? '').startsWith(mes))), gastos: suma(gastos.filter(g => (g.fecha ?? '').startsWith(mes))) },
    proximos_7_dias: proximos.sort((a, b) => a.fecha.localeCompare(b.fecha)),
    deudas,
    ahorros_total: redondo((por.ahorros ?? []).reduce((s, a) => s + n(a.monto), 0)),
  };
}

const SISTEMA = `Eres un asesor de finanzas familiares en Colombia. Escribes en español claro y cercano, en pesos colombianos (formato $1.234.567).
Con los datos que te dan, escribe un resumen semanal de 6 a 9 viñetas cortas en Markdown:
- Primera viñeta: balance de la semana (ingresos, gastos) y comparación con la semana anterior.
- En qué se fue más dinero (categorías y gastos más grandes).
- Pagos y cuotas de los próximos 7 días, destacando los vencidos.
- Estado de deudas si es relevante.
- Termina con 2 o 3 consejos concretos y realistas para la próxima semana, basados en las cifras.
Usa **negrita** solo para cifras clave. No inventes datos que no estén en el JSON. Si hay pocos datos, dilo y sugiere registrar los gastos diarios.`;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const apiKey = Deno.env.get('DEEPSEEK_API_KEY');
    if (!apiKey) return json({ error: 'Falta configurar el secreto DEEPSEEK_API_KEY en Supabase.' }, 500);
    const auth = req.headers.get('Authorization') ?? '';
    const anon = Deno.env.get('SUPABASE_ANON_KEY') ?? req.headers.get('apikey') ?? '';
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, anon, { global: { headers: { Authorization: auth } } });
    const { data: u, error: ue } = await sb.auth.getUser(auth.replace(/^Bearer\s+/i, ''));
    if (ue || !u?.user) return json({ error: 'Sesión no válida' }, 401);
    const { data: ok, error: pe } = await sb.rpc('es_permitido');
    if (pe || ok !== true) return json({ error: 'Este correo no está autorizado.' }, 403);

    const body = await req.json().catch(() => ({}));
    const hasta = /^\d{4}-\d{2}-\d{2}$/.test(body?.hasta) ? body.hasta : new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);

    const rows: any[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from('registros').select('seccion,data').eq('deleted', false).range(from, from + 999);
      if (error) throw error;
      rows.push(...data);
      if (data.length < 1000) break;
    }
    const datos = armarDatos(rows, hasta);

    const r = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: Deno.env.get('DEEPSEEK_MODEL') ?? 'deepseek-flash',
        temperature: 0.4,
        max_tokens: 900,
        messages: [
          { role: 'system', content: SISTEMA },
          { role: 'user', content: 'Datos de la semana (JSON):\n' + JSON.stringify(datos) },
        ],
      }),
    });
    if (!r.ok) {
      const t = await r.text();
      const msg = r.status === 401 ? 'La clave de DeepSeek no es válida.'
        : r.status === 402 ? 'La cuenta de DeepSeek no tiene saldo.'
        : `DeepSeek respondió ${r.status}: ${t.slice(0, 200)}`;
      return json({ error: msg }, 502);
    }
    const out = await r.json();
    const texto: string = out?.choices?.[0]?.message?.content?.trim() ?? '';
    if (!texto) return json({ error: 'DeepSeek no devolvió texto' }, 502);

    const { data: guardado, error: ie } = await sb.from('resumenes')
      .insert({ user_id: u.user.id, desde: datos.semana.desde, hasta, texto, datos })
      .select('id,desde,hasta,texto,creado').single();
    if (ie) throw ie;
    return json(guardado);
  } catch (e) {
    return json({ error: (e as Error).message ?? String(e) }, 500);
  }
});
