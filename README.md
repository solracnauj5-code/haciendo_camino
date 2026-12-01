# Bitácora de transporte

Registro y seguimiento de viajes para una empresa pequeña. Requiere Node.js 20 o posterior. Los datos se guardan en PostgreSQL al desplegar en Vercel; en desarrollo local, si no se configura `DATABASE_URL`, se usa `data/app.json`.

## Flujo de trabajo

1. El chofer crea un viaje como `BORRADOR` con fecha de carga, cliente, despacho/permisos, origen, destino, bultos, peso y devolución de vacío. Debe adjuntar las fotos del remito y de la salida de aduana para enviarlo a facturación.
2. La administrativa completa importe, fecha y observaciones; el viaje pasa a `FACTURADO`.
3. Admin o administrativa cierran el viaje. El cierre bloquea las modificaciones.
4. Sólo Admin puede reabrir un viaje cerrado. La reapertura y todas las modificaciones quedan en auditoría.

Los choferes sólo ven sus viajes. Admin y administrativa pueden consultar todos los viajes; sólo Admin administra usuarios y consulta la auditoría. La administrativa también puede cambiar contraseñas manualmente.

En **Viajes**, se puede filtrar el listado por una fecha exacta, un rango de fechas y chofer. Los filtros se pueden combinar con la búsqueda y la exportación CSV de esa sección respeta los resultados visibles.

En cada campo de foto, el chofer puede abrir la cámara en vivo desde la aplicación o elegir una imagen guardada como alternativa. El navegador solicita permiso para acceder a la cámara; en producción, usá la URL HTTPS de Vercel. Las fotos se reducen a JPEG antes de guardarse. La sección de facturación está visible en el formulario del chofer, pero sólo Admin y Administración pueden editarla.

Los archivos de la interfaz están en `public/`; Vercel los sirve como contenido estático. El logo, favicon y manifest de instalación usan la identidad de Transporte Haciendo Camino. Las rutas `/api/*` se reescriben a `api/handler.js`, que enruta el path original dentro del backend; esto permite atender también rutas API anidadas. En desarrollo local, `server.js` sirve esos archivos. `app.js` carga `trip-photos.js` como módulo del navegador.

## Despliegue en Vercel con Neon

1. Conectá una base Neon PostgreSQL al proyecto de Vercel y configurá `DATABASE_URL` con la cadena de conexión agrupada (pooled) para todos los entornos que vayas a usar.
2. Generá una clave aleatoria de sesión y guardala como `SESSION_SECRET` en las variables de entorno de Vercel. Por ejemplo, en PowerShell:

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

3. En una terminal con las credenciales de Neon cargadas, aplicá la migración:

   ```powershell
   npm install
   $env:DATABASE_URL = "postgresql://..."
   npm run db:migrate
   ```

4. Creá la primera cuenta administradora. El comando pide la contraseña dos veces y no la muestra:

   ```powershell
   npm run user:create -- admin-central ADMIN
   ```

   La contraseña debe tener entre 8 y 256 caracteres. Entregá las credenciales por un canal seguro.

5. Desplegá el proyecto en Vercel. `vercel.json` reescribe las rutas `/api/*` hacia `api/handler.js`; la base de datos y la clave deben estar configuradas también en el entorno de producción.

No uses archivos locales como almacenamiento de producción: Vercel requiere `DATABASE_URL` y se niega a iniciar sin él. El secreto de sesión no debe compartirse ni subirse al repositorio. La autenticación es usuario y contraseña; no hay OAuth ni recuperación por correo.

## Desarrollo local

Sin `DATABASE_URL`, `npm start` sirve la aplicación en `http://127.0.0.1:3000` y guarda los datos en `data/app.json`. Los usuarios antiguos de `data/users.json` se importan al inicializar el almacén local. Para crear la primera cuenta:

```powershell
npm run user:create -- admin-central ADMIN
npm start
```

Para crear un usuario adicional, el Admin puede usar la sección **Usuarios**. Para cambiar una contraseña desde la terminal:

```powershell
npm run user:reset -- jperez
```

Para probar la integración con Neon en local, configurá `DATABASE_URL`, ejecutá `npm run db:migrate` y luego `npm start`.

Los reportes de la versión anterior guardados en `data/reports.json` no se convierten automáticamente al nuevo modelo de viajes. Conservá una copia y exportalos antes de retirar esos datos.

## Verificación

```powershell
npm test
```
