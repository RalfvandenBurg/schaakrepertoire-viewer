const MiB = 1024 * 1024;
const documentExtension = /\.(?:md|markdown|pgn)$/i;
const isPgn = path => /\.pgn$/i.test(path);
const collator = new Intl.Collator("nl", { numeric: true });

export function readRepertoireZip(bytes, unzip) {
  let total = 0;
  let count = 0;
  const entries = unzip(bytes, { filter(entry) {
    const path = entry.name;
    if (!documentExtension.test(path) ||
        path.includes("\\") ||
        path.split("/").some(part => !part || part === "." || part === ".." || part.startsWith("."))) {
      return false;
    }
    total += entry.originalSize;
    if (++count > 3000 || entry.originalSize > 8 * MiB || total > 40 * MiB) {
      throw new Error("Dit repertoire is te groot. Download een kleinere repertoiremap.");
    }
    return true;
  }});
  const paths = Object.keys(entries);
  if (!paths.length) throw new Error("De ZIP bevat geen Markdown- of PGN-bestanden.");
  const firstFolder = paths[0].split("/")[0] + "/";
  const sideFolder = /^(wit|zwart)\/$/i.test(firstFolder);
  const offset = !sideFolder && paths.every(path => path.startsWith(firstFolder)) ? firstFolder.length : 0;
  return new Map(paths.map(path => [path.slice(offset), entries[path]]));
}

export function folderEntries(files, folder) {
  const subfolders = new Set();
  const documents = [];
  for (const path of files.keys()) {
    if (!path.startsWith(folder)) continue;
    const relative = path.slice(folder.length);
    const slash = relative.indexOf("/");
    if (slash < 0) documents.push(relative);
    else subfolders.add(relative.slice(0, slash));
  }
  return {
    folders: Array.from(subfolders).sort(collator.compare),
    documents: documents.sort(collator.compare),
  };
}

export function relativeDocument(activePath, href) {
  if (!activePath || /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(href)) return null;
  const [path] = href.split(/[?#]/);
  if (!documentExtension.test(path)) return null;
  const parts = activePath.split("/").slice(0, -1);
  for (const segment of path.split("/")) {
    const part = decodeURIComponent(segment);
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) throw new Error("Deze verwijzing valt buiten de geïmporteerde map.");
      parts.pop();
    } else {
      if (/[\\/]/.test(part)) throw new Error("Ongeldig bestandspad.");
      parts.push(part);
    }
  }
  return parts.join("/");
}

async function archiveStorage(mode, operation) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open("repertoire-zip", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("archive");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction("archive", mode);
      const request = operation(transaction.objectStore("archive"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

const panel = globalThis.document?.querySelector("[data-repertoire-zip]");
if (panel) {
  const get = name => panel.querySelector("[data-zip-" + name + "]");
  const picker = get("picker");
  const browser = get("browser");
  const status = get("status");
  const up = get("up");
  const documents = document.querySelectorAll("[data-markdown-root], [data-pgn-comment]");
  const key = "selected";
  const decoder = new TextDecoder();
  let archive;
  let folder = "";

  window.PgnViewer.positionSources.zip = async path => {
    await initialization;
    const file = archive?.files.get(path);
    if (!file) throw new Error("Importeer onder Bladeren de repertoire-ZIP met dit PGN-bestand.");
    return decoder.decode(file);
  };

  function renderFolder(path) {
    folder = path;
    get("path").textContent = archive.name + (folder ? " / " + folder.slice(0, -1) : "");
    up.disabled = !folder;
    const entries = folderEntries(archive.files, folder);
    const buttons = [];
    function add(label, text, action) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "od-file";
      button.textContent = text;
      button.setAttribute("aria-label", label);
      button.addEventListener("click", () => run(action));
      buttons.push(button);
    }
    for (const name of entries.folders) {
      const path = folder + name + "/";
      add("Map " + name, name + "/", () => renderFolder(path));
    }
    for (const name of entries.documents) {
      const path = folder + name;
      add("Open " + name, name, () => openDocument(path));
    }
    get("files").replaceChildren(...buttons);
    browser.hidden = false;
  }

  function openDocument(path, fragment = "") {
    const file = archive.files.get(path);
    if (!file) throw new Error("Dit bestand staat niet in de geïmporteerde map.");
    const viewer = isPgn(path) ? window.PgnViewer : window.RepertoireViewer;
    renderFolder(path.slice(0, path.lastIndexOf("/") + 1));
    const orientation = repertoireOrientationFromPath(path);
    viewer.open(decoder.decode(file), "Geopend uit ZIP: " + path.split("/").at(-1), { source: "zip", orientation, path, fragment });
  }

  async function run(action) {
    try {
      await action();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "De ZIP kon niet worden geopend.";
    }
  }

  up.addEventListener("click", () => renderFolder(folder.slice(0, folder.slice(0, -1).lastIndexOf("/") + 1)));
  picker.addEventListener("change", () => run(async () => {
    const file = picker.files[0];
    if (!file) return;
    picker.disabled = true;
    try {
      if (file.size > 80 * MiB) throw new Error("De ZIP is groter dan 80 MB. Download een kleinere repertoiremap.");
      status.textContent = "Repertoire inlezen…";
      const bytes = new Uint8Array(await file.arrayBuffer());
      let files;
      try {
        files = readRepertoireZip(bytes, window.fflate.unzipSync);
      } catch (error) {
        if (error instanceof Error && !("code" in error)) throw error;
        throw new Error("Deze ZIP kon niet worden gelezen. Download de map opnieuw uit OneDrive.");
      }
      const imported = { name: file.name, files };
      await archiveStorage("readwrite", store => store.put(imported, key));
      archive = imported;
      status.textContent = files.size + " bestanden beschikbaar op dit toestel.";
      renderFolder("");
      await window.PgnViewer.restorePositionSource("zip");
    } finally {
      picker.disabled = false;
      picker.value = "";
    }
  }));
  get("forget").addEventListener("click", () => run(async () => {
    await archiveStorage("readwrite", store => store.delete(key));
    sessionStorage.removeItem("repertoire-zip-pending");
    location.reload();
  }));
  documents.forEach(surface => surface.addEventListener("click", event => {
    if (surface.dataset.archiveZip !== "true") return;
    const link = event.target.closest("a[href]");
    if (!link) return;
    run(() => {
      const href = link.getAttribute("href");
      if (!documentExtension.test(href.split(/[?#]/)[0]) || /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(href)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const path = relativeDocument(surface.dataset.documentPath, href);
      if (path) openDocument(path, new URL(href, location.href).hash);
    });
  }, true));

  const initialization = run(async () => {
    archive = await archiveStorage("readonly", store => store.get(key));
    const pending = sessionStorage.getItem("repertoire-zip-pending");
    sessionStorage.removeItem("repertoire-zip-pending");
    if (!archive) return;
    status.textContent = archive.files.size + " bestanden beschikbaar op dit toestel.";
    renderFolder("");
    if (pending) openDocument(pending);
  });
  picker.disabled = true;
  initialization.finally(() => {
    picker.disabled = false;
    void window.PgnViewer.restorePositionSource("zip");
  });
}
