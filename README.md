# MisFinanzas (PWA)

App web de finanzas personales: ingresos y gastos, pagos fijos o periódicos (arriendo, mercado, servicios),
créditos con bancos y préstamos con personas, simulador de abonos a capital y recordatorios.

- Funciona en el navegador y se puede instalar en el celular ("Agregar a pantalla de inicio").
- Los datos se guardan en el dispositivo (IndexedDB) y se sincronizan con Supabase cuando hay sesión.
- Sin compilación: HTML, CSS y JavaScript. Las librerías están en `vendor/`.

## Configuración
Edita `config.js` con la URL del proyecto de Supabase y la clave *publishable* (o *anon*).
La tabla `registros` y su política de seguridad están en `supabase.sql`.

## Probar en el computador
Doble clic en `Abrir PWA.bat` (necesita Node.js) y abre http://localhost:3000.

## Publicar una versión nueva
Sube los cambios a GitHub y cambia `VERSION` en `sw.js` para que los celulares la reciban.
