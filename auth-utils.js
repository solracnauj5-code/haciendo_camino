const { promisify } = require("node:util");
const { randomBytes, randomUUID, scrypt: scryptCallback, timingSafeEqual } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");

const scrypt = promisify(scryptCallback);
const SCRYPT_COST = 32768;
const SCRYPT_OPTIONS = { N: SCRYPT_COST, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const HASH_BYTES = 64;

async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, HASH_BYTES, SCRYPT_OPTIONS);
  return `scrypt$${SCRYPT_COST}$8$1$${salt.toString("hex")}$${hash.toString("hex")}`;
}

async function verifyPassword(password, encodedHash) {
  const parts = typeof encodedHash === "string" ? encodedHash.split("$") : [];
  const validFormat = parts.length === 6 && parts[0] === "scrypt" &&
    Number(parts[1]) === SCRYPT_COST && parts[2] === "8" && parts[3] === "1" &&
    /^[a-f0-9]{32}$/.test(parts[4]) && /^[a-f0-9]{128}$/.test(parts[5]);
  const salt = validFormat ? Buffer.from(parts[4], "hex") : Buffer.alloc(16, 1);
  const expected = validFormat ? Buffer.from(parts[5], "hex") : Buffer.alloc(HASH_BYTES);
  const actual = await scrypt(password, salt, HASH_BYTES, SCRYPT_OPTIONS);
  return validFormat && timingSafeEqual(actual, expected);
}

async function readJsonFile(filePath, fallback) {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}

async function writeJsonFile(filePath, value) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await fs.writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    await fs.rename(temporaryPath, filePath);
  } catch (error) {
    await fs.rm(temporaryPath, { force: true });
    throw error;
  }
}

async function createUser(usersPath, username, password, role = "driver") {
  const normalizedUsername = String(username || "").trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(normalizedUsername)) {
    throw new Error("El usuario debe tener entre 3 y 32 caracteres: letras, números, punto, guion o guion bajo.");
  }
  if (!["driver", "admin"].includes(role)) {
    throw new Error("El rol debe ser driver o admin.");
  }
  if (typeof password !== "string" || password.length < 12 || password.length > 256) {
    throw new Error("La contraseña debe tener entre 12 y 256 caracteres.");
  }

  const users = await readJsonFile(usersPath, []);
  if (!Array.isArray(users)) throw new Error("El archivo de usuarios no tiene un formato válido.");
  if (users.some((user) => user.username === normalizedUsername)) {
    throw new Error(`El usuario "${normalizedUsername}" ya existe.`);
  }

  const user = {
    id: randomUUID(),
    username: normalizedUsername,
    role,
    passwordHash: await hashPassword(password),
    createdAt: new Date().toISOString()
  };
  await writeJsonFile(usersPath, [...users, user]);
  return { id: user.id, username: user.username, role: user.role };
}

async function updateUserPassword(usersPath, username, password) {
  const normalizedUsername = String(username || "").trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(normalizedUsername)) {
    throw new Error("El nombre de usuario no es válido.");
  }
  if (typeof password !== "string" || password.length < 12 || password.length > 256) {
    throw new Error("La contraseña debe tener entre 12 y 256 caracteres.");
  }

  const users = await readJsonFile(usersPath, []);
  if (!Array.isArray(users)) throw new Error("El archivo de usuarios no tiene un formato válido.");
  const userIndex = users.findIndex((user) => user.username === normalizedUsername);
  if (userIndex < 0) throw new Error(`No existe el usuario "${normalizedUsername}".`);
  const updatedUser = { ...users[userIndex], passwordHash: await hashPassword(password) };
  await writeJsonFile(usersPath, users.map((user, index) => index === userIndex ? updatedUser : user));
  return { id: updatedUser.id, username: updatedUser.username, role: updatedUser.role };
}

module.exports = { createUser, hashPassword, readJsonFile, updateUserPassword, verifyPassword, writeJsonFile };
