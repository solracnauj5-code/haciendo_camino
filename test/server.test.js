const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { after, before, test } = require("node:test");
const { createUser, updateUserPassword } = require("../auth-utils");
const { createAppServer } = require("../server");

let dataDir;
let server;
let baseUrl;
let driver;
let secondDriver;
let admin;

before(async () => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "bitacora-auth-test-"));
  driver = await createUser(path.join(dataDir, "users.json"), "chofer01", "Clave-segura-123", "driver");
  secondDriver = await createUser(path.join(dataDir, "users.json"), "chofer02", "Otra-clave-456", "driver");
  admin = await createUser(path.join(dataDir, "users.json"), "admin01", "Admin-seguro-456", "admin");
  server = createAppServer({ dataDir, cookieSecure: false });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  if (dataDir) await fs.rm(dataDir, { recursive: true, force: true });
});

async function request(pathname, options = {}) {
  const headers = { origin: baseUrl, ...options.headers };
  const response = await fetch(`${baseUrl}${pathname}`, { ...options, headers });
  return response;
}

async function login(username, password) {
  const response = await request("/api/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password })
  });
  return { response, cookie: response.headers.get("set-cookie")?.split(";")[0] };
}

test("protects reports with company-issued accounts and enforces ownership", async () => {
  const unauthorized = await request("/api/reports");
  assert.equal(unauthorized.status, 401);

  const badLogin = await login("chofer01", "incorrecta");
  assert.equal(badLogin.response.status, 401);

  const signedIn = await login("chofer01", "Clave-segura-123");
  assert.equal(signedIn.response.status, 200);
  assert.ok(signedIn.cookie);
  const session = await request("/api/session", { headers: { cookie: signedIn.cookie } });
  assert.deepEqual((await session.json()).user, { id: driver.id, username: driver.username, role: "driver" });

  const saved = await request("/api/reports", {
    method: "POST",
    headers: { cookie: signedIn.cookie, "content-type": "application/json" },
    body: JSON.stringify({
      date: "2026-11-20",
      driver: "Chofer de prueba",
      unitType: "Camión",
      plate: "AA 123 BB",
      remitos: [{ number: "R-1", destination: "", status: "Entregado", note: "", photo: "" }],
      expenses: [],
      notes: ""
    })
  });
  assert.equal(saved.status, 201);
  const { report } = await saved.json();
  assert.equal(report.ownerId, driver.id);

  const secondLogin = await login("chofer02", "Otra-clave-456");
  const otherReports = await request("/api/reports", { headers: { cookie: secondLogin.cookie } });
  assert.deepEqual((await otherReports.json()).reports, []);
  const deniedDelete = await request(`/api/reports/${report.id}`, {
    method: "DELETE",
    headers: { cookie: secondLogin.cookie }
  });
  assert.equal(deniedDelete.status, 403);

  const adminLogin = await login("admin01", "Admin-seguro-456");
  const adminReports = await request("/api/reports", { headers: { cookie: adminLogin.cookie } });
  assert.equal((await adminReports.json()).reports.length, 1);

  const crossOrigin = await request("/api/reports", {
    method: "POST",
    headers: { cookie: signedIn.cookie, origin: "https://example.invalid", "content-type": "application/json" },
    body: JSON.stringify({})
  });
  assert.equal(crossOrigin.status, 403);

  const ownReports = await request("/api/reports", { headers: { cookie: signedIn.cookie } });
  assert.equal((await ownReports.json()).reports.length, 1);
  const deleted = await request(`/api/reports/${report.id}`, {
    method: "DELETE",
    headers: { cookie: signedIn.cookie }
  });
  assert.equal(deleted.status, 200);

  await updateUserPassword(path.join(dataDir, "users.json"), secondDriver.username, "Clave-nueva-7890");
  const staleSession = await request("/api/session", { headers: { cookie: secondLogin.cookie } });
  assert.deepEqual(await staleSession.json(), { authenticated: false });
  assert.equal((await login("chofer02", "Otra-clave-456")).response.status, 401);
  assert.equal((await login("chofer02", "Clave-nueva-7890")).response.status, 200);
});
