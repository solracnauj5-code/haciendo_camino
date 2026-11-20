const MAX_PHOTO_SIZE = 900;
const PHOTO_QUALITY = 0.72;

const form = document.querySelector("#report-form");
const loginForm = document.querySelector("#login-form");
const remitosList = document.querySelector("#remitos-list");
const expensesList = document.querySelector("#expenses-list");
const historyList = document.querySelector("#history-list");
const toast = document.querySelector("#toast");
const loginError = document.querySelector("#login-error");
let toastTimer;
let currentUser = null;
let reports = [];

async function apiRequest(url, options = {}) {
  const headers = { ...options.headers };
  if (options.body && !headers["content-type"]) headers["content-type"] = "application/json";
  const response = await fetch(url, { ...options, headers, credentials: "same-origin" });
  let payload = {};
  try {
    payload = await response.json();
  } catch {
    if (response.ok) throw new Error("El servidor devolvió una respuesta inválida.");
  }
  if (!response.ok) {
    if (response.status === 401 && url !== "/api/login") {
      showLogin("Tu sesión venció. Iniciá sesión nuevamente.");
    }
    throw new Error(payload.error || "No se pudo completar la operación.");
  }
  return payload;
}

function showToast(message, isError) {
  toast.textContent = message;
  toast.classList.toggle("error", Boolean(isError));
  toast.classList.add("show");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("show"), 3200);
}

function showLogin(message = "") {
  currentUser = null;
  reports = [];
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
  document.querySelector("#account-name").textContent =
    `${user.username} · ${user.role === "admin" ? "Administración" : "Chofer"}`;
}

function localDateString(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addEntry(type) {
  const template = document.querySelector(`#${type}-template`);
  const target = type === "remito" ? remitosList : expensesList;
  const entry = template.content.firstElementChild.cloneNode(true);
  entry.querySelector(".remove-button").addEventListener("click", () => entry.remove());
  entry.querySelector('[data-field="photo"]').addEventListener("change", async (event) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      showToast("Elegí un archivo de imagen.", true);
      event.target.value = "";
      return;
    }
    try {
      const photo = await resizePhoto(file);
      entry.dataset.photo = photo;
      const preview = entry.querySelector(".photo-preview");
      preview.src = photo;
      preview.hidden = false;
    } catch (error) {
      console.error("No se pudo procesar la foto.", error);
      showToast("No se pudo procesar la foto. Probá con otra imagen.", true);
      event.target.value = "";
    }
  });
  target.appendChild(entry);
}

function resetReportForm() {
  form.reset();
  document.querySelector("#report-date").value = localDateString(new Date());
  remitosList.replaceChildren();
  expensesList.replaceChildren();
  addEntry("remito");
  addEntry("expense");
}

function resizePhoto(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const objectUrl = URL.createObjectURL(file);
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const scale = Math.min(1, MAX_PHOTO_SIZE / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d");
      if (!context) {
        reject(new Error("No se pudo preparar la imagen."));
        return;
      }
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/jpeg", PHOTO_QUALITY));
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Archivo de imagen inválido."));
    };
    image.src = objectUrl;
  });
}

function readEntries(container, type) {
  const entries = Array.from(container.children);
  if (type === "remito") {
    return entries.map((entry) => ({
      number: entry.querySelector('[data-field="number"]').value.trim(),
      destination: entry.querySelector('[data-field="destination"]').value.trim(),
      status: entry.querySelector('[data-field="status"]').value,
      note: entry.querySelector('[data-field="note"]').value.trim(),
      photo: entry.dataset.photo || ""
    })).filter((item) => item.number);
  }
  return entries.map((entry) => ({
    category: entry.querySelector('[data-field="category"]').value,
    amount: Number(entry.querySelector('[data-field="amount"]').value),
    detail: entry.querySelector('[data-field="detail"]').value.trim(),
    photo: entry.dataset.photo || ""
  })).filter((item) => item.category && item.amount > 0);
}

function formatCurrency(value) {
  return new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 2 }).format(value || 0);
}

function formatDate(value, options) {
  return new Intl.DateTimeFormat("es-AR", options).format(new Date(`${value}T12:00:00`));
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function photoMarkup(photo, alt) {
  return photo ? `<img class="detail-photo" src="${photo}" alt="${escapeHtml(alt)}">` : "";
}

function renderReportDetails(report, container) {
  const remitos = report.remitos.map((item) => `
    <div class="detail-line">
      <span><strong>Remito ${escapeHtml(item.number)}</strong>
        <span class="detail-sub">${escapeHtml(item.destination || "Sin destino")} · ${escapeHtml(item.status)}${item.note ? ` · ${escapeHtml(item.note)}` : ""}</span>
      </span>${photoMarkup(item.photo, `Foto del remito ${item.number}`)}
    </div>`).join("");
  const expenses = report.expenses.map((item) => `
    <div class="detail-line">
      <span><strong>${escapeHtml(item.category)}</strong>
        <span class="detail-sub">${escapeHtml(item.detail || "Sin detalle")}</span>
      </span><span>${formatCurrency(item.amount)}${photoMarkup(item.photo, `Comprobante de ${item.category}`)}</span>
    </div>`).join("");
  const odo = report.odoStart !== "" || report.odoEnd !== ""
    ? `<div class="detail-line"><span>Kilometraje</span><strong>${escapeHtml(report.odoStart || "—")} → ${escapeHtml(report.odoEnd || "—")} km</strong></div>`
    : "";
  const canDelete = currentUser.role === "admin" || report.ownerId === currentUser.id;
  container.innerHTML = `
    <div class="detail-line"><span>Unidad</span><strong>${escapeHtml(report.unitType)} · ${escapeHtml(report.plate)}</strong></div>
    <div class="detail-line"><span>Registrado por</span><strong>${escapeHtml(report.ownerName || report.driver)}</strong></div>
    ${odo}
    ${report.remitos.length ? `<p class="detail-group-title">REMITOS</p>${remitos}` : ""}
    ${report.expenses.length ? `<p class="detail-group-title">GASTOS</p>${expenses}` : ""}
    ${report.notes ? `<div class="detail-line"><span>Observaciones</span><strong>${escapeHtml(report.notes)}</strong></div>` : ""}
    ${canDelete ? '<div class="detail-actions"><button class="delete-report" type="button">Eliminar reporte</button></div>' : ""}`;
  const deleteButton = container.querySelector(".delete-report");
  if (deleteButton) {
    deleteButton.addEventListener("click", async () => {
      if (!window.confirm("¿Eliminar este reporte? Esta acción no se puede deshacer.")) return;
      try {
        await apiRequest(`/api/reports/${encodeURIComponent(report.id)}`, { method: "DELETE" });
        await refreshReports();
        renderHistory();
        showToast("Reporte eliminado.");
      } catch (error) {
        showToast(error.message, true);
      }
    });
  }
}

function renderHistory() {
  document.querySelector("#report-count").textContent = String(reports.length);
  const query = document.querySelector("#history-search").value.trim().toLocaleLowerCase("es-AR");
  const from = document.querySelector("#filter-from").value;
  const to = document.querySelector("#filter-to").value;
  const filtered = reports.filter((report) => {
    const matchesText = !query ||
      report.driver.toLocaleLowerCase("es-AR").includes(query) ||
      report.plate.toLocaleLowerCase("es-AR").includes(query);
    return matchesText && (!from || report.date >= from) && (!to || report.date <= to);
  });

  if (!filtered.length) {
    historyList.innerHTML = `<div class="empty-state"><strong>${reports.length ? "No hay resultados" : "Todavía no hay reportes"}</strong>${reports.length ? "Probá cambiar los filtros de búsqueda." : "Cuando guardes una jornada, aparecerá acá."}</div>`;
    return;
  }

  historyList.replaceChildren(...filtered.map((report) => {
    const card = document.querySelector("#report-template").content.firstElementChild.cloneNode(true);
    const summary = card.querySelector(".report-summary");
    const details = card.querySelector(".report-details");
    const total = report.expenses.reduce((sum, item) => sum + item.amount, 0);
    card.querySelector("[data-report-date]").textContent = formatDate(report.date, { day: "2-digit", month: "short", year: "numeric" });
    card.querySelector("[data-report-weekday]").textContent = formatDate(report.date, { weekday: "long" });
    card.querySelector("[data-report-driver]").textContent = report.driver;
    card.querySelector("[data-report-unit]").textContent = `${report.unitType} · ${report.plate}`;
    card.querySelector("[data-report-remitos]").textContent = String(report.remitos.length);
    card.querySelector("[data-report-total]").textContent = formatCurrency(total);
    renderReportDetails(report, details);
    details.hidden = true;
    summary.addEventListener("click", () => {
      const expanded = summary.getAttribute("aria-expanded") === "true";
      summary.setAttribute("aria-expanded", String(!expanded));
      details.hidden = expanded;
    });
    return card;
  }));
}

async function refreshReports() {
  try {
    const result = await apiRequest("/api/reports");
    reports = result.reports;
    renderHistory();
  } catch (error) {
    showToast(error.message, true);
  }
}

function escapeCsv(value) {
  const text = String(value ?? "");
  return `"${text.replace(/"/g, '""')}"`;
}

function exportCsv() {
  if (!reports.length) {
    showToast("Todavía no hay reportes para exportar.", true);
    return;
  }
  const rows = [["Fecha", "Chofer", "Tipo de unidad", "Patente", "Odómetro inicial", "Odómetro final", "Remito", "Destino", "Estado", "Gasto", "Importe (ARS)", "Observaciones", "Registrado por"]];
  for (const report of reports) {
    const itemCount = Math.max(report.remitos.length, report.expenses.length, 1);
    for (let index = 0; index < itemCount; index += 1) {
      const remito = report.remitos[index] || {};
      const expense = report.expenses[index] || {};
      rows.push([
        report.date, report.driver, report.unitType, report.plate, report.odoStart, report.odoEnd,
        remito.number, remito.destination, remito.status, expense.category,
        expense.amount ? expense.amount.toFixed(2) : "", report.notes, report.ownerName
      ]);
    }
  }
  const csv = `\uFEFF${rows.map((row) => row.map(escapeCsv).join(";")).join("\r\n")}`;
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `reportes-transporte-${localDateString(new Date())}.csv`;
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
    await refreshReports();
  } catch (error) {
    showLogin(`No se pudo conectar con el servidor: ${error.message}`);
  }
}

document.querySelector("#report-date").value = localDateString(new Date());
document.querySelector("#today-label").textContent = formatDate(localDateString(new Date()), { day: "numeric", month: "long", year: "numeric" });
addEntry("remito");
addEntry("expense");

document.querySelector("#add-remito").addEventListener("click", () => addEntry("remito"));
document.querySelector("#add-expense").addEventListener("click", () => addEntry("expense"));
document.querySelectorAll(".tab").forEach((tab) => tab.addEventListener("click", async () => {
  document.querySelectorAll(".tab").forEach((item) => item.classList.toggle("active", item === tab));
  document.querySelectorAll(".view").forEach((view) => view.classList.toggle("active", view.id === tab.dataset.view));
  if (tab.dataset.view === "history") await refreshReports();
}));
document.querySelector("#history-search").addEventListener("input", renderHistory);
document.querySelector("#filter-from").addEventListener("change", renderHistory);
document.querySelector("#filter-to").addEventListener("change", renderHistory);
document.querySelector("#export-button").addEventListener("click", exportCsv);

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!loginForm.reportValidity()) return;
  const button = document.querySelector("#login-button");
  button.disabled = true;
  loginError.hidden = true;
  try {
    const values = new FormData(loginForm);
    const result = await apiRequest("/api/login", {
      method: "POST",
      body: JSON.stringify({ username: values.get("username"), password: values.get("password") })
    });
    loginForm.reset();
    showApp(result.user);
    resetReportForm();
    await refreshReports();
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
    resetReportForm();
    showLogin();
  } catch (error) {
    showToast(error.message, true);
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!form.reportValidity()) return;
  const incompleteRemito = Array.from(remitosList.children).find((entry) => {
    const hasData = ["number", "destination", "note"].some((field) => entry.querySelector(`[data-field="${field}"]`).value.trim()) || Boolean(entry.dataset.photo);
    return hasData && !entry.querySelector('[data-field="number"]').value.trim();
  });
  if (incompleteRemito) {
    showToast("Completá el número del remito que empezaste a cargar.", true);
    incompleteRemito.querySelector('[data-field="number"]').focus();
    return;
  }
  const incompleteExpense = Array.from(expensesList.children).find((entry) => {
    const category = entry.querySelector('[data-field="category"]').value;
    const amount = entry.querySelector('[data-field="amount"]').value;
    const detail = entry.querySelector('[data-field="detail"]').value.trim();
    const hasData = Boolean(category || amount || detail || entry.dataset.photo);
    return hasData && (!category || !amount || Number(amount) <= 0);
  });
  if (incompleteExpense) {
    showToast("Completá el concepto y un importe mayor a cero para cada gasto.", true);
    const categoryInput = incompleteExpense.querySelector('[data-field="category"]');
    const amountInput = incompleteExpense.querySelector('[data-field="amount"]');
    (categoryInput.value ? amountInput : categoryInput).focus();
    return;
  }
  const values = new FormData(form);
  const remitos = readEntries(remitosList, "remito");
  const expenses = readEntries(expensesList, "expense");
  if (!remitos.length && !expenses.length) {
    showToast("Agregá al menos un remito o un gasto antes de guardar.", true);
    return;
  }
  const odoStart = values.get("odoStart");
  const odoEnd = values.get("odoEnd");
  if (odoStart && odoEnd && Number(odoEnd) < Number(odoStart)) {
    showToast("El odómetro final no puede ser menor al inicial.", true);
    return;
  }

  const button = form.querySelector('[type="submit"]');
  button.disabled = true;
  try {
    await apiRequest("/api/reports", {
      method: "POST",
      body: JSON.stringify({
        date: values.get("date"),
        driver: values.get("driver").trim(),
        unitType: values.get("unitType"),
        plate: values.get("plate").trim().toLocaleUpperCase("es-AR"),
        odoStart: odoStart ? Number(odoStart) : "",
        odoEnd: odoEnd ? Number(odoEnd) : "",
        remitos,
        expenses,
        notes: values.get("notes").trim()
      })
    });
    resetReportForm();
    await refreshReports();
    showToast("Reporte guardado en el servidor.");
    document.querySelector('[data-view="history"]').click();
  } catch (error) {
    showToast(error.message, true);
  } finally {
    button.disabled = false;
  }
});

restoreSession();
