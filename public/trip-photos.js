const cameraDialog = document.querySelector("#camera-dialog");
const cameraVideo = document.querySelector("#camera-video");
const cameraStatus = document.querySelector("#camera-status");
const cameraCaptureButton = document.querySelector("#camera-capture-button");
const MAX_PHOTO_SIZE = 1200;
const MAX_PHOTO_CHARS = 1_500_000;

export const tripPhotoFields = ["remitoPhoto", "customsExitPhoto"];

function compressPhoto(image) {
  const width = image.videoWidth || image.naturalWidth;
  const height = image.videoHeight || image.naturalHeight;
  if (!width || !height) throw new Error("No se pudo leer la imagen.");
  for (const maxSize of [MAX_PHOTO_SIZE, 1000, 800, 600]) {
    const scale = Math.min(1, maxSize / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No se pudo preparar la imagen.");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.72, 0.58, 0.44]) {
      const photo = canvas.toDataURL("image/jpeg", quality);
      if (photo.length <= MAX_PHOTO_CHARS) return photo;
    }
  }
  throw new Error("No se pudo comprimir la foto al tamaño permitido.");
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
        resolve(compressPhoto(image));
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

function setTripPhoto(formElement, field, photo) {
  const input = formElement.querySelector(`[data-photo-input="${field}"]`);
  const preview = formElement.querySelector(`[data-photo-preview="${field}"]`);
  const removeButton = formElement.querySelector(`[data-photo-remove="${field}"]`);
  formElement.dataset[field] = photo;
  formElement.dataset[`${field}Changed`] = "true";
  input.value = "";
  preview.src = photo;
  preview.hidden = false;
  removeButton.hidden = false;
}

function cameraErrorMessage(error) {
  if (error.name === "NotAllowedError" || error.name === "SecurityError") {
    return "No se pudo acceder a la cámara. Permití el acceso y usá HTTPS (o localhost).";
  }
  if (error.name === "NotFoundError" || error.name === "DevicesNotFoundError") {
    return "No se encontró una cámara disponible. Podés elegir una foto guardada.";
  }
  if (error.name === "NotReadableError" || error.name === "TrackStartError") {
    return "La cámara está ocupada por otra aplicación. Cerrala e intentá de nuevo.";
  }
  return "No se pudo abrir la cámara. Podés elegir una foto guardada.";
}

let cameraStream = null;
let cameraTarget = null;

function stopCamera() {
  if (cameraStream) cameraStream.getTracks().forEach((track) => track.stop());
  cameraStream = null;
  cameraTarget = null;
  cameraVideo.srcObject = null;
  cameraCaptureButton.disabled = true;
}

async function openCamera(formElement, field, showToast) {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
    showToast("Este navegador no permite abrir la cámara aquí. Podés elegir una foto guardada.", true);
    return;
  }
  if (!cameraDialog || typeof cameraDialog.showModal !== "function") {
    showToast("Este navegador no admite el visor de cámara integrado. Podés elegir una foto guardada.", true);
    return;
  }

  cameraTarget = { formElement, field };
  document.querySelector("#camera-purpose").textContent =
    field === "remitoPhoto" ? "Foto del remito" : "Foto de salida de aduana";
  cameraStatus.textContent = "Solicitando permiso para usar la cámara…";
  cameraCaptureButton.disabled = true;
  try {
    cameraDialog.showModal();
  } catch (error) {
    console.error("No se pudo abrir el visor de cámara.", error);
    cameraTarget = null;
    showToast("No se pudo abrir el visor de cámara. Podés elegir una foto guardada.", true);
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: "environment" } }
    });
    if (!cameraDialog.open) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    cameraStream = stream;
    cameraVideo.srcObject = stream;
    await cameraVideo.play();
    cameraCaptureButton.disabled = false;
    cameraStatus.textContent = "Acomodá el documento dentro del cuadro y tomá la foto.";
  } catch (error) {
    console.error("No se pudo acceder a la cámara.", error);
    if (cameraDialog.open) cameraDialog.close();
    showToast(cameraErrorMessage(error), true);
  }
}

function captureCameraPhoto(showToast) {
  const target = cameraTarget;
  if (!target || !cameraVideo.videoWidth || !cameraVideo.videoHeight) {
    showToast("Esperá a que la cámara esté lista.", true);
    return;
  }
  try {
    const photo = compressPhoto(cameraVideo);
    cameraDialog.close();
    setTripPhoto(target.formElement, target.field, photo);
    showToast("Foto capturada. Revisá la vista previa antes de guardar.");
  } catch (error) {
    console.error("No se pudo procesar la foto capturada.", error);
    showToast(error.message || "No se pudo procesar la foto.", true);
  }
}

export function bindCameraDialog(showToast) {
  cameraDialog.addEventListener("close", stopCamera);
  document.querySelector("#camera-cancel-button").addEventListener("click", () => cameraDialog.close());
  cameraCaptureButton.addEventListener("click", () => captureCameraPhoto(showToast));
}

export function bindTripPhoto(formElement, field, showToast) {
  const input = formElement.querySelector(`[data-photo-input="${field}"]`);
  const preview = formElement.querySelector(`[data-photo-preview="${field}"]`);
  const removeButton = formElement.querySelector(`[data-photo-remove="${field}"]`);
  const cameraButton = formElement.querySelector(`[data-camera-open="${field}"]`);
  if (cameraButton) cameraButton.addEventListener("click", () => openCamera(formElement, field, showToast));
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
      setTripPhoto(formElement, field, photo);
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

export function tripPhotoValues(formElement) {
  return Object.fromEntries(tripPhotoFields
    .filter((field) => formElement.dataset[`${field}Changed`] === "true")
    .map((field) => [field, formElement.dataset[field] || ""]));
}

export function resetTripPhotos(formElement) {
  for (const field of tripPhotoFields) {
    formElement.dataset[field] = "";
    formElement.dataset[`${field}Changed`] = "false";
    const preview = formElement.querySelector(`[data-photo-preview="${field}"]`);
    preview.removeAttribute("src");
    preview.hidden = true;
    formElement.querySelector(`[data-photo-remove="${field}"]`).hidden = true;
  }
}
