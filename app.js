const form = document.querySelector("#trip-create-form");
const loginForm = document.querySelector("#login-form");
const toast = document.querySelector("#toast");
const loginError = document.querySelector("#login-error");
const tripList = document.querySelector("#trip-list");
const MAX_PHOTO_SIZE = 1200;
const MAX_PHOTO_CHARS = 1_500_000;
const tripPhotoFields = ["remitoPhoto", "customsExitPhoto"];
let toastTimer;
let currentUser = null;
let trips = [];
let users = [];
let auditEntries = [];

const roleLabels = { ADMIN: "Admin", ADMINISTRATIVA: "Administrativa", CHOFER: "Chofer" };
const statusLabels = {
  BORRADOR: "Borrador",
  PENDIENTE_FACTURACION: "Pendiente de facturación",
  FACTURADO: "Facturado",
  CERRADO: "Cerrado",
  REABIERTO: "Reabierto"
};
const auditLabels = {
  USER_CREATED: "creó el usuario",
  USER_UPDATED: "actualizó el usuario",
  USER_PASSWORD_CHANGED: "cambió la contraseña de",
  TRIP_CREATED: "creó el viaje",
  TRIP_SUBMITTED: "envió a facturación el viaje",
  TRIP_UPDATED: "actualizó el viaje",
  BILLING_UPDATED: "cargó o modificó la facturación del viaje",
  TRIP_CLOSED: "cerró el viaje",
  TRIP_REOPENED: "reabrió el viaje"
};

async function apiRequest(url, options = {}) {
  const headers = { ...options.headers };
  if (options.body && !headers["content-type"]) headers["content-type"] = "application/json";
  let response;
  try {
    response = await fetch(url, { ...options, headers, credentials: "same-origin" });
  } catch (error) {
    console.error("No se pudo conectar con el servidor.", error);
    throw new Error("No se pudo conectar con el servidor. Verificá que la aplicación esté activa y recargá la página.");
  }
  let payload = {};
  try {
    payload = await response.json();
  } catch {
    if (response.ok) throw new Error("El servidor devolvió una respuesta inválida.");
  }
  if (!response.ok) {
    if (response.status === 401 && url !== "/api/login") showLogin("Tu sesión venció. Iniciá sesión nuevamente.");
    throw new Error(payload.error || "No se pudo completar la operación.");
  }
  return payload;
}

function showToast(message, isError = false) {
  toast.textContent = message;
  toast.classList.toggle("error", Boolean(isError));
  toast.classList.add("show");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("show"), 3200);
}

function showLogin(message = "") {
  currentUser = null;
  trips = [];
  document.querySelector("#app-shell").hidden = true;
  document.querySelector("#account-area").hidden = true;
  document.querySelector("#login-screen").hidden = false;
  loginError.textContent = message;
  loginError.hidden = !message;
}

function showApp(user) {
  currentUser = user;
  document.querySelector("#login-screen").hidden = true;
  document.querySelector("#app-shell").hidden = false;
  document.querySelector("#account-area").hidden = false;
  document.querySelector("#account-name").textContent = `${user.fullName} · ${roleLabels[user.role]}`;
  document.querySelector("#welcome-title").textContent = `Hola, ${user.fullName.split(" ")[0]}`;
  document.querySelector("#users-tab").hidden = !["ADMIN", "ADMINISTRATIVA"].includes(user.role);
  document.querySelector("#users-tab").textContent = user.role === "ADMIN" ? "Usuarios" : "Contraseñas";
  document.querySelector("#audit-tab").hidden = user.role !== "ADMIN";
  document.querySelector("#export-button").hidden = user.role === "CHOFER";
  document.querySelector("#trips-export-button").hidden = user.role === "CHOFER";
  document.querySelector("#create-trip-panel").hidden = user.role !== "CHOFER";
  document.querySelector("#user-create-panel").hidden = user.role !== "ADMIN";
  document.querySelector("#user-password-panel").hidden = !["ADMIN", "ADMINISTRATIVA"].includes(user.role);
  document.querySelector("#users-title").textContent = user.role === "ADMIN" ? "Administración de usuarios" : "Cambiar contraseña de usuario";
  document.querySelector("#users-description").textContent = user.role === "ADMIN"
    ? "Creá cuentas, asigná roles y desactivá accesos."
    : "Asigná manualmente una nueva contraseña cuando sea necesario.";
  document.querySelector("#user-list").hidden = user.role !== "ADMIN";
}

function localDateString(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function formatCurrency(value) {
  return new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 2 }).format(value || 0);
}

function formatDate(value, options = { day: "2-digit", month: "short", year: "numeric" }) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("es-AR", options).format(new Date(`${value.slice(0, 10)}T12:00:00`));
}

function formatDateTime(value) {
  return new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function formValues(formElement) {
  return Object.fromEntries(new FormData(formElement).entries());
}

function tripFormValues(formElement) {
  const values = formValues(formElement);
  values.packageCount = Number(values.packageCount);
  values.weightKg = Number(values.weightKg);
  values.emptyReturn = values.emptyReturn === "true";
  for (const field of tripPhotoFields) {
    const changedKey = `${field}Changed`;
    if (formElement.dataset[changedKey] === "true") {
      values[field] = formElement.dataset[field] || "";
    } else {
      delete values[field];
    }
  }
  return values;
}

function resizePhoto(file) {
  if (file.size > 20 * 1024 * 1024) {
    return Promise.reject(new Error("La foto original supera los 20 MB."));
  }
  return new Promise((resolve, reject) => {
    const image = new Image();
    const objectUrl = URL.createObjectURL(file);
    image.onload = () => {
      try {
        for (const maxSize of [MAX_PHOTO_SIZE, 1000, 800, 600]) {
          const scale = Math.min(1, maxSize / Math.max(image.naturalWidth, image.naturalHeight));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
          const context = canvas.getContext("2d");
          if (!context) throw new Error("No se pudo preparar la imagen.");
          context.fillStyle = "#fff";
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          for (const quality of [0.72, 0.58, 0.44]) {
            const photo = canvas.toDataURL("image/jpeg", quality);
            if (photo.length <= MAX_PHOTO_CHARS) {
              resolve(photo);
              return;
            }
          }
        }
        throw new Error("No se pudo comprimir la foto al tamaño permitido.");
      } catch (error) {
        reject(error);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("El archivo de imagen no es válido."));
    };
    image.src = objectUrl;
  });
}

function bindTripPhoto(formElement, field) {
  const input = formElement.querySelector(`[data-photo-input="${field}"]`);
  const preview = formElement.querySelector(`[data-photo-preview="${field}"]`);
  const removeButton = formElement.querySelector(`[data-photo-remove="${field}"]`);
  input.addEventListener("change", async (event) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      showToast("Elegí un archivo de imagen.", true);
      input.value = "";
      return;
    }
    const submitButton = formElement.querySelector('[type="submit"]');
    formElement.querySelectorAll(".trip-photo-input").forEach((photoInput) => { photoInput.disabled = true; });
    if (submitButton) submitButton.disabled = true;
    try {
      const photo = await resizePhoto(file);
      formElement.dataset[field] = photo;
      formElement.dataset[`${field}Changed`] = "true";
      preview.src = photo;
      preview.hidden = false;
      removeButton.hidden = false;
    } catch (error) {
      console.error("No se pudo procesar la foto.", error);
      showToast(error.message || "No se pudo procesar la foto.", true);
      input.value = "";
    } finally {
      formElement.querySelectorAll(".trip-photo-input").forEach((photoInput) => { photoInput.disabled = false; });
      if (submitButton) submitButton.disabled = false;
    }
  });
  removeButton.addEventListener("click", () => {
    formElement.dataset[field] = "";
    formElement.dataset[`${field}Changed`] = "true";
    input.value = "";
    preview.removeAttribute("src");
    preview.hidden = true;
    removeButton.hidden = true;
  });
}

function selectedPeriod() {
  const from = document.querySelector("#period-from").value;
  const to = document.querySelector("#period-to").value;
  return trips.filter((trip) => (!from || trip.date >= from) && (!to || trip.date <= to));
}

function renderDashboard() {
  const stats = document.querySelector("#dashboard-stats");
  let items;
  if (currentUser.role === "CHOFER") {
    const ownTrips = trips;
    items = [
      ["Viajes abiertos", ownTrips.filter((trip) => ["BORRADOR", "REABIERTO"].includes(trip.status)).length, "En curso"],
      ["Pendientes", ownTrips.filter((trip) => trip.status === "PENDIENTE_FACTURACION").length, "Esperan facturación"],
      ["Historial", ownTrips.length, "Viajes registrados"]
    ];
    document.querySelector("#dashboard-description").textContent = "Tus viajes y el estado de cada jornada.";
  } else {
    const periodTrips = selectedPeriod();
    items = [
      ["Pendientes de facturación", periodTrips.filter((trip) => trip.status === "PENDIENTE_FACTURACION").length, "Requieren atención"],
      ["Facturados", periodTrips.filter((trip) => trip.status === "FACTURADO").length, "Listos para cierre"],
      ["Cerrados", periodTrips.filter((trip) => trip.status === "CERRADO").length, "Finalizados"],
      ["Total facturado", formatCurrency(periodTrips.reduce((sum, trip) => sum + (trip.invoiceAmount || 0), 0)), "En el período seleccionado"]
    ];
    if (currentUser.role === "ADMIN") {
      items.push(["Usuarios activos", users.filter((user) => user.active).length, "Cuentas habilitadas"]);
    }
    document.querySelector("#dashboard-description").textContent = "Totales por período y seguimiento de la operación.";
  }
  stats.innerHTML = items.map(([label, value, caption]) => `
    <article class="stat-card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(caption)}</small></article>
  `).join("");
}

function canEditTrip(trip) {
  if (currentUser.role === "CHOFER") {
    return trip.driverId === currentUser.id && !["CERRADO", "REABIERTO"].includes(trip.status);
  }
  return trip.status !== "CERRADO";
}

function tripCardMarkup(trip) {
  const canEdit = canEditTrip(trip);
  const canBill = ["ADMIN", "ADMINISTRATIVA"].includes(currentUser.role) &&
    ["PENDIENTE_FACTURACION", "FACTURADO", "REABIERTO"].includes(trip.status);
  const canClose = ["ADMIN", "ADMINISTRATIVA"].includes(currentUser.role) && trip.status === "FACTURADO";
  const canReopen = currentUser.role === "ADMIN" && trip.status === "CERRADO";
  const canSubmit = currentUser.role === "CHOFER" && trip.driverId === currentUser.id && trip.status === "BORRADOR";
  return `
    <article class="trip-card">
      <div class="trip-card-head">
        <div><span class="trip-id">VIAJE #${trip.id}</span><h3>${escapeHtml(trip.client)}</h3></div>
        <span class="status-badge status-${trip.status.toLowerCase()}">${escapeHtml(statusLabels[trip.status])}</span>
      </div>
      <div class="trip-facts">
        <span><small>Fecha de carga</small><strong>${escapeHtml(formatDate(trip.date))}</strong></span>
        <span><small>Chofer</small><strong>${escapeHtml(trip.driverName || "")}</strong></span>
        <span><small>Despacho / permiso</small><strong>${escapeHtml(trip.dispatchNumber || "—")}</strong></span>
        <span><small>Lugar de carga</small><strong>${escapeHtml(trip.origin)}</strong></span>
        <span><small>Lugar de entrega</small><strong>${escapeHtml(trip.destination)}</strong></span>
        <span><small>Cantidad de bultos</small><strong>${escapeHtml(trip.packageCount ?? "—")}</strong></span>
        <span><small>Peso</small><strong>${trip.weightKg == null ? "—" : `${escapeHtml(trip.weightKg)} kg`}</strong></span>
        <span><small>Devolución de vacío</small><strong>${trip.emptyReturn ? "Sí" : "No corresponde"}</strong></span>
        <span><small>Importe facturado</small><strong>${trip.invoiceAmount == null ? "—" : escapeHtml(formatCurrency(trip.invoiceAmount))}</strong></span>
      </div>
      ${trip.notes ? `<p class="trip-notes"><strong>Observaciones:</strong> ${escapeHtml(trip.notes)}</p>` : ""}
      ${trip.adminNotes ? `<p class="trip-notes"><strong>Administración:</strong> ${escapeHtml(trip.adminNotes)}</p>` : ""}
      ${trip.invoiceDate ? `<p class="trip-meta">Facturado el ${escapeHtml(formatDate(trip.invoiceDate))}</p>` : ""}
      <p class="trip-meta">Creado ${escapeHtml(formatDateTime(trip.createdAt))} · Modificado ${escapeHtml(formatDateTime(trip.modifiedAt))}</p>
      <div class="trip-photo-gallery">
        ${trip.hasRemitoPhoto ? `<figure><figcaption>Remito</figcaption><img class="trip-photo-view" src="/api/trips/${trip.id}/photos/remito" alt="Foto del remito del viaje ${trip.id}" loading="lazy"></figure>` : ""}
        ${trip.hasCustomsExitPhoto ? `<figure><figcaption>Salida de aduana</figcaption><img class="trip-photo-view" src="/api/trips/${trip.id}/photos/customs-exit" alt="Foto de salida de aduana del viaje ${trip.id}" loading="lazy"></figure>` : ""}
      </div>
      <div class="trip-actions">
        ${canEdit ? '<button class="secondary-button" type="button" data-action="toggle-edit">Editar viaje</button>' : ""}
        ${canSubmit ? '<button class="primary-button" type="button" data-action="submit">Enviar a facturación</button>' : ""}
        ${canClose ? '<button class="primary-button" type="button" data-action="close">Cerrar viaje</button>' : ""}
        ${canReopen ? '<button class="secondary-button" type="button" data-action="reopen">Reabrir viaje</button>' : ""}
      </div>
      ${canEdit ? `
        <form class="trip-edit-form inline-editor" data-trip-edit hidden>
          <div class="form-grid">
            <label class="field"><span>Fecha de carga</span><input name="date" type="date" value="${escapeHtml(trip.date)}" required></label>
            <label class="field"><span>Cliente</span><input name="client" maxlength="160" value="${escapeHtml(trip.client)}" required></label>
            <label class="field"><span>Número de despacho o permiso de embarque <small>(si corresponde)</small></span><input name="dispatchNumber" maxlength="100" value="${escapeHtml(trip.dispatchNumber || "")}"></label>
            <label class="field"><span>Lugar de carga</span><input name="origin" maxlength="250" value="${escapeHtml(trip.origin)}" required></label>
            <label class="field"><span>Lugar de entrega</span><input name="destination" maxlength="250" value="${escapeHtml(trip.destination)}" required></label>
            <label class="field"><span>Cantidad de bultos</span><input name="packageCount" type="number" min="1" max="100000" step="1" value="${escapeHtml(trip.packageCount ?? "")}" required></label>
            <label class="field"><span>Peso (kg)</span><input name="weightKg" type="number" min="0.01" max="9999999999.99" step="0.01" value="${escapeHtml(trip.weightKg ?? "")}" required></label>
            <label class="field"><span>Devolución de vacío <small>(si corresponde)</small></span><select name="emptyReturn" required><option value="">Seleccionar</option><option value="false" ${trip.emptyReturn === false ? "selected" : ""}>No corresponde</option><option value="true" ${trip.emptyReturn === true ? "selected" : ""}>Sí, corresponde</option></select></label>
            <label class="field field-wide"><span>Observaciones</span><textarea name="notes" rows="2" maxlength="2000">${escapeHtml(trip.notes)}</textarea></label>
          </div>
          <div class="photo-fields">
            <div class="photo-row trip-photo-row">
              <label class="photo-button"><span aria-hidden="true">▧</span> Foto del remito<input class="trip-photo-input" data-photo-input="remitoPhoto" type="file" accept="image/*" capture="environment"></label>
              <span class="photo-hint">Reemplazá o quitá la foto cargada.</span>
              <img class="trip-photo-preview" data-photo-preview="remitoPhoto" alt="Vista previa del remito" ${trip.hasRemitoPhoto ? `src="/api/trips/${trip.id}/photos/remito"` : "hidden"}>
              <button class="remove-photo-button" data-photo-remove="remitoPhoto" type="button" ${trip.hasRemitoPhoto ? "" : "hidden"}>Quitar foto</button>
            </div>
            <div class="photo-row trip-photo-row">
              <label class="photo-button"><span aria-hidden="true">▧</span> Foto de salida de aduana<input class="trip-photo-input" data-photo-input="customsExitPhoto" type="file" accept="image/*" capture="environment"></label>
              <span class="photo-hint">Reemplazá o quitá la foto cargada.</span>
              <img class="trip-photo-preview" data-photo-preview="customsExitPhoto" alt="Vista previa de la salida de aduana" ${trip.hasCustomsExitPhoto ? `src="/api/trips/${trip.id}/photos/customs-exit"` : "hidden"}>
              <button class="remove-photo-button" data-photo-remove="customsExitPhoto" type="button" ${trip.hasCustomsExitPhoto ? "" : "hidden"}>Quitar foto</button>
            </div>
          </div>
          <button class="primary-button" type="submit">Guardar cambios</button>
        </form>` : ""}
      <form class="billing-form billing-panel inline-editor">
        <h4>Facturación</h4>
        ${canBill ? "" : `<p class="billing-lock-note">${currentUser.role === "CHOFER" ? "Sólo Admin y Administración pueden editar estos datos." : trip.status === "CERRADO" ? "El viaje está cerrado. Un Admin debe reabrirlo para editar la facturación." : "Se habilita cuando el viaje pase a pendiente de facturación."}</p>`}
        <div class="form-grid">
          <label class="field"><span>Importe facturado (ARS)</span><input name="invoiceAmount" type="number" min="0.01" step="0.01" value="${trip.invoiceAmount == null ? "" : escapeHtml(trip.invoiceAmount)}" ${canBill ? "required" : "disabled"}></label>
          <label class="field"><span>Fecha de facturación</span><input name="invoiceDate" type="date" value="${escapeHtml(trip.invoiceDate || "")}" ${canBill ? "required" : "disabled"}></label>
          <label class="field field-wide"><span>Observaciones administrativas</span><textarea name="adminNotes" rows="2" maxlength="2000" ${canBill ? "" : "disabled"}>${escapeHtml(trip.adminNotes)}</textarea></label>
        </div>
        <button class="primary-button" type="submit" ${canBill ? "" : "disabled"}>Guardar facturación</button>
      </form>
    </article>`;
}

function renderTrips() {
  document.querySelector("#trip-count").textContent = String(trips.length);
  const query = document.querySelector("#trip-search").value.trim().toLocaleLowerCase("es-AR");
  const filtered = trips.filter((trip) => [
    trip.driverName, trip.client, trip.dispatchNumber, trip.remito, trip.origin, trip.destination, statusLabels[trip.status]
  ].some((value) => String(value || "").toLocaleLowerCase("es-AR").includes(query)));
  if (!filtered.length) {
    tripList.innerHTML = `<div class="empty-state"><strong>${trips.length ? "No hay resultados" : "Todavía no hay viajes"}</strong>${trips.length ? "Probá con otro término." : "Cuando registres un viaje, aparecerá acá."}</div>`;
    return;
  }
  tripList.innerHTML = filtered.map(tripCardMarkup).join("");
  tripList.querySelectorAll(".trip-card").forEach((card, index) => bindTripCard(card, filtered[index]));
}

async function runTripAction(trip, action, confirmMessage) {
  if (confirmMessage && !window.confirm(confirmMessage)) return;
  try {
    await apiRequest(`/api/trips/${trip.id}/${action}`, { method: "POST" });
    await refreshTrips();
    showToast(action === "submit" ? "Viaje enviado a facturación." : action === "close" ? "Viaje cerrado." : "Viaje reabierto.");
  } catch (error) {
    showToast(error.message, true);
  }
}

function bindTripCard(card, trip) {
  const toggleButton = card.querySelector('[data-action="toggle-edit"]');
  if (toggleButton) toggleButton.addEventListener("click", () => {
    const editor = card.querySelector("[data-trip-edit]");
    editor.hidden = !editor.hidden;
  });
  const submitButton = card.querySelector('[data-action="submit"]');
  if (submitButton) submitButton.addEventListener("click", () => runTripAction(trip, "submit"));
  const closeButton = card.querySelector('[data-action="close"]');
  if (closeButton) closeButton.addEventListener("click", () => runTripAction(trip, "close", "¿Cerrar este viaje? No podrá modificarse hasta que un administrador lo reabra."));
  const reopenButton = card.querySelector('[data-action="reopen"]');
  if (reopenButton) reopenButton.addEventListener("click", () => runTripAction(trip, "reopen", "¿Reabrir este viaje cerrado? La acción quedará registrada en auditoría."));

  const editForm = card.querySelector("[data-trip-edit]");
  if (editForm) {
    for (const field of tripPhotoFields) bindTripPhoto(editForm, field);
    editForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        await apiRequest(`/api/trips/${trip.id}`, { method: "PUT", body: JSON.stringify(tripFormValues(editForm)) });
        await refreshTrips();
        showToast("Viaje actualizado.");
      } catch (error) {
        showToast(error.message, true);
      }
    });
  }

  const billingForm = card.querySelector(".billing-form");
  if (billingForm) billingForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const values = formValues(billingForm);
      values.invoiceAmount = Number(values.invoiceAmount);
      await apiRequest(`/api/trips/${trip.id}/billing`, { method: "PUT", body: JSON.stringify(values) });
      await refreshTrips();
      showToast("Facturación guardada. El viaje está listo para cerrar.");
    } catch (error) {
      showToast(error.message, true);
    }
  });
}

async function refreshTrips() {
  try {
    const result = await apiRequest("/api/trips");
    trips = result.trips;
    renderTrips();
    renderDashboard();
  } catch (error) {
    showToast(error.message, true);
  }
}

function renderUsers() {
  const userList = document.querySelector("#user-list");
  if (!users.length) {
    userList.innerHTML = '<div class="empty-state"><strong>No hay usuarios</strong></div>';
    return;
  }
  userList.innerHTML = users.map((user) => `
    <form class="user-card user-edit-form" data-user-id="${escapeHtml(user.id)}">
      <div class="user-card-heading"><strong>${escapeHtml(user.fullName)}</strong><span class="status-badge ${user.active ? "status-active" : "status-inactive"}">${user.active ? "Activo" : "Inactivo"}</span></div>
      <div class="user-edit-grid">
        <label class="field"><span>Nombre completo</span><input name="fullName" maxlength="120" value="${escapeHtml(user.fullName)}" required></label>
        <label class="field"><span>Usuario</span><input name="username" minlength="3" maxlength="32" value="${escapeHtml(user.username)}" required></label>
        <label class="field"><span>Rol</span><select name="role">
          <option value="CHOFER" ${user.role === "CHOFER" ? "selected" : ""}>Chofer</option>
          <option value="ADMINISTRATIVA" ${user.role === "ADMINISTRATIVA" ? "selected" : ""}>Administrativa</option>
          <option value="ADMIN" ${user.role === "ADMIN" ? "selected" : ""}>Admin</option>
        </select></label>
        <label class="field"><span>Estado</span><select name="active"><option value="true" ${user.active ? "selected" : ""}>Activo</option><option value="false" ${!user.active ? "selected" : ""}>Inactivo</option></select></label>
        <label class="field"><span>Nueva contraseña <small>(opcional)</small></span><input name="password" type="password" minlength="8" autocomplete="new-password" placeholder="Sin cambios"></label>
      </div>
      <button class="secondary-button" type="submit">Guardar usuario</button>
    </form>
  `).join("");
  userList.querySelectorAll(".user-edit-form").forEach((userForm) => userForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = formValues(userForm);
    values.active = values.active === "true";
    if (!values.password) delete values.password;
    try {
      await apiRequest(`/api/users/${encodeURIComponent(userForm.dataset.userId)}`, { method: "PATCH", body: JSON.stringify(values) });
      await refreshUsers();
      showToast("Usuario actualizado.");
    } catch (error) {
      showToast(error.message, true);
    }
  }));
}

async function refreshUsers() {
  if (currentUser.role !== "ADMIN") return;
  try {
    const result = await apiRequest("/api/users");
    users = result.users;
    renderUsers();
    renderDashboard();
  } catch (error) {
    showToast(error.message, true);
  }
}

function renderAudit() {
  const auditList = document.querySelector("#audit-list");
  if (!auditEntries.length) {
    auditList.innerHTML = '<div class="empty-state"><strong>Sin movimientos de auditoría</strong></div>';
    return;
  }
  auditList.innerHTML = auditEntries.map((entry) => {
    const action = auditLabels[entry.action] || entry.action;
    const record = entry.entityType === "trip" ? `viaje #${entry.recordId}` : `usuario ${entry.newValue?.username || entry.previousValue?.username || ""}`;
    const detail = entry.previousValue && entry.newValue
      ? `<details><summary>Ver cambios</summary><pre>${escapeHtml(JSON.stringify({ antes: entry.previousValue, después: entry.newValue }, null, 2))}</pre></details>`
      : "";
    return `<article class="audit-card"><div><strong>${escapeHtml(entry.actorName)}</strong> ${escapeHtml(action)} ${escapeHtml(record)}<small>${escapeHtml(formatDateTime(entry.createdAt))}</small></div>${detail}</article>`;
  }).join("");
}

async function refreshAudit() {
  try {
    const result = await apiRequest("/api/audit");
    auditEntries = result.entries;
    renderAudit();
  } catch (error) {
    showToast(error.message, true);
  }
}

function escapeCsv(value) {
  let text = String(value ?? "");
  if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function exportCsv() {
  const selected = selectedPeriod();
  if (!selected.length) {
    showToast("No hay viajes para exportar en el período seleccionado.", true);
    return;
  }
  const rows = [[
    "ID", "Fecha de carga", "Chofer", "Cliente", "Despacho / permiso de embarque", "Lugar de carga",
    "Lugar de entrega", "Cantidad de bultos", "Peso (kg)", "Devolución de vacío", "Foto de remito",
    "Foto de salida de aduana", "Remito", "Estado", "Importe facturado (ARS)", "Fecha facturación",
    "Observaciones", "Observaciones administrativas"
  ]];
  for (const trip of selected) {
    rows.push([
      trip.id, trip.date, trip.driverName, trip.client, trip.dispatchNumber, trip.origin, trip.destination,
      trip.packageCount, trip.weightKg == null ? "" : Number(trip.weightKg).toFixed(2),
      trip.emptyReturn ? "Sí" : "No corresponde", trip.hasRemitoPhoto ? "Sí" : "No",
      trip.hasCustomsExitPhoto ? "Sí" : "No", trip.remito, statusLabels[trip.status],
      trip.invoiceAmount == null ? "" : Number(trip.invoiceAmount).toFixed(2),
      trip.invoiceDate, trip.notes, trip.adminNotes
    ]);
  }
  const csv = `\uFEFF${rows.map((row) => row.map(escapeCsv).join(";")).join("\r\n")}`;
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `viajes-transporte-${localDateString(new Date())}.csv`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function restoreSession() {
  try {
    const result = await apiRequest("/api/session");
    if (!result.authenticated) {
      showLogin();
      return;
    }
    showApp(result.user);
    await Promise.all([refreshTrips(), refreshUsers()]);
  } catch (error) {
    showLogin(`No se pudo conectar con el servidor: ${error.message}`);
  }
}

const now = new Date();
document.querySelector("#today-label").textContent = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "long", year: "numeric" }).format(now);
form.elements.date.value = localDateString(now);
document.querySelector("#period-from").value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
document.querySelector("#period-to").value = localDateString(now);

document.querySelectorAll(".tab").forEach((tab) => tab.addEventListener("click", async () => {
  document.querySelectorAll(".tab").forEach((item) => item.classList.toggle("active", item === tab));
  document.querySelectorAll(".view").forEach((view) => view.classList.toggle("active", view.id === tab.dataset.view));
  if (tab.dataset.view === "trips") await refreshTrips();
  if (tab.dataset.view === "users" && currentUser.role === "ADMIN") await refreshUsers();
  if (tab.dataset.view === "audit") await refreshAudit();
}));

document.querySelector("#trip-search").addEventListener("input", renderTrips);
document.querySelector("#period-from").addEventListener("change", renderDashboard);
document.querySelector("#period-to").addEventListener("change", renderDashboard);
document.querySelector("#export-button").addEventListener("click", exportCsv);
document.querySelector("#trips-export-button").addEventListener("click", exportCsv);
for (const field of tripPhotoFields) bindTripPhoto(form, field);

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!loginForm.reportValidity()) return;
  const button = document.querySelector("#login-button");
  button.disabled = true;
  loginError.hidden = true;
  try {
    const values = formValues(loginForm);
    const result = await apiRequest("/api/login", { method: "POST", body: JSON.stringify(values) });
    loginForm.reset();
    showApp(result.user);
    await Promise.all([refreshTrips(), refreshUsers()]);
    document.querySelector('[data-view="dashboard"]').click();
  } catch (error) {
    loginError.textContent = error.message;
    loginError.hidden = false;
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#logout-button").addEventListener("click", async () => {
  try {
    await apiRequest("/api/logout", { method: "POST" });
    showLogin();
  } catch (error) {
    showToast(error.message, true);
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!form.reportValidity()) return;
  const button = form.querySelector('[type="submit"]');
  button.disabled = true;
  try {
    await apiRequest("/api/trips", { method: "POST", body: JSON.stringify(tripFormValues(form)) });
    form.reset();
    form.elements.date.value = localDateString(new Date());
    for (const field of tripPhotoFields) {
      form.dataset[field] = "";
      form.dataset[`${field}Changed`] = "false";
      const preview = form.querySelector(`[data-photo-preview="${field}"]`);
      preview.removeAttribute("src");
      preview.hidden = true;
      form.querySelector(`[data-photo-remove="${field}"]`).hidden = true;
    }
    await refreshTrips();
    showToast("Viaje guardado como borrador.");
  } catch (error) {
    showToast(error.message, true);
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#user-create-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const userForm = event.currentTarget;
  if (!userForm.reportValidity()) return;
  try {
    await apiRequest("/api/users", { method: "POST", body: JSON.stringify(formValues(userForm)) });
    userForm.reset();
    await refreshUsers();
    showToast("Usuario creado. Entregá la contraseña por un canal seguro.");
  } catch (error) {
    showToast(error.message, true);
  }
});

document.querySelector("#user-password-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const passwordForm = event.currentTarget;
  if (!passwordForm.reportValidity()) return;
  try {
    await apiRequest("/api/users/password", { method: "POST", body: JSON.stringify(formValues(passwordForm)) });
    passwordForm.reset();
    showToast("Contraseña actualizada.");
  } catch (error) {
    showToast(error.message, true);
  }
});

restoreSession();
