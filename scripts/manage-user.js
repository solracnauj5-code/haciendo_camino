const { hashPassword } = require("../auth-utils");
const { createStore } = require("../data-store");

function readHidden(prompt) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    return Promise.reject(new Error("La contraseña debe ingresarse en una terminal interactiva."));
  }

  return new Promise((resolve, reject) => {
    const input = process.stdin;
    let value = "";
    let finished = false;
    process.stdout.write(prompt);
    input.setEncoding("utf8");
    input.setRawMode(true);
    input.resume();

    function finish(error) {
      if (finished) return;
      finished = true;
      input.removeListener("data", onData);
      input.setRawMode(false);
      process.stdout.write("\n");
      if (error) reject(error);
      else resolve(value);
    }

    function onData(chunk) {
      for (const character of chunk) {
        if (character === "\u0003") {
          finish(new Error("Operación cancelada."));
          return;
        }
        if (character === "\r" || character === "\n") {
          finish();
          return;
        }
        if (character === "\u007f" || character === "\b") {
          value = value.slice(0, -1);
          continue;
        }
        value += character;
      }
    }

    input.on("data", onData);
  });
}

async function main() {
  const [, , action, username, requestedRole = "ADMIN"] = process.argv;
  const role = requestedRole.toUpperCase();
  if (!["create", "reset"].includes(action) || !username ||
      (action === "create" && !["ADMIN", "ADMINISTRATIVA", "CHOFER"].includes(role))) {
    throw new Error("Uso: npm run user:create -- <usuario> [ADMIN|ADMINISTRATIVA|CHOFER] | npm run user:reset -- <usuario>");
  }
  if (!/^[a-z0-9._-]{3,32}$/i.test(username.trim())) throw new Error("El usuario debe tener entre 3 y 32 caracteres válidos.");

  const password = await readHidden("Contraseña (mínimo 8 caracteres): ");
  const confirmation = await readHidden("Repetí la contraseña: ");
  if (password !== confirmation) throw new Error("Las contraseñas no coinciden.");
  if (password.length < 8 || password.length > 256) throw new Error("La contraseña debe tener entre 8 y 256 caracteres.");

  const store = createStore();
  const normalizedUsername = username.trim().toLowerCase();
  const passwordHash = await hashPassword(password);
  const user = action === "create"
    ? await store.createUser({
      fullName: normalizedUsername,
      username: normalizedUsername,
      passwordHash,
      role,
      active: true
    }, null)
    : await (async () => {
      const current = await store.findUserByUsername(normalizedUsername);
      if (!current) throw new Error(`No existe el usuario "${normalizedUsername}".`);
      return store.updateUser(current.id, null, () => ({ passwordHash }), "USER_PASSWORD_CHANGED");
    })();
  const actionMessage = action === "create" ? "Cuenta creada" : "Contraseña actualizada";
  console.log(`${actionMessage}: ${user.username} (${user.role}). Entregá la contraseña al usuario por un canal seguro.`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
