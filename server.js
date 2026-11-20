const http = require("node:http");
const path = require("node:path");
const { randomBytes, randomUUID } = require("node:crypto");
const { readJsonFile, verifyPassword, writeJsonFile } = require("./auth-utils");

const ROOT = __dirname;
const SESSION_COOKIE = "bitacora_session";
const SESSION_LIFETIME_MS = 8 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 10;
const MAX_BODY_BYTES = 12 * 1024 * 1024;
const MAX_PHOTO_CHARS = 1_500_000;
const UNIT_TYPES = new Set(["Camión", "Utilitario mediano", "Utilitario chico"]);
const REMITO_STATUSES = new Set(["Entregado", "Pendiente", "Con incidencia"]);
const EXPENSE_CATEGORIES = new Set(["Combustible", "Peaje", "Estacionamiento", "Comida", "Reparación", "Otro"]);
const STATIC_FILES = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]]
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
  response.setHeader("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
}

function parseCookies(header = "") {
  return Object.fromEntries(header.split(";").map((part) => {
    const separator = part.indexOf("=");
    if (separator < 0) return ["", ""];
    return [part.slice(0, separator).trim(), part.slice(separator + 1).trim()];
  }).filter(([key]) => key));
}

function readRequestJson(request) {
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

function assertSameOrigin(request) {
  const origin = request.headers.origin;
  let originHost = "";
  try {
    originHost = origin ? new URL(origin).host : "";
  } catch {
    originHost = "";
  }
  if (!originHost || originHost !== request.headers.host) {
    throw new HttpError(403, "Origen de pedido no permitido.");
  }
}

function safeUser(user) {
  return { id: user.id, username: user.username, role: user.role };
}

function validateText(value, field, maxLength, required = false) {
  if (typeof value !== "string" || value.length > maxLength || (required && !value.trim())) {
    throw new HttpError(400, `El campo "${field}" no es válido.`);
  }
  return value.trim();
}

function validatePhoto(value) {
  if (value === "" || value === undefined) return "";
  if (typeof value !== "string" || value.length > MAX_PHOTO_CHARS || !/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(value)) {
    throw new HttpError(400, "Una de las fotos no es válida o supera el tamaño permitido.");
  }
  return value;
}

function validateReport(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new HttpError(400, "El reporte no tiene un formato válido.");
  }
  const date = validateText(input.date, "fecha", 10, true);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
    throw new HttpError(400, "La fecha del reporte no es válida.");
  }
  const driver = validateText(input.driver, "chofer", 120, true);
  const unitType = validateText(input.unitType, "tipo de unidad", 32, true);
  if (!UNIT_TYPES.has(unitType)) throw new HttpError(400, "El tipo de unidad no es válido.");
  const plate = validateText(input.plate, "patente", 12, true).toLocaleUpperCase("es-AR");
  const odoStart = input.odoStart === "" || input.odoStart == null ? "" : Number(input.odoStart);
  const odoEnd = input.odoEnd === "" || input.odoEnd == null ? "" : Number(input.odoEnd);
  if ([odoStart, odoEnd].some((value) => value !== "" && (!Number.isSafeInteger(value) || value < 0)) ||
      (odoStart !== "" && odoEnd !== "" && odoEnd < odoStart)) {
    throw new HttpError(400, "Los valores del odómetro no son válidos.");
  }
  if (!Array.isArray(input.remitos) || input.remitos.length > 100 ||
      !Array.isArray(input.expenses) || input.expenses.length > 100 ||
      (!input.remitos.length && !input.expenses.length)) {
    throw new HttpError(400, "El reporte debe incluir al menos un remito o gasto y no superar 100 de cada uno.");
  }

  const remitos = input.remitos.map((item) => {
    const status = validateText(item?.status, "estado del remito", 24, true);
    if (!REMITO_STATUSES.has(status)) throw new HttpError(400, "El estado de un remito no es válido.");
    return {
      number: validateText(item?.number, "número de remito", 80, true),
      destination: validateText(item?.destination || "", "destino", 160),
      status,
      note: validateText(item?.note || "", "observación del remito", 500),
      photo: validatePhoto(item?.photo || "")
    };
  });
  const expenses = input.expenses.map((item) => {
    const category = validateText(item?.category, "concepto del gasto", 32, true);
    const amount = Number(item?.amount);
    if (!EXPENSE_CATEGORIES.has(category) || !Number.isFinite(amount) || amount <= 0 || amount > 999999999.99) {
      throw new HttpError(400, "Un gasto tiene un concepto o importe no válido.");
    }
    return {
      category,
      amount,
      detail: validateText(item?.detail || "", "detalle del gasto", 500),
      photo: validatePhoto(item?.photo || "")
    };
  });

  return {
    date, driver, unitType, plate, odoStart, odoEnd, remitos, expenses,
    notes: validateText(input.notes || "", "observaciones", 2000)
  };
}

function createAppServer(options = {}) {
  const dataDir = options.dataDir || process.env.DATA_DIR || path.join(ROOT, "data");
  const usersFile = path.join(dataDir, "users.json");
  const reportsFile = path.join(dataDir, "reports.json");
  const cookieSecure = options.cookieSecure ?? (process.env.COOKIE_SECURE === "true" || process.env.NODE_ENV === "production");
  const sessions = new Map();
  const loginAttempts = new Map();
  let reportWriteQueue = Promise.resolve();

  function cookie(value, maxAge) {
    return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${cookieSecure ? "; Secure" : ""}`;
  }

  async function currentUser(request, response) {
    const token = parseCookies(request.headers.cookie)[SESSION_COOKIE];
    const session = token && sessions.get(token);
    if (!session) return null;
    if (session.expiresAt <= Date.now()) {
      sessions.delete(token);
      response.setHeader("Set-Cookie", cookie("", 0));
      return null;
    }
    const users = await readJsonFile(usersFile, []);
    const user = users.find((item) => item.id === session.userId);
    if (!user || user.passwordHash !== session.passwordHash) {
      sessions.delete(token);
      response.setHeader("Set-Cookie", cookie("", 0));
      return null;
    }
    return user;
  }

  async function updateReports(update) {
    const operation = reportWriteQueue.then(async () => {
      const reports = await readJsonFile(reportsFile, []);
      const result = await update(reports);
      if (result.reports) await writeJsonFile(reportsFile, result.reports);
      return result.value;
    });
    reportWriteQueue = operation.catch(() => {});
    return operation;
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
      const ip = request.socket.remoteAddress || "unknown";
      const now = Date.now();
      const username = typeof body?.username === "string" ? body.username.trim().toLowerCase().slice(0, 32) : "";
      const attemptKey = `${ip}:${username}`;
      if (loginAttempts.size > 1000) {
        for (const [key, entry] of loginAttempts) {
          if (entry.resetAt <= now) loginAttempts.delete(key);
        }
      }
      const attempts = loginAttempts.get(attemptKey);
      if (attempts && attempts.resetAt > now && attempts.count >= MAX_LOGIN_ATTEMPTS) {
        return sendJson(response, 429, { error: "Demasiados intentos. Esperá unos minutos e intentá de nuevo." });
      }
      const users = await readJsonFile(usersFile, []);
      const user = users.find((item) => item.username === username);
      const validPassword = await verifyPassword(typeof body?.password === "string" ? body.password : "", user?.passwordHash);
      if (!user || !validPassword) {
        const next = attempts && attempts.resetAt > now
          ? { count: attempts.count + 1, resetAt: attempts.resetAt }
          : { count: 1, resetAt: now + LOGIN_WINDOW_MS };
        loginAttempts.set(attemptKey, next);
        return sendJson(response, 401, { error: "Usuario o contraseña incorrectos." });
      }
      loginAttempts.delete(attemptKey);
      for (const [token, session] of sessions) {
        if (session.expiresAt <= now) sessions.delete(token);
      }
      const token = randomBytes(32).toString("hex");
      sessions.set(token, { userId: user.id, passwordHash: user.passwordHash, expiresAt: now + SESSION_LIFETIME_MS });
      response.setHeader("Set-Cookie", cookie(token, Math.floor(SESSION_LIFETIME_MS / 1000)));
      return sendJson(response, 200, { user: safeUser(user) });
    }

    if (route === "POST /api/logout") {
      assertSameOrigin(request);
      const token = parseCookies(request.headers.cookie)[SESSION_COOKIE];
      if (token) sessions.delete(token);
      response.setHeader("Set-Cookie", cookie("", 0));
      return sendJson(response, 200, { ok: true });
    }

    if (url.pathname.startsWith("/api/")) {
      const user = await currentUser(request, response);
      if (!user) return sendJson(response, 401, { error: "Iniciá sesión para continuar." });

      if (route === "GET /api/reports") {
        const reports = await readJsonFile(reportsFile, []);
        const visible = user.role === "admin" ? reports : reports.filter((report) => report.ownerId === user.id);
        visible.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
        return sendJson(response, 200, { reports: visible });
      }

      if (route === "POST /api/reports") {
        assertSameOrigin(request);
        const report = validateReport(await readRequestJson(request));
        const saved = {
          ...report,
          id: randomUUID(),
          ownerId: user.id,
          ownerName: user.username,
          createdAt: new Date().toISOString()
        };
        await updateReports((reports) => ({ reports: [...reports, saved], value: saved }));
        return sendJson(response, 201, { report: saved });
      }

      const deleteMatch = request.method === "DELETE" && url.pathname.match(/^\/api\/reports\/([0-9a-f-]{36})$/i);
      if (deleteMatch) {
        assertSameOrigin(request);
        await updateReports((reports) => {
          const report = reports.find((item) => item.id === deleteMatch[1]);
          if (!report) throw new HttpError(404, "No se encontró el reporte.");
          if (user.role !== "admin" && report.ownerId !== user.id) {
            throw new HttpError(403, "No tenés permiso para eliminar este reporte.");
          }
          return { reports: reports.filter((item) => item.id !== report.id), value: true };
        });
        return sendJson(response, 200, { ok: true });
      }
      return sendJson(response, 404, { error: "No se encontró la operación solicitada." });
    }

    const staticFile = STATIC_FILES.get(url.pathname);
    if (request.method === "GET" && staticFile) {
      const [filename, contentType] = staticFile;
      const content = await require("node:fs/promises").readFile(path.join(ROOT, filename));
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

  return http.createServer((request, response) => {
    handle(request, response).catch((error) => {
      if (response.headersSent || response.destroyed) return;
      if (error instanceof HttpError) return sendJson(response, error.status, { error: error.message });
      console.error("Error interno al procesar el pedido:", error);
      sendJson(response, 500, { error: "Ocurrió un error interno. Intentá nuevamente." });
    });
  });
}

if (require.main === module) {
  const server = createAppServer();
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || "127.0.0.1";
  server.listen(port, host, () => {
    console.log(`Bitácora de transporte disponible en http://${host}:${port}`);
    if (process.env.NODE_ENV === "production" && !process.env.COOKIE_SECURE) {
      console.warn("Configurá COOKIE_SECURE=true cuando el servidor esté detrás de HTTPS.");
    }
  });
}

module.exports = { createAppServer };
