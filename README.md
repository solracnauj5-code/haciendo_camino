# Bitácora de transporte

Aplicación interna para cargar reportes diarios de remitos y gastos. Requiere Node.js 20 o posterior y no necesita instalar dependencias.

## Primer inicio

1. En una terminal, desde la carpeta del proyecto, crear la cuenta de administración:

   ```powershell
   npm run user:create -- admin-central admin
   ```

   La contraseña se solicita dos veces y no se muestra en pantalla. Debe tener al menos 12 caracteres. Entregala al usuario por un canal seguro.

2. Crear las cuentas del personal. El rol `driver` es el predeterminado:

   ```powershell
   npm run user:create -- chofer01
   npm run user:create -- operaciones admin
   ```

3. Iniciar la aplicación:

   ```powershell
   npm start
   ```

4. Abrir `http://localhost:3000`.

Las cuentas se guardan en `data/users.json` con contraseñas derivadas mediante scrypt. Los reportes y sus fotos se guardan en `data/reports.json`, en el servidor. La carpeta `data/` no debe incluirse en Git; respaldala de forma segura.

Los usuarios `driver` pueden consultar y eliminar sus propios reportes. La cuenta `admin` puede consultar y eliminar todos los reportes. Para restablecer una contraseña desde la terminal:

```powershell
npm run user:reset -- chofer01
```

La empresa entrega las credenciales nuevas fuera de la aplicación.

## Uso desde otros dispositivos

Para acceder desde celulares o computadoras de la empresa, alojá el servidor en un equipo interno y configurá un proxy HTTPS delante de Node. En producción, establecé `NODE_ENV=production` y `COOKIE_SECURE=true`; no expongas el servidor por HTTP en redes públicas. De forma predeterminada, el servidor solo escucha en `127.0.0.1`; para un proxy local en el mismo equipo no hace falta cambiarlo. Si la red interna debe acceder directamente al proceso, configurá `HOST=0.0.0.0` y restringí el acceso con el firewall.

Antes de una puesta en producción, definí quién administrará las cuentas, el procedimiento de recuperación de contraseñas y las copias de seguridad de `data/`.

## Verificación

```powershell
npm test
```
