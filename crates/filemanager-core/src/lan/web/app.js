"use strict";
let token = location.hash.slice(1);
const access = document.querySelector("#access");
const unlock = document.querySelector("#unlock");
const password = document.querySelector("#password");
unlock.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = unlock.querySelector("button");
  if (button.disabled) return;
  button.disabled = true;
  const error = document.querySelector("#unlock-error");
  error.textContent = "";
  password.removeAttribute("aria-invalid");
  try {
    const response = await fetch("/api/unlock", {
      method: "POST",
      body: password.value,
    });
    const data = await response.json();
    if (!response.ok || !data.token) throw Error(data.error || "密码错误");
    token = data.token;
    password.value = "";
    access.hidden = true;
    await refresh();
  } catch (e) {
    error.textContent =
      e instanceof TypeError ? "连接失败，请检查网络" : e.message;
    password.setAttribute("aria-invalid", "true");
    password.focus();
    password.select();
  } finally {
    button.disabled = false;
  }
});
const receive = document.querySelector("#receive");
const shared = document.querySelector(".shared-files");
const skip = document.querySelector("#skip");
const disconnected = document.querySelector("#disconnected");
const expiry = document.querySelector("#expiry");
const notice = document.querySelector("#notice");
const input = document.querySelector("#upload");
const progress = document.querySelector("#progress");
const status = document.querySelector("#upload-status");
const cancel = document.querySelector("#cancel");
let active = null;
let cancelled = false;
function bytes(value) {
  return value < 1024
    ? `${value} B`
    : value < 1024 * 1024
      ? `${(value / 1024).toFixed(1)} KB`
      : value < 1024 ** 3
        ? `${(value / 1024 ** 2).toFixed(1)} MB`
        : `${(value / 1024 ** 3).toFixed(1)} GB`;
}
function message(text, state = "") {
  if (notice.textContent !== text) notice.textContent = text;
  notice.className = state;
}
const container = document.querySelector("#files");
const shareStatus = document.querySelector("#share-status");
let listing = [];
let requestNumber = 0;
let refreshAbort = null;
let refreshTimer = null;
let rendered = "";
const selected = new Map();
let preparingDownload = false;
let previewUrl = null;
let previewAbort = null;
const previewDialog = document.querySelector("#preview-dialog");
const previewTitle = document.querySelector("#preview-title");
const previewContent = document.querySelector("#preview-content");
const previewStatus = document.querySelector("#preview-status");
function previewType(file) {
  if (file.folder || file.size > 64 * 1024 ** 2) return "";
  const name = file.name.toLowerCase();
  if (/\.(png|jpe?g|webp|gif|bmp|avif)$/.test(name)) return "image";
  if (/\.(mp4|webm|mov|m4v)$/.test(name)) return "video";
  if (/\.(mp3|wav|m4a|flac|ogg)$/.test(name)) return "audio";
  if (/\.pdf$/.test(name)) return "pdf";
  if (/\.(doc|docx|xls|xlsx|ppt|pptx|odt|ods|odp)$/.test(name)) return "office";
  if (/\.(txt|md|csv|json|log|ya?ml|xml)$/.test(name) && file.size <= 8 * 1024 ** 2)
    return "text";
  return "";
}
function previewMime(file, kind) {
  const ext = file.name.toLowerCase().split(".").pop();
  const types = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
    gif: "image/gif",
    bmp: "image/bmp",
    avif: "image/avif",
    mp4: "video/mp4",
    webm: "video/webm",
    mov: "video/quicktime",
    m4v: "video/mp4",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    m4a: "audio/mp4",
    flac: "audio/flac",
    ogg: "audio/ogg",
    pdf: "application/pdf",
    doc: "image/jpeg",
    docx: "image/jpeg",
    xls: "image/jpeg",
    xlsx: "image/jpeg",
    ppt: "image/jpeg",
    pptx: "image/jpeg",
    odt: "image/jpeg",
    ods: "image/jpeg",
    odp: "image/jpeg",
  };
  return types[ext] || (kind === "text" ? "text/plain" : "application/octet-stream");
}
function closePreview() {
  previewAbort?.abort();
  previewAbort = null;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  previewContent.replaceChildren();
  previewStatus.textContent = "";
  if (previewDialog.open) previewDialog.close();
}
document.querySelector("#preview-close").addEventListener("click", closePreview);
previewDialog.addEventListener("click", (event) => {
  if (event.target === previewDialog) closePreview();
});
previewDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  closePreview();
});
async function previewFile(file) {
  const kind = previewType(file);
  if (!kind || preparingDownload) return;
  preparingDownload = true;
  previewAbort?.abort();
  const abort = new AbortController();
  previewAbort = abort;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  previewTitle.textContent = file.name;
  previewContent.replaceChildren();
  previewStatus.className = "";
  previewStatus.textContent = "正在载入预览…";
  if (!previewDialog.open) previewDialog.showModal();
  try {
    const endpoint = kind === "office" ? "preview" : "download";
    const response = await fetch(`/api/${endpoint}/${encodeURIComponent(file.id)}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ token }).toString(),
      signal: abort.signal,
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw Error(data.error || "预览失败，请重试");
    }
    const blob = await response.blob();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(
      new Blob([blob], { type: previewMime(file, kind) }),
    );
    if (kind === "text") {
      const text = document.createElement("pre");
      text.textContent = await blob.text();
      previewContent.append(text);
    } else if (kind === "image" || kind === "office") {
      const image = document.createElement("img");
      image.src = previewUrl;
      image.alt = file.name;
      previewContent.append(image);
    } else if (kind === "pdf") {
      const frame = document.createElement("iframe");
      frame.src = previewUrl;
      frame.title = file.name;
      previewContent.append(frame);
    } else if (kind === "video") {
      const video = document.createElement("video");
      video.src = previewUrl;
      video.controls = true;
      video.playsInline = true;
      video.title = file.name;
      previewContent.append(video);
    } else {
      const audio = document.createElement("audio");
      audio.src = previewUrl;
      audio.controls = true;
      audio.title = file.name;
      previewContent.append(audio);
    }
    previewStatus.textContent = "";
  } catch (error) {
    if (error.name === "AbortError") return;
    previewStatus.className = "error";
    previewStatus.textContent = error.message || "预览失败，请重试";
  } finally {
    if (previewAbort === abort) previewAbort = null;
    preparingDownload = false;
    selectionChanged();
  }
}
function selectionChanged() {
  const button = document.querySelector("#download-selected");
  button.textContent = `下载所选 (${selected.size})`;
  button.disabled = selected.size === 0 || preparingDownload;
  document.querySelector("#select-all").disabled =
    selected.size === listing.length;
  document.querySelector("#clear-selection").disabled = !selected.size;
  const details = document.querySelector(".selected-details");
  details.hidden = !selected.size;
  if (details.hidden) details.open = false;
  const items = document.querySelector("#selected-items");
  items.replaceChildren();
  document.querySelector("#selected-count").textContent = String(selected.size);
  for (const [id, file] of selected) {
    const row = document.createElement("li"),
      name = document.createElement("span"),
      remove = document.createElement("button");
    name.dir = "auto";
    name.textContent = file.name;
    remove.type = "button";
    remove.textContent = "移除";
    remove.setAttribute("aria-label", `移除 ${file.name}`);
    remove.addEventListener("click", () => {
      selected.delete(id);
      for (const checkbox of container.querySelectorAll(
        'input[type="checkbox"]',
      )) {
        if (checkbox.closest(".file").dataset.id === id)
          checkbox.checked = false;
      }
      selectionChanged();
    });
    row.append(name, remove);
    items.append(row);
  }
}
// Attachments stream through the browser. An error document must not replace the upload page.
const downloadFrame = document.querySelector('iframe[name="download"]');
downloadFrame.addEventListener("load", () => {
  const text = downloadFrame.contentDocument?.body?.textContent;
  if (!text) return;
  shareStatus.classList.add("error");
  try {
    shareStatus.textContent = JSON.parse(text).error || "下载失败，请重试";
  } catch {
    shareStatus.textContent = "下载失败，请重试";
  }
});
function save(file) {
  const form = document.createElement("form");
  form.method = "post";
  form.target = downloadFrame.name;
  form.action = `/api/download/${encodeURIComponent(file.id)}`;
  const field = document.createElement("input");
  field.type = "hidden";
  field.name = "token";
  field.value = token;
  form.append(field);
  document.body.append(form);
  form.submit();
  form.remove();
}

function fileKind(file) {
  if (file.folder) return "folder";
  if (/\.(png|jpe?g|webp|gif|heic|bmp|avif|svg)$/i.test(file.name))
    return "image";
  if (/\.(mp4|mov|avi|webm|mp3|wav|m4a|flac|mkv)$/i.test(file.name))
    return "media";
  return "file";
}
function renderFiles(files) {
  const signature = JSON.stringify(files);
  if (signature === rendered) return;
  rendered = signature;
  if (!preparingDownload) shareStatus.textContent = "";
  const allowed = new Set(files.map((file) => file.id));
  for (const id of selected.keys()) if (!allowed.has(id)) selected.delete(id);
  listing = files;
  document.querySelector("#summary").textContent = files.length
    ? `${files.length} 项 · ${bytes(files.reduce((total, file) => total + file.size, 0))}`
    : "共享清单会自动更新";
  document.querySelector(".download-selection").hidden = !files.length;
  document.querySelector(".download-hint").hidden = !files.length;
  container.replaceChildren();
  if (!files.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    const heading = document.createElement("strong");
    heading.textContent = "等待电脑添加共享文件";
    empty.append(
      document.querySelector("#empty-icon").content.cloneNode(true),
      heading,
      "添加后会自动显示，无需重新扫码。",
    );
    container.append(empty);
  }
  for (const file of files) {
    const row = document
      .querySelector("#file-template")
      .content.firstElementChild.cloneNode(true);
    row.dataset.id = file.id;
    const checkbox = row.querySelector("input");
    checkbox.checked = selected.has(file.id);
    checkbox.setAttribute("aria-label", `选择 ${file.name}`);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) selected.set(file.id, file);
      else selected.delete(file.id);
      selectionChanged();
    });
    const kind = fileKind(file);
    if (kind !== "file") row.querySelector(".kind").classList.add(kind);
    row.querySelector("use").setAttribute("href", `#${kind}-icon`);
    row.querySelector("strong").textContent = file.name;
    row.querySelector("small").textContent =
      (file.folder ? "文件夹 · ZIP · " : "") + bytes(file.size);
    const preview = row.querySelector(".preview");
    if (previewType(file)) {
      preview.hidden = false;
      preview.disabled = preparingDownload;
      preview.setAttribute("aria-label", `预览 ${file.name}`);
      preview.addEventListener("click", () => void previewFile(file));
    }
    const link = row.querySelector(".download");
    link.append(file.folder ? "下载 ZIP" : "下载");
    link.disabled = preparingDownload;
    link.setAttribute(
      "aria-label",
      `下载 ${file.name}${file.folder ? "（ZIP）" : ""}`,
    );
    link.addEventListener("click", () => void downloadSelection([file]));
    container.append(row);
  }
  selectionChanged();
}
async function refresh() {
  clearTimeout(refreshTimer);
  if (!token) {
    access.hidden = false;
    message("待验证");
    input.disabled = true;
    return;
  }
  refreshAbort?.abort();
  const abort = new AbortController();
  refreshAbort = abort;
  const sequence = ++requestNumber;
  let retry = true;
  try {
    const response = await fetch("/api/files", {
      headers: { Authorization: `Bearer ${token}` },
      signal: abort.signal,
    });
    const data = await response.json();
    if (!response.ok) {
      retry = response.status !== 403 && response.status !== 410;
      throw Error(data.error || "无法读取共享清单");
    }
    if (sequence !== requestNumber) return;
    shared.hidden = false;
    disconnected.hidden = true;
    document.querySelector("footer").hidden = false;
    expiry.parentElement.hidden = false;
    const date = new Date(data.expires_at);
    if (expiry.dateTime !== date.toISOString()) {
      expiry.dateTime = date.toISOString();
      expiry.textContent = date.toLocaleString("zh-CN", {
        month: "long",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
    }
    receive.hidden = skip.hidden = !data.upload_enabled;
    renderFiles(data.files);
    message("已连接", "connected");
    if (!active) input.disabled = !data.upload_enabled;
  } catch (error) {
    if (error.name === "AbortError" || sequence !== requestNumber) return;
    renderFiles([]);
    shared.hidden = document.querySelector("footer").hidden = true;
    expiry.parentElement.hidden = true;
    receive.hidden = !active && !status.textContent;
    disconnected.hidden = false;
    message("未连接", "error");
    document.querySelector("#error").textContent =
      error instanceof TypeError
        ? "请确认电脑仍在分享，并检查两台设备是否在同一局域网。"
        : error.message;
    input.disabled = true;
  } finally {
    if (sequence === requestNumber && retry && !abort.signal.aborted)
      refreshTimer = setTimeout(() => void refresh(), 2000);
  }
}
document.querySelector("#select-all").addEventListener("click", () => {
  for (const file of listing) selected.set(file.id, file);
  container.querySelectorAll('input[type="checkbox"]').forEach((checkbox) => {
    checkbox.checked = true;
  });
  selectionChanged();
});
document.querySelector("#clear-selection").addEventListener("click", () => {
  selected.clear();
  container.querySelectorAll('input[type="checkbox"]').forEach((checkbox) => {
    checkbox.checked = false;
  });
  selectionChanged();
});
document
  .querySelector("#download-selected")
  .addEventListener("click", () => void downloadSelection());
async function downloadSelection(files = Array.from(selected.values())) {
  if (!files.length || preparingDownload) return;
  preparingDownload = true;
  shareStatus.classList.remove("error");
  selectionChanged();
  container.setAttribute("aria-busy", "true");
  for (const button of container.querySelectorAll("button"))
    button.disabled = true;
  try {
    let file = files[0];
    if (files.length > 1 || file.folder) {
      shareStatus.textContent = `正在打包 ${files.length} 项，请稍候…`;
      const response = await fetch("/api/prepare-download", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ids: files.map((file) => file.id) }),
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || "打包失败");
      file = data;
    }
    save(file);
    shareStatus.textContent =
      files.length > 1
        ? `已准备 ZIP，包含 ${files.length} 项。`
        : `已请求下载 ${file.name}。`;
  } catch (error) {
    shareStatus.classList.add("error");
    shareStatus.textContent = error.message || "下载失败，请重试";
  } finally {
    preparingDownload = false;
    container.setAttribute("aria-busy", "false");
    for (const button of container.querySelectorAll("button"))
      button.disabled = false;
    selectionChanged();
  }
}
window.addEventListener("pagehide", () => {
  clearTimeout(refreshTimer);
  refreshAbort?.abort();
});
window.addEventListener("pageshow", () => void refresh());
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void refresh();
});

function send(file) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    active = xhr;
    xhr.open("POST", `/api/upload?name=${encodeURIComponent(file.name)}`);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.timeout = 30 * 60 * 1000;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        progress.value = (e.loaded / e.total) * 100;
        status.textContent = `${file.name} · ${bytes(e.loaded)} / ${bytes(e.total)}`;
      }
    };
    xhr.onload = () => {
      active = null;
      try {
        const data = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300) resolve(data);
        else reject(new Error(data.error || "发送失败"));
      } catch {
        reject(new Error("电脑返回了无法读取的响应"));
      }
    };
    xhr.onerror = () => {
      active = null;
      reject(new Error("连接中断，请检查同一网络后重试"));
    };
    xhr.ontimeout = () => {
      active = null;
      reject(new Error("发送超时，请重试"));
    };
    xhr.onabort = () => {
      active = null;
      reject(new Error("已取消发送，之前完成的文件已保留"));
    };
    xhr.send(file);
  });
}
async function sendFiles(files) {
  if (!files.length || input.disabled || receive.hidden) return;
  status.classList.remove("error");
  input.disabled = true;
  cancelled = false;
  cancel.hidden = false;
  progress.hidden = false;
  let completed = 0;
  try {
    for (const file of files) {
      if (cancelled) break;
      if (file.size > 20 * 1024 ** 3)
        throw new Error(`${file.name} 超过 20 GiB，请选择较小的文件。`);
      progress.value = 0;
      status.textContent = `正在发送 ${file.name}…`;
      const result = await send(file);
      completed++;
      status.textContent = `已发送 ${result.name}（${completed}/${files.length}）`;
    }
  } catch (error) {
    status.classList.toggle("error", !cancelled);
    status.textContent = `${error.message}（已完成 ${completed}/${files.length}）`;
  } finally {
    active = null;
    cancel.hidden = true;
    progress.hidden = true;
    input.value = "";
    await refresh();
  }
}
input.addEventListener(
  "change",
  () => void sendFiles(Array.from(input.files || [])),
);
const choose = document.querySelector(".choose");
choose.addEventListener("dragover", (event) => {
  event.preventDefault();
  if (!input.disabled) choose.classList.add("dragging");
});
choose.addEventListener("dragleave", () => choose.classList.remove("dragging"));
choose.addEventListener("drop", (event) => {
  event.preventDefault();
  choose.classList.remove("dragging");
  if (input.disabled || receive.hidden) return;
  if (
    Array.from(event.dataTransfer.items).some(
      (item) => item.webkitGetAsEntry?.()?.isDirectory,
    )
  ) {
    status.classList.add("error");
    status.textContent = "请拖入文件。如需发送文件夹，请先压缩。";
    return;
  }
  void sendFiles(Array.from(event.dataTransfer.files));
});
skip.addEventListener("click", () => {
  receive.scrollIntoView({ block: "center" });
  input.focus({ preventScroll: true });
});
document
  .querySelector("#retry")
  .addEventListener("click", () => void refresh());
cancel.addEventListener("click", () => {
  cancelled = true;
  active?.abort();
});
document
  .querySelector("#refresh")
  .addEventListener("click", () => void refresh());
void refresh();
