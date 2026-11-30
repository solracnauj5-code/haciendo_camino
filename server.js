const http = require("node:http");
const { createHmac, randomBytes, timingSafeEqual } = require("node:crypto");
const path = require("node:path");
const { hashPassword, verifyPassword } = require("./auth-utils");
const { createStore, publicUser } = require("./data-store");

const ROOT = __dirname;
const PUBLIC_ROOT = path.join(ROOT, "public");
const SESSION_COOKIE = "bitacora_session";
const SESSION_LIFETIME_MS = 8 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 4_000_000;
const MAX_PHOTO_CHARS = 1_500_000;
const USER_ROLES = new Set(["ADMIN", "ADMINISTRATIVA", "CHOFER"]);
const STATIC_FILES = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/trip-photos.js", ["trip-photos.js", "text/javascript; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]],
  ["/logo-haciendo-camino.png", ["logo-haciendo-camino.png", "image/png"]],
  ["/favicon.ico", ["favicon.ico", "image/x-icon"]],
  ["/favicon-32x32.png", ["favicon-32x32.png", "image/png"]],
  ["/apple-touch-icon.png", ["apple-touch-icon.png", "image/png"]],
  ["/icon-192.png", ["icon-192.png", "image/png"]],
  ["/icon-512.png", ["icon-512.png", "image/png"]],
  ["/manifest.webmanifest", ["manifest.webmanifest", "application/manifest+json; charset=utf-8"]]
]);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(response, status, payload) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(payload));
}

function setSecurityHeaders(response) {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Referrer-Policy", "same-origin");
  response.setHeader("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
}

function parseCookies(header = "") {
  return Object.fromEntries(header.split(";").map((part) => {
    const separator = part.indexOf("=");
    if (separator < 0) return ["", ""];
    return [part.slice(0, separator).trim(), part.slice(separator + 1).trim()];
  }).filter(([key]) => key));
}

function validDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

function validateText(value, field, maxLength, required = false) {
  if (typeof value !== "string" || value.length > maxLength || (required && !value.trim())) {
    throw new HttpError(400, `El campo "${field}" no es válido.`);
  }
  return value.trim();
}

function validatePhoto(value, field) {
  if (typeof value !== "string" || value.length > MAX_PHOTO_CHARS ||
      !/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(value)) {
    throw new HttpError(400, `La foto de ${field} no es válida o supera el tamaño permitido.`);
  }
  return value;
}

function validateTrip(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new HttpError(400, "El viaje no tiene un formato válido.");
  }
  if (!validDate(input.date)) throw new HttpError(400, "La fecha del viaje no es válida.");
  const packageCount = Number(input.packageCount);
  const weightKg = Number(input.weightKg);
  if (!Number.isSafeInteger(packageCount) || packageCount < 1 || packageCount > 100000) {
    throw new HttpError(400, "La cantidad de bultos debe ser un entero mayor a cero.");
  }
  if (!Number.isFinite(weightKg) || weightKg <= 0 || weightKg > 9999999999.99) {
    throw new HttpError(400, "El peso debe ser mayor a cero y estar expresado en kg.");
  }
  if (typeof input.emptyReturn !== "boolean") {
    throw new HttpError(400, "Indicá si corresponde la devolución de vacío.");
  }
  const trip = {
    date: input.date,
    client: validateText(input.client, "cliente", 160, true),
    dispatchNumber: validateText(input.dispatchNumber || "", "número de despacho o permiso de embarque", 100),
    origin: validateText(input.origin, "origen", 250, true),
    destination: validateText(input.destination, "destino", 250, true),
    packageCount,
    weightKg: Math.round(weightKg * 100) / 100,
    emptyReturn: input.emptyReturn,
    notes: validateText(input.notes || "", "observaciones", 2000)
  };
  if (Object.hasOwn(input, "remito")) trip.remito = validateText(input.remito || "", "remito", 80);
  for (const [field, label] of [["remitoPhoto", "remito"], ["customsExitPhoto", "salida de aduana"]]) {
    if (Object.hasOwn(input, field)) {
      trip[field] = input[field] === "" ? "" : validatePhoto(input[field], label);
    }
  }
  return trip;
}

function validateBilling(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new HttpError(400, "La facturación no tiene un formato válido.");
  }
  const amount = Number(input.invoiceAmount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 9999999999.99) {
    throw new HttpError(400, "El importe facturado debe ser mayor a cero.");
  }
  if (!validDate(input.invoiceDate)) throw new HttpError(400, "La fecha de facturación no es válida.");
  return {
    invoiceAmount: Math.round(amount * 100) / 100,
    invoiceDate: input.invoiceDate,
    adminNotes: validateText(input.adminNotes || "", "observaciones administrativas", 2000)
  };
}

function validateNewUser(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new HttpError(400, "El usuario no tiene un formato válido.");
  }
  const fullName = validateText(input.fullName, "nombre completo", 120, true);
  const username = validateText(input.username, "usuario", 32, true).toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
    throw new HttpError(400, "El usuario debe tener entre 3 y 32 caracteres: letras, números, punto, guion o guion bajo.");
  }
  if (!USER_ROLES.has(input.role)) throw new HttpError(400, "El rol no es válido.");
  if (input.active !== undefined && typeof input.active !== "boolean") {
    throw new HttpError(400, "El estado activo no es válido.");
  }
  if (typeof input.password !== "string" || input.password.length < 8 || input.password.length > 256) {
    throw new HttpError(400, "La contraseña debe tener entre 8 y 256 caracteres.");
  }
  return { fullName, username, password: input.password, role: input.role, active: input.active !== false };
}

function validateUserUpdate(input, current) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new HttpError(400, "Los datos del usuario no son válidos.");
  }
  const changes = {};
  if (Object.hasOwn(input, "fullName")) changes.fullName = validateText(input.fullName, "nombre completo", 120, true);
  if (Object.hasOwn(input, "username")) {
    const username = validateText(input.username, "usuario", 32, true).toLowerCase();
    if (!/^[a-z0-9._-]{3,32}$/.test(username)) throw new HttpError(400, "El nombre de usuario no es válido.");
    changes.username = username;
  }
  if (Object.hasOwn(input, "role")) {
    if (!USER_ROLES.has(input.role)) throw new HttpError(400, "El rol no es válido.");
    changes.role = input.role;
  }
  if (Object.hasOwn(input, "active")) {
    if (typeof input.active !== "boolean") throw new HttpError(400, "El estado activo no es válido.");
    changes.active = input.active;
  }
  if (Object.hasOwn(input, "password") && input.password !== "") {
    if (typeof input.password !== "string" || input.password.length < 8 || input.password.length > 256) {
      throw new HttpError(400, "La contraseña debe tener entre 8 y 256 caracteres.");
    }
    changes.passwordHash = null;
    changes.newPassword = input.password;
  }
  return { ...current, ...changes };
}

function safeUser(user) {
  return publicUser(user);
}

function createAppHandler(options = {}) {
  const store = options.store || createStore(options);
  const sessionSecret = options.sessionSecret || process.env.SESSION_SECRET ||
    (process.env.VERCEL === "1" ? "" : randomBytes(32).toString("hex"));
  if (!sessionSecret) throw new Error("SESSION_SECRET debe configurarse para desplegar en Vercel.");
  const cookieSecure = options.cookieSecure ?? (process.env.NODE_ENV === "production" || process.env.VERCEL === "1");
  const loginAttempts = new Map();

  function sign(value) {
    return createHmac("sha256", sessionSecret).update(value).digest("base64url");
  }

  function createSession(user) {
    const payload = Buffer.from(JSON.stringify({
      id: user.id,
      updatedAt: user.updatedAt,
      expiresAt: Date.now() + SESSION_LIFETIME_MS
    })).toString("base64url");
    return `${payload}.${sign(payload)}`;
  }

  async function currentUser(request, response) {
    const token = parseCookies(request.headers.cookie)[SESSION_COOKIE];
    if (!token) return null;
    const [payload, signature, extra] = token.split(".");
    if (!payload || !signature || extra) return null;
    const expected = Buffer.from(sign(payload));
    const received = Buffer.from(signature);
    if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;
    let session;
    try {
      session = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    } catch {
      return null;
    }
    if (!session.id || !Number.isFinite(session.expiresAt) || session.expiresAt <= Date.now()) {
      response.setHeader("Set-Cookie", cookie("", 0));
      return null;
    }
    const user = await store.findUserById(session.id);
    if (!user || !user.active || user.updatedAt !== session.updatedAt) {
      response.setHeader("Set-Cookie", cookie("", 0));
      return null;
    }
    return user;
  }

  function cookie(value, maxAge) {
    return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${cookieSecure ? "; Secure" : ""}`;
  }

  function assertSameOrigin(request) {
    const origin = request.headers.origin;
    let originHost = "";
    try {
      originHost = origin ? new URL(origin).host : "";
    } catch {
      originHost = "";
    }
    if (!originHost || originHost !== request.headers.host) throw new HttpError(403, "Origen de pedido no permitido.");
  }

  function readRequestJson(request) {
    let body;
    try {
      body = request.body;
    } catch (error) {
      if (error instanceof SyntaxError) {
        return Promise.reject(new HttpError(400, "El pedido no contiene JSON válido."));
      }
      throw error;
    }
    if (body !== undefined) {
      if (typeof body === "object" && body !== null) return Promise.resolve(body);
      if (typeof body === "string") {
        try {
          return Promise.resolve(JSON.parse(body));
        } catch {
          return Promise.reject(new HttpError(400, "El pedido no contiene JSON válido."));
        }
      }
    }
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      request.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
          reject(new HttpError(413, "El pedido supera el tamaño permitido."));
          request.destroy();
          return;
        }
        chunks.push(chunk);
      });
      request.on("end", () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        } catch {
          reject(new HttpError(400, "El pedido no contiene JSON válido."));
        }
      });
      request.on("error", reject);
    });
  }

  async function handle(request, response) {
    setSecurityHeaders(response);
    const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
    const route = `${request.method} ${url.pathname}`;

    if (route === "GET /api/session") {
      const user = await currentUser(request, response);
      return sendJson(response, 200, user ? { authenticated: true, user: safeUser(user) } : { authenticated: false });
    }

    if (route === "POST /api/login") {
      assertSameOrigin(request);
      const body = await readRequestJson(request);
      const ip = request.socket?.remoteAddress || "unknown";
      const username = typeof body?.username === "string" ? body.username.trim().toLowerCase().slice(0, 32) : "";
      const attemptKey = `${ip}:${username}`;
      const now = Date.now();
      const attempts = loginAttempts.get(attemptKey);
      if (attempts && attempts.resetAt > now && attempts.count >= 10) {
        return sendJson(response, 429, { error: "Demasiados intentos. Esperá unos minutos e intentá de nuevo." });
      }
      const user = await store.findUserByUsername(username);
      const validPassword = await verifyPassword(typeof body?.password === "string" ? body.password : "", user?.passwordHash);
      if (!user || !user.active || !validPassword) {
        loginAttempts.set(attemptKey, attempts && attempts.resetAt > now
          ? { count: attempts.count + 1, resetAt: attempts.resetAt }
          : { count: 1, resetAt: now + 15 * 60 * 1000 });
        return sendJson(response, 401, { error: "Usuario o contraseña incorrectos." });
      }
      loginAttempts.delete(attemptKey);
      response.setHeader("Set-Cookie", cookie(createSession(user), Math.floor(SESSION_LIFETIME_MS / 1000)));
      return sendJson(response, 200, { user: safeUser(user) });
    }

    if (route === "POST /api/logout") {
      assertSameOrigin(request);
      response.setHeader("Set-Cookie", cookie("", 0));
      return sendJson(response, 200, { ok: true });
    }

    if (url.pathname.startsWith("/api/")) {
      const user = await currentUser(request, response);
      if (!user) return sendJson(response, 401, { error: "Iniciá sesión para continuar." });

      if (route === "GET /api/trips") {
        const trips = await store.listTrips();
        return sendJson(response, 200, {
          trips: user.role === "CHOFER" ? trips.filter((trip) => trip.driverId === user.id) : trips
        });
      }

      if (route === "POST /api/trips") {
        assertSameOrigin(request);
        const details = validateTrip(await readRequestJson(request));
        const driverId = user.role === "CHOFER" ? user.id : null;
        if (!driverId) throw new HttpError(403, "Sólo un chofer puede crear un viaje.");
        const trip = await store.createTrip({
          ...details,
          remito: details.remito || "",
          remitoPhoto: details.remitoPhoto || "",
          customsExitPhoto: details.customsExitPhoto || "",
          driverId,
          driverName: user.fullName,
          status: "BORRADOR",
          invoiceAmount: null,
          invoiceDate: "",
          adminNotes: ""
        }, user);
        return sendJson(response, 201, { trip });
      }

      const photoMatch = request.method === "GET" && url.pathname.match(/^\/api\/trips\/(\d+)\/photos\/(remito|customs-exit)$/);
      if (photoMatch) {
        const id = Number(photoMatch[1]);
        if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, "El identificador del viaje no es válido.");
        const field = photoMatch[2] === "remito" ? "remitoPhoto" : "customsExitPhoto";
        const savedPhoto = await store.getTripPhoto(id, field);
        if (!savedPhoto) throw new HttpError(404, "No se encontró el viaje.");
        if (user.role === "CHOFER" && savedPhoto.driverId !== user.id) {
          throw new HttpError(403, "No tenés permiso para ver esta foto.");
        }
        const match = /^data:image\/jpeg;base64,([a-zA-Z0-9+/]+=*)$/.exec(savedPhoto.photo);
        if (!match) throw new HttpError(404, `Este viaje no tiene una foto de ${photoMatch[2]} guardada.`);
        const image = Buffer.from(match[1], "base64");
        response.writeHead(200, {
          "Content-Type": "image/jpeg",
          "Content-Length": image.length,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff"
        });
        return response.end(image);
      }

      const tripMatch = url.pathname.match(/^\/api\/trips\/(\d+)(?:\/(submit|billing|close|reopen))?$/);
      if (tripMatch) {
        const id = Number(tripMatch[1]);
        const action = tripMatch[2] || "";
        if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, "El identificador del viaje no es válido.");

        if (action === "submit" && request.method === "POST") {
          assertSameOrigin(request);
          if (user.role !== "CHOFER") throw new HttpError(403, "Sólo el chofer puede enviar su viaje a facturación.");
          const trip = await store.updateTrip(id, user, (current) => {
            if (current.driverId !== user.id) throw new HttpError(403, "No tenés permiso para modificar este viaje.");
            if (current.status !== "BORRADOR") throw new HttpError(409, "Sólo se puede enviar un borrador a facturación.");
            if (!current.remitoPhoto || !current.customsExitPhoto) {
              throw new HttpError(409, "Adjuntá la foto del remito y la de salida de aduana antes de enviar el viaje.");
            }
            return { status: "PENDIENTE_FACTURACION" };
          }, "TRIP_SUBMITTED");
          if (!trip) throw new HttpError(404, "No se encontró el viaje.");
          return sendJson(response, 200, { trip });
        }

        if (action === "billing" && request.method === "PUT") {
          assertSameOrigin(request);
          if (!["ADMIN", "ADMINISTRATIVA"].includes(user.role)) throw new HttpError(403, "No tenés permiso para modificar la facturación.");
          const billing = validateBilling(await readRequestJson(request));
          const trip = await store.updateTrip(id, user, (current) => {
            if (current.status === "CERRADO") throw new HttpError(409, "El viaje está cerrado. Un administrador debe reabrirlo antes de editarlo.");
            if (!["PENDIENTE_FACTURACION", "FACTURADO", "REABIERTO"].includes(current.status)) {
              throw new HttpError(409, "El viaje todavía no está pendiente de facturación.");
            }
            return { ...billing, status: "FACTURADO" };
          }, "BILLING_UPDATED");
          if (!trip) throw new HttpError(404, "No se encontró el viaje.");
          return sendJson(response, 200, { trip });
        }

        if (action === "close" && request.method === "POST") {
          assertSameOrigin(request);
          if (!["ADMIN", "ADMINISTRATIVA"].includes(user.role)) throw new HttpError(403, "Sólo administración puede cerrar viajes.");
          const trip = await store.updateTrip(id, user, (current) => {
            if (current.status !== "FACTURADO" || current.invoiceAmount == null) {
              throw new HttpError(409, "Cargá la facturación antes de cerrar el viaje.");
            }
            return { status: "CERRADO" };
          }, "TRIP_CLOSED");
          if (!trip) throw new HttpError(404, "No se encontró el viaje.");
          return sendJson(response, 200, { trip });
        }

        if (action === "reopen" && request.method === "POST") {
          assertSameOrigin(request);
          if (user.role !== "ADMIN") throw new HttpError(403, "Sólo un administrador puede reabrir viajes.");
          const trip = await store.updateTrip(id, user, (current) => {
            if (current.status !== "CERRADO") throw new HttpError(409, "Sólo se puede reabrir un viaje cerrado.");
            return { status: "REABIERTO" };
          }, "TRIP_REOPENED");
          if (!trip) throw new HttpError(404, "No se encontró el viaje.");
          return sendJson(response, 200, { trip });
        }

        if (!action && request.method === "PUT") {
          assertSameOrigin(request);
          const details = validateTrip(await readRequestJson(request));
          const trip = await store.updateTrip(id, user, (current) => {
            if (user.role === "CHOFER") {
              if (current.driverId !== user.id) throw new HttpError(403, "No tenés permiso para modificar este viaje.");
              if (["CERRADO", "REABIERTO"].includes(current.status)) {
                throw new HttpError(409, "Sólo podés editar viajes propios que sigan abiertos y no hayan sido reabiertos.");
              }
            } else if (current.status === "CERRADO") {
              throw new HttpError(409, "El viaje está cerrado. Un administrador debe reabrirlo antes de editarlo.");
            }
            return details;
          }, "TRIP_UPDATED");
          if (!trip) throw new HttpError(404, "No se encontró el viaje.");
          return sendJson(response, 200, { trip });
        }
        return sendJson(response, 404, { error: "No se encontró la operación solicitada." });
      }

      if (route === "GET /api/users") {
        if (user.role !== "ADMIN") throw new HttpError(403, "Sólo un administrador puede administrar usuarios.");
        return sendJson(response, 200, { users: await store.listUsers() });
      }

      if (route === "POST /api/users") {
        assertSameOrigin(request);
        if (user.role !== "ADMIN") throw new HttpError(403, "Sólo un administrador puede crear usuarios.");
        const input = validateNewUser(await readRequestJson(request));
        const passwordHash = await hashPassword(input.password);
        const created = await store.createUser({
          fullName: input.fullName,
          username: input.username,
          passwordHash,
          role: input.role,
          active: input.active
        }, user);
        return sendJson(response, 201, { user: safeUser(created) });
      }

      const userMatch = url.pathname.match(/^\/api\/users\/([0-9a-f-]{36})$/i);
      if (userMatch && request.method === "PATCH") {
        assertSameOrigin(request);
        if (user.role !== "ADMIN") throw new HttpError(403, "Sólo un administrador puede modificar usuarios.");
        const current = await store.findUserById(userMatch[1]);
        if (!current) throw new HttpError(404, "No se encontró el usuario.");
        const body = await readRequestJson(request);
        const updatedInput = validateUserUpdate(body, current);
        if (current.id === user.id && (updatedInput.active === false || updatedInput.role !== "ADMIN")) {
          throw new HttpError(400, "No podés desactivar ni cambiar el rol de tu propia cuenta.");
        }
        if (current.role === "ADMIN" && current.active &&
            (updatedInput.role !== "ADMIN" || updatedInput.active === false)) {
          const activeAdmins = (await store.listUsers()).filter((item) => item.role === "ADMIN" && item.active);
          if (activeAdmins.length <= 1) throw new HttpError(409, "Debe quedar al menos un administrador activo.");
        }
        const passwordHash = updatedInput.newPassword ? await hashPassword(updatedInput.newPassword) : updatedInput.passwordHash;
        const updated = await store.updateUser(current.id, user, () => ({
          fullName: updatedInput.fullName,
          username: updatedInput.username,
          role: updatedInput.role,
          active: updatedInput.active,
          passwordHash
        }), "USER_UPDATED");
        return sendJson(response, 200, { user: safeUser(updated) });
      }

      if (route === "POST /api/users/password") {
        assertSameOrigin(request);
        if (!["ADMIN", "ADMINISTRATIVA"].includes(user.role)) {
          throw new HttpError(403, "No tenés permiso para cambiar contraseñas de usuarios.");
        }
        const body = await readRequestJson(request);
        const username = validateText(body?.username, "usuario", 32, true).toLowerCase();
        if (typeof body?.password !== "string" || body.password.length < 8 || body.password.length > 256) {
          throw new HttpError(400, "La contraseña debe tener entre 8 y 256 caracteres.");
        }
        const target = await store.findUserByUsername(username);
        if (!target) throw new HttpError(404, "No se encontró el usuario.");
        const passwordHash = await hashPassword(body.password);
        const updated = await store.updateUser(target.id, user, () => ({ passwordHash }), "USER_PASSWORD_CHANGED");
        return sendJson(response, 200, { user: safeUser(updated) });
      }

      if (route === "GET /api/audit") {
        if (user.role !== "ADMIN") throw new HttpError(403, "Sólo un administrador puede consultar la auditoría.");
        return sendJson(response, 200, { entries: await store.listAudit() });
      }

      return sendJson(response, 404, { error: "No se encontró la operación solicitada." });
    }

    const staticFile = STATIC_FILES.get(url.pathname);
    if (request.method === "GET" && staticFile) {
      const [filename, contentType] = staticFile;
      const content = await require("node:fs/promises").readFile(path.join(PUBLIC_ROOT, filename));
      response.writeHead(200, {
        "Content-Type": contentType,
        "Cache-Control": "no-cache",
        "Content-Length": content.length
      });
      return response.end(content);
    }
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("No encontrado");
  }

  return (request, response) => {
    handle(request, response).catch((error) => {
      if (response.headersSent || response.destroyed) return;
      if (error instanceof HttpError || Number.isInteger(error.status)) {
        return sendJson(response, error.status, { error: error.message });
      }
      console.error("Error interno al procesar el pedido:", error);
      sendJson(response, 500, { error: "Ocurrió un error interno. Intentá nuevamente." });
    });
  };
}

function createAppServer(options = {}) {
  return http.createServer(createAppHandler(options));
}

if (require.main === module) {
  const handler = createAppHandler();
  const server = http.createServer(handler);
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || "127.0.0.1";
  server.listen(port, host, () => {
    console.log(`Bitácora de transporte disponible en http://${host}:${port}`);
  });
}

module.exports = { createAppHandler, createAppServer };
