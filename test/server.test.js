const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { after, before, test } = require("node:test");
const { hashPassword } = require("../auth-utils");
const { createAppHandler, createAppServer } = require("../server");
const { createStore } = require("../data-store");

let dataDir;
let server;
let baseUrl;
let store;
let driver;
let secondDriver;
let admin;
let administrative;
const testRemitoPhoto = "data:image/jpeg;base64,dGVzdC1yZW1pdG8=";
const testCustomsExitPhoto = "data:image/jpeg;base64,dGVzdC1hZHVhbmE=";

before(async () => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "bitacora-trip-test-"));
  store = createStore({ dataDir });
  driver = await store.createUser({
    fullName: "Juan Pérez", username: "jperez", passwordHash: await hashPassword("clave-chofer-123"),
    role: "CHOFER", active: true
  });
  secondDriver = await store.createUser({
    fullName: "Ana Chofer", username: "achofer", passwordHash: await hashPassword("clave-chofer-456"),
    role: "CHOFER", active: true
  });
  admin = await store.createUser({
    fullName: "Admin Uno", username: "admin01", passwordHash: await hashPassword("clave-admin-123"),
    role: "ADMIN", active: true
  });
  administrative = await store.createUser({
    fullName: "María Administración", username: "maria", passwordHash: await hashPassword("clave-admin-456"),
    role: "ADMINISTRATIVA", active: true
  });
  server = createAppServer({ dataDir, cookieSecure: false, sessionSecret: "test-session-secret" });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  if (dataDir) await fs.rm(dataDir, { recursive: true, force: true });
});

async function request(pathname, options = {}) {
  const headers = { origin: baseUrl, ...options.headers };
  return fetch(`${baseUrl}${pathname}`, { ...options, headers });
}

async function login(username, password) {
  const response = await request("/api/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password })
  });
  return { response, cookie: response.headers.get("set-cookie")?.split(";")[0] };
}

test("allows blob image previews in the content security policy", async () => {
  const response = await request("/");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-security-policy"), /img-src 'self' data: blob:/);
});

test("serves the frontend entry and modules from the public directory", async () => {
  const [index, app, photos, styles] = await Promise.all([
    request("/"),
    request("/app.js"),
    request("/trip-photos.js"),
    request("/styles.css")
  ]);
  assert.equal(index.status, 200);
  assert.equal(app.status, 200);
  assert.equal(photos.status, 200);
  assert.equal(styles.status, 200);
  assert.match(index.headers.get("content-type"), /^text\/html; charset=utf-8/);
  assert.match(app.headers.get("content-type"), /^text\/javascript; charset=utf-8/);
  assert.match(photos.headers.get("content-type"), /^text\/javascript; charset=utf-8/);
  assert.match(styles.headers.get("content-type"), /^text\/css; charset=utf-8/);
  assert.match(await index.text(), /<script src="\/app\.js" type="module"><\/script>/);
  assert.match(await app.text(), /from "\.\/trip-photos\.js"/);
  assert.match(await photos.text(), /document\.querySelector/);
});

test("serves the Haciendo Camino logo, favicon, and install icons", async () => {
  const paths = [
    ["/logo-haciendo-camino.png", /^image\/png/],
    ["/favicon.ico", /^image\/x-icon/],
    ["/favicon-32x32.png", /^image\/png/],
    ["/apple-touch-icon.png", /^image\/png/],
    ["/icon-192.png", /^image\/png/],
    ["/icon-512.png", /^image\/png/],
    ["/manifest.webmanifest", /^application\/manifest\+json/]
  ];
  const responses = await Promise.all(paths.map(([pathname]) => request(pathname)));
  for (let index = 0; index < paths.length; index += 1) {
    assert.equal(responses[index].status, 200, paths[index][0]);
    assert.match(responses[index].headers.get("content-type"), paths[index][1]);
  }
  const manifest = await responses[responses.length - 1].json();
  assert.equal(manifest.name, "Transporte Haciendo Camino");
  assert.ok(manifest.icons.some((icon) => icon.sizes === "192x192"));
  assert.ok(manifest.icons.some((icon) => icon.sizes === "512x512"));
});

test("rewrites nested Vercel API routes to the shared handler", async () => {
  const config = JSON.parse(await fs.readFile(path.join(__dirname, "..", "vercel.json"), "utf8"));
  assert.deepEqual(config.rewrites, [{
    source: "/api/:path*",
    destination: "/api/handler"
  }]);
  assert.equal(config.functions["api/**"].excludeFiles, "public/**");
  await fs.access(path.join(__dirname, "..", "api", "handler.js"));
});

test("returns 400 when Vercel's parsed body getter rejects malformed JSON", async () => {
  const handler = createAppHandler({ store, cookieSecure: false, sessionSecret: "test-session-secret" });
  const vercelServer = http.createServer((incomingRequest, response) => {
    Object.defineProperty(incomingRequest, "body", {
      get() {
        throw new SyntaxError("Malformed JSON");
      }
    });
    handler(incomingRequest, response);
  });
  await new Promise((resolve) => vercelServer.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${vercelServer.address().port}`;
  try {
    const response = await fetch(`${url}/api/login`, {
      method: "POST",
      headers: { origin: url, "content-type": "application/json" },
      body: "{"
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "El pedido no contiene JSON válido." });
  } finally {
    await new Promise((resolve, reject) => vercelServer.close((error) => error ? reject(error) : resolve()));
  }
});

function tripInput() {
  return {
    date: "2026-11-20",
    client: "Cliente de prueba",
    dispatchNumber: "PE-123",
    origin: "Depósito central",
    destination: "Av. San Martín 123",
    remito: "R-25",
    packageCount: 6,
    weightKg: 12.5,
    emptyReturn: false,
    remitoPhoto: testRemitoPhoto,
    customsExitPhoto: testCustomsExitPhoto,
    notes: "Entrega completa"
  };
}

test("chofer creates and owns a draft, then submits it for billing", async () => {
  const signedIn = await login("jperez", "clave-chofer-123");
  assert.equal(signedIn.response.status, 200);
  assert.ok(signedIn.cookie);
  const session = await request("/api/session", { headers: { cookie: signedIn.cookie } });
  assert.deepEqual((await session.json()).user, {
    id: driver.id,
    fullName: driver.fullName,
    username: driver.username,
    role: "CHOFER",
    active: true,
    createdAt: driver.createdAt,
    updatedAt: driver.updatedAt
  });

  const created = await request("/api/trips", {
    method: "POST",
    headers: { cookie: signedIn.cookie, "content-type": "application/json" },
    body: JSON.stringify(tripInput())
  });
  assert.equal(created.status, 201);
  const { trip } = await created.json();
  assert.equal(trip.driverId, driver.id);
  assert.equal(trip.status, "BORRADOR");
  assert.equal(trip.invoiceAmount, null);
  assert.equal(trip.dispatchNumber, "PE-123");
  assert.equal(trip.packageCount, 6);
  assert.equal(trip.weightKg, 12.5);
  assert.equal(trip.emptyReturn, false);
  assert.equal(trip.hasRemitoPhoto, true);
  assert.equal(trip.hasCustomsExitPhoto, true);
  assert.equal(Object.hasOwn(trip, "remitoPhoto"), false);
  const ownTrips = await request("/api/trips", { headers: { cookie: signedIn.cookie } });
  const listedTrip = (await ownTrips.json()).trips.find((item) => item.id === trip.id);
  assert.equal(listedTrip.hasRemitoPhoto, true);
  assert.equal(listedTrip.hasCustomsExitPhoto, true);
  assert.equal(Object.hasOwn(listedTrip, "remitoPhoto"), false);
  const image = await request(`/api/trips/${trip.id}/photos/remito`, { headers: { cookie: signedIn.cookie } });
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("content-type"), "image/jpeg");
  assert.equal(Buffer.from(await image.arrayBuffer()).toString("utf8"), "test-remito");
  const customsExitImage = await request(`/api/trips/${trip.id}/photos/customs-exit`, { headers: { cookie: signedIn.cookie } });
  assert.equal(Buffer.from(await customsExitImage.arrayBuffer()).toString("utf8"), "test-aduana");

  const secondLogin = await login("achofer", "clave-chofer-456");
  const otherTrips = await request("/api/trips", { headers: { cookie: secondLogin.cookie } });
  assert.deepEqual((await otherTrips.json()).trips, []);
  const deniedPhoto = await request(`/api/trips/${trip.id}/photos/remito`, { headers: { cookie: secondLogin.cookie } });
  assert.equal(deniedPhoto.status, 403);
  const deniedEdit = await request(`/api/trips/${trip.id}`, {
    method: "PUT",
    headers: { cookie: secondLogin.cookie, "content-type": "application/json" },
    body: JSON.stringify(tripInput())
  });
  assert.equal(deniedEdit.status, 403);

  const submitted = await request(`/api/trips/${trip.id}/submit`, {
    method: "POST",
    headers: { cookie: signedIn.cookie }
  });
  assert.equal((await submitted.json()).trip.status, "PENDIENTE_FACTURACION");
  const { remitoPhoto, customsExitPhoto, ...tripChanges } = tripInput();
  const updatedWhileOpen = await request(`/api/trips/${trip.id}`, {
    method: "PUT",
    headers: { cookie: signedIn.cookie, "content-type": "application/json" },
    body: JSON.stringify({ ...tripChanges, notes: "Dato agregado por el chofer" })
  });
  assert.equal((await updatedWhileOpen.json()).trip.notes, "Dato agregado por el chofer");
  const retainedPhoto = await request(`/api/trips/${trip.id}/photos/remito`, { headers: { cookie: signedIn.cookie } });
  assert.equal(Buffer.from(await retainedPhoto.arrayBuffer()).toString("utf8"), "test-remito");
  const adminLogin = await login("admin01", "clave-admin-123");
  const audit = await request("/api/audit", { headers: { cookie: adminLogin.cookie } });
  const photoAudit = (await audit.json()).entries.find((entry) => entry.entityType === "trip" && entry.recordId === String(trip.id));
  assert.equal(photoAudit.newValue.hasRemitoPhoto, true);
  assert.equal(photoAudit.newValue.hasCustomsExitPhoto, true);
  assert.equal(JSON.stringify(photoAudit).includes(testRemitoPhoto), false);
  assert.equal(JSON.stringify(photoAudit).includes(testCustomsExitPhoto), false);
  const cannotSubmitTwice = await request(`/api/trips/${trip.id}/submit`, {
    method: "POST",
    headers: { cookie: signedIn.cookie }
  });
  assert.equal(cannotSubmitTwice.status, 409);

  const deniedBilling = await request(`/api/trips/${trip.id}/billing`, {
    method: "PUT",
    headers: { cookie: signedIn.cookie, "content-type": "application/json" },
    body: JSON.stringify({ invoiceAmount: 12500, invoiceDate: "2026-11-22", adminNotes: "" })
  });
  assert.equal(deniedBilling.status, 403);
});

test("administration bills, closes and reopens with an audit trail", async () => {
  const driverLogin = await login("jperez", "clave-chofer-123");
  const adminLogin = await login("admin01", "clave-admin-123");
  const administrativeLogin = await login("maria", "clave-admin-456");
  const created = await request("/api/trips", {
    method: "POST",
    headers: { cookie: driverLogin.cookie, "content-type": "application/json" },
    body: JSON.stringify(tripInput())
  });
  const { trip } = await created.json();
  await request(`/api/trips/${trip.id}/submit`, { method: "POST", headers: { cookie: driverLogin.cookie } });

  const closeWithoutBilling = await request(`/api/trips/${trip.id}/close`, {
    method: "POST",
    headers: { cookie: administrativeLogin.cookie }
  });
  assert.equal(closeWithoutBilling.status, 409);

  const billed = await request(`/api/trips/${trip.id}/billing`, {
    method: "PUT",
    headers: { cookie: administrativeLogin.cookie, "content-type": "application/json" },
    body: JSON.stringify({ invoiceAmount: 12500.5, invoiceDate: "2026-11-22", adminNotes: "Factura A-77" })
  });
  assert.equal(billed.status, 200);
  assert.equal((await billed.json()).trip.status, "FACTURADO");

  const closed = await request(`/api/trips/${trip.id}/close`, {
    method: "POST",
    headers: { cookie: administrativeLogin.cookie }
  });
  assert.equal((await closed.json()).trip.status, "CERRADO");

  const blockedUpdate = await request(`/api/trips/${trip.id}`, {
    method: "PUT",
    headers: { cookie: administrativeLogin.cookie, "content-type": "application/json" },
    body: JSON.stringify({ ...tripInput(), client: "Cambio no permitido" })
  });
  assert.equal(blockedUpdate.status, 409);

  const deniedReopen = await request(`/api/trips/${trip.id}/reopen`, {
    method: "POST",
    headers: { cookie: administrativeLogin.cookie }
  });
  assert.equal(deniedReopen.status, 403);

  const reopened = await request(`/api/trips/${trip.id}/reopen`, {
    method: "POST",
    headers: { cookie: adminLogin.cookie }
  });
  assert.equal((await reopened.json()).trip.status, "REABIERTO");

  const audit = await request("/api/audit", { headers: { cookie: adminLogin.cookie } });
  assert.equal(audit.status, 200);
  const actions = (await audit.json()).entries.filter((entry) => entry.entityType === "trip" && entry.recordId === String(trip.id)).map((entry) => entry.action);
  assert.deepEqual(actions.slice(0, 5), ["TRIP_REOPENED", "TRIP_CLOSED", "BILLING_UPDATED", "TRIP_SUBMITTED", "TRIP_CREATED"]);

  const deniedAudit = await request("/api/audit", { headers: { cookie: administrativeLogin.cookie } });
  assert.equal(deniedAudit.status, 403);
});

test("a draft cannot be sent to billing until both supporting photos are present", async () => {
  const driverLogin = await login("jperez", "clave-chofer-123");
  const { remitoPhoto, customsExitPhoto, ...tripWithoutPhotos } = tripInput();
  const created = await request("/api/trips", {
    method: "POST",
    headers: { cookie: driverLogin.cookie, "content-type": "application/json" },
    body: JSON.stringify(tripWithoutPhotos)
  });
  assert.equal(created.status, 201);
  const { trip } = await created.json();

  const submitted = await request(`/api/trips/${trip.id}/submit`, {
    method: "POST",
    headers: { cookie: driverLogin.cookie }
  });
  assert.equal(submitted.status, 409);

  const savedPhotos = await request(`/api/trips/${trip.id}`, {
    method: "PUT",
    headers: { cookie: driverLogin.cookie, "content-type": "application/json" },
    body: JSON.stringify({ ...tripWithoutPhotos, remitoPhoto, customsExitPhoto })
  });
  assert.equal(savedPhotos.status, 200);
  const submittedWithPhotos = await request(`/api/trips/${trip.id}/submit`, {
    method: "POST",
    headers: { cookie: driverLogin.cookie }
  });
  assert.equal((await submittedWithPhotos.json()).trip.status, "PENDIENTE_FACTURACION");
});

test("admin manages users, inactive accounts cannot log in, and password reset revokes sessions", async () => {
  const adminLogin = await login("admin01", "clave-admin-123");
  const invalidActive = await request("/api/users", {
    method: "POST",
    headers: { cookie: adminLogin.cookie, "content-type": "application/json" },
    body: JSON.stringify({
      fullName: "Usuario inválido", username: "invalid", password: "clave-invalida-123",
      role: "CHOFER", active: "false"
    })
  });
  assert.equal(invalidActive.status, 400);
  const created = await request("/api/users", {
    method: "POST",
    headers: { cookie: adminLogin.cookie, "content-type": "application/json" },
    body: JSON.stringify({
      fullName: "Nuevo Chofer", username: "nuevo", password: "clave-nueva-123",
      role: "CHOFER", active: true
    })
  });
  assert.equal(created.status, 201);
  const newUser = (await created.json()).user;
  assert.equal(newUser.role, "CHOFER");
  assert.equal(Object.hasOwn(newUser, "passwordHash"), false);

  const signedIn = await login("nuevo", "clave-nueva-123");
  assert.equal(signedIn.response.status, 200);
  const oldDriverSession = await login("jperez", "clave-chofer-123");
  const deactivated = await request(`/api/users/${newUser.id}`, {
    method: "PATCH",
    headers: { cookie: adminLogin.cookie, "content-type": "application/json" },
    body: JSON.stringify({ active: false, fullName: newUser.fullName, username: newUser.username, role: newUser.role })
  });
  assert.equal(deactivated.status, 200);
  assert.deepEqual(await (await request("/api/session", { headers: { cookie: signedIn.cookie } })).json(), { authenticated: false });
  assert.equal((await login("nuevo", "clave-nueva-123")).response.status, 401);

  const passwordReset = await request("/api/users/password", {
    method: "POST",
    headers: { cookie: adminLogin.cookie, "content-type": "application/json" },
    body: JSON.stringify({ username: "jperez", password: "clave-chofer-nueva" })
  });
  assert.equal(passwordReset.status, 200);
  assert.deepEqual(await (await request("/api/session", { headers: { cookie: oldDriverSession.cookie } })).json(), { authenticated: false });
  assert.equal((await login("jperez", "clave-chofer-nueva")).response.status, 200);
});

test("validates journey fields and photos, rejects cross-origin writes, and retains legacy admin access", async () => {
  const driverLogin = await login("jperez", "clave-chofer-nueva");
  const invalid = await request("/api/trips", {
    method: "POST",
    headers: { cookie: driverLogin.cookie, "content-type": "application/json" },
    body: JSON.stringify({ ...tripInput(), date: "2026-02-31" })
  });
  assert.equal(invalid.status, 400);
  const crossOrigin = await request("/api/trips", {
    method: "POST",
    headers: { cookie: driverLogin.cookie, origin: "https://example.invalid", "content-type": "application/json" },
    body: JSON.stringify(tripInput())
  });
  assert.equal(crossOrigin.status, 403);
  const invalidPhoto = await request("/api/trips", {
    method: "POST",
    headers: { cookie: driverLogin.cookie, "content-type": "application/json" },
    body: JSON.stringify({ ...tripInput(), remitoPhoto: "data:image/png;base64,AAAA" })
  });
  assert.equal(invalidPhoto.status, 400);
  const invalidPackageCount = await request("/api/trips", {
    method: "POST",
    headers: { cookie: driverLogin.cookie, "content-type": "application/json" },
    body: JSON.stringify({ ...tripInput(), packageCount: 0 })
  });
  assert.equal(invalidPackageCount.status, 400);

  const legacyDir = await fs.mkdtemp(path.join(os.tmpdir(), "bitacora-legacy-users-"));
  try {
    await fs.writeFile(path.join(legacyDir, "users.json"), JSON.stringify([{
      id: "legacy-id", username: "admin-old", role: "admin", active: true,
      passwordHash: await hashPassword("legacy-pass-123")
    }]));
    const legacyStore = createStore({ dataDir: legacyDir });
    const imported = await legacyStore.findUserByUsername("admin-old");
    assert.equal(imported.role, "ADMIN");
    assert.equal(imported.fullName, "admin-old");
  } finally {
    await fs.rm(legacyDir, { recursive: true, force: true });
  }
});
