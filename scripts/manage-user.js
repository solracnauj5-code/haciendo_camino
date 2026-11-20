const path = require("node:path");
const { createUser, updateUserPassword } = require("../auth-utils");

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
  const [, , action, username, role = "driver"] = process.argv;
  if (!["create", "reset"].includes(action) || !username ||
      (action === "create" && !["driver", "admin"].includes(role))) {
    throw new Error("Uso: npm run user:create -- <usuario> [driver|admin] | npm run user:reset -- <usuario>");
  }

  const password = await readHidden("Contraseña (mínimo 12 caracteres): ");
  const confirmation = await readHidden("Repetí la contraseña: ");
  if (password !== confirmation) throw new Error("Las contraseñas no coinciden.");

  const usersPath = path.join(__dirname, "..", "data", "users.json");
  const user = action === "create"
    ? await createUser(usersPath, username, password, role)
    : await updateUserPassword(usersPath, username, password);
  const actionMessage = action === "create" ? "Cuenta creada" : "Contraseña actualizada";
  console.log(`${actionMessage}: ${user.username} (${user.role}). Entregá la contraseña al usuario por un canal seguro.`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
