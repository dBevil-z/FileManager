"use strict";
const token = location.hash.slice(1);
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
function message(text, error = false) {
  notice.textContent = text;
  notice.classList.toggle("error", error);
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
function selectionChanged() {
  const button = document.querySelector("#download-selected");
  button.textContent = `下载所选 (${selected.size})`;
  button.disabled = selected.size === 0 || preparingDownload;
  const items = document.querySelector("#selected-items");
  items.replaceChildren();
  document.querySelector("#selected-count").textContent = String(selected.size);
  for (const [id, file] of selected) {
    const row = document.createElement("li"),
      name = document.createElement("span"),
      remove = document.createElement("button");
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
function downloadUrl(file) {
  return `/api/download/${encodeURIComponent(file.id)}?token=${encodeURIComponent(token)}`;
}

function renderFiles(files) {
  const allowed = new Set(files.map((file) => file.id));
  for (const id of selected.keys()) if (!allowed.has(id)) selected.delete(id);
  listing = files;
  const signature = JSON.stringify(files);
  if (signature !== rendered) {
    rendered = signature;
    container.replaceChildren();
    if (!files.length) {
      const empty = document.createElement("p");
      empty.textContent =
        "等待电脑添加共享文件。添加后会自动显示，无需重新扫码。";
      container.append(empty);
    }
    for (const file of files) {
      const row = document.createElement("div");
      row.className = "file";
      row.dataset.id = file.id;
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = selected.has(file.id);
      checkbox.setAttribute("aria-label", `选择 ${file.name}`);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) selected.set(file.id, file);
        else selected.delete(file.id);
        selectionChanged();
      });
      const detail = document.createElement("div");
      detail.className = "file-detail";
      const name = document.createElement("strong"),
        size = document.createElement("small");
      name.textContent = file.name;
      size.textContent = bytes(file.size);
      detail.append(name, size);
      const link = document.createElement("a");
      link.textContent = "下载";
      link.href = downloadUrl(file);
      link.download = file.name;
      row.append(checkbox, detail, link);
      container.append(row);
    }
  }
  selectionChanged();
}
async function refresh() {
  clearTimeout(refreshTimer);
  if (!token) {
    message("请扫描电脑上的二维码后打开此页面。", true);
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
    renderFiles(data.files);
    message(
      `已连接 · 链接有效至 ${new Date(data.expires_at).toLocaleTimeString("zh-CN")}`,
    );
    if (!preparingDownload)
      shareStatus.textContent = `电脑当前共享 ${data.files.length} 个文件`;
    if (!active) input.disabled = !data.upload_enabled;
  } catch (error) {
    if (error.name === "AbortError" || sequence !== requestNumber) return;
    renderFiles([]);
    message(
      error.message === "Failed to fetch"
        ? "电脑已停止传输或网络断开，请重新扫码。"
        : error.message,
      true,
    );
    input.disabled = true;
  } finally {
    if (sequence === requestNumber && retry)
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
async function downloadSelection() {
  const files = Array.from(selected.values());
  if (!files.length || preparingDownload) return;
  preparingDownload = true;
  selectionChanged();
  try {
    let file = files[0];
    if (files.length > 1) {
      shareStatus.textContent = `正在打包 ${files.length} 个文件，请稍候…`;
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
    const link = document.createElement("a");
    link.href = downloadUrl(file);
    link.download = file.name;
    document.body.append(link);
    link.click();
    link.remove();
    shareStatus.textContent =
      files.length > 1
        ? `已准备 ZIP，包含 ${files.length} 个文件。`
        : `已开始下载 ${file.name}。`;
  } catch (error) {
    shareStatus.textContent = error.message || "下载失败，请重试";
  } finally {
    preparingDownload = false;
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
input.addEventListener("change", async () => {
  const files = Array.from(input.files || []);
  if (!files.length) return;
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
    status.textContent = `${error.message}；已完成 ${completed}/${files.length} 个文件。`;
  } finally {
    active = null;
    cancel.hidden = true;
    progress.hidden = true;
    input.value = "";
    await refresh();
  }
});
cancel.addEventListener("click", () => {
  cancelled = true;
  active?.abort();
});
document
  .querySelector("#refresh")
  .addEventListener("click", () => void refresh());
void refresh();
