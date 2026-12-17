// Configuración de Supabase. La clave "publishable" (o "anon") está hecha para ir en la página:
// la seguridad la dan las políticas RLS de la tabla, que solo dejan ver los datos propios.
// Si se dejan vacías, la app funciona solo en este dispositivo, sin cuenta ni sincronización.
window.FINANZAS_CONFIG = {
  supabaseUrl: 'https://zkffggqgitgsldxllavc.supabase.co',
  supabaseKey: 'sb_publishable_DyJMlvZEql2EUO2AAEMUqA_zc41WMOB'
};
