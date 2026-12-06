(() => {
  "use strict";
  const editions = new Map([
    ["cohen's pathways of the pulp", { 10: "pathways10", 11: "pathways11", 12: "pathways" }],
    ["ingle's endodontics", { 7: "ingle" }],
    ["endodontics: principles and practice", { 4: "principles4", 5: "principles5", 6: "principles" }],
    ["textbook and color atlas of traumatic injuries to the teeth", { 5: "trauma" }],
    ["seltzer and bender's dental pulp", { 2: "dentalpulp2", 2002: "dentalpulp2002" }],
    ["textbook of endodontology", { 2: "endodontology2" }],
    ["advanced endodontics: clinical retreatment and surgery", { 1: "rhodes2006" }],
    ["advanced endodontics", { 1: "rao2009" }],
  ]);

  function keyFor(ref) {
    const name = String(ref.book || "").trim().toLowerCase().replace(/[‘’]/g, "'");
    const versions = editions.get(name);
    const edition = String(ref.edition || "");
    if (name === "ingle's endodontics" && edition === "6") {
      const chapter = /^Chapter (5|6|8|18|24|27|32|33|36|40):/i.exec(ref.chapter || "");
      return chapter ? "ingle6ch" + chapter[1] : "ingle6";
    }
    if (!versions || !Object.hasOwn(versions, edition)) return "";
    return versions[edition];
  }

  function pageLink(ref) {
    const key = keyFor(ref);
    const page = Number(ref.pdfPage);
    const printOnly = key === "dentalpulp2" || key === "ingle6";
    if (!key || (printOnly ? !ref.page : !Number.isSafeInteger(page) || page < 1)) return "";
    const params = new URLSearchParams({ book: key });
    if (!printOnly) params.set("page", String(page));
    if (ref.page) params.set("print", String(ref.page));
    if (ref.chapter) params.set("chapter", String(ref.chapter));
    return "./book.html?" + params;
  }
  window.EndoBooks = { pageLink };

  async function readCatalog() {
    const response = await fetch("./data/books.json", { cache: "no-cache" });
    if (!response.ok) throw Error("Book catalog unavailable");
    const catalog = await response.json();
    catalog.dentalpulp2 = { title: "Seltzer and Bender’s Dental Pulp", edition: "2" };
    catalog.ingle6 = { title: "Ingle’s Endodontics（全冊）", edition: "6" };
    return catalog;
  }

  const storageKeyFor = (key, book) => key + ":" + book.signature;
  const personalKey = key => "personal:" + key;
  // Publication years as listed in the 116年度 examination bibliography.
  const syllabusYears = { ingle: 2019, principles: 2021, pathways: 2021, trauma: 2018, dentalpulp2: 2012 };
  const coreKeys = Object.keys(syllabusYears);
  const editionLabel = book => book.edition === "2002" ? "2002 年版" : `第 ${book.edition} 版`;
  const bookLabel = book => book.title + " · " + editionLabel(book);

  async function signature(file) {
    const bytes = 65536;
    const starts = [0, Math.max(0, Math.floor((file.size - bytes) / 2)), Math.max(0, file.size - bytes)];
    const pieces = await Promise.all(starts.map(start => file.slice(start, start + bytes).arrayBuffer()));
    const input = new Uint8Array(pieces.reduce((total, piece) => total + piece.byteLength, 0));
    let offset = 0;
    for (const piece of pieces) {
      input.set(new Uint8Array(piece), offset);
      offset += piece.byteLength;
    }
    const hash = await crypto.subtle.digest("SHA-256", input);
    return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
  }

  async function identify(file, catalog) {
    const candidates = Object.entries(catalog).filter(([, book]) => book.size === file.size);
    if (!candidates.length) return "";
    const hash = await signature(file);
    return candidates.find(([, book]) => book.signature === hash)?.[0] || "";
  }

  async function isPDF(file) {
    return (await file.slice(0, 1024).text()).includes("%PDF-");
  }

  async function personalCopy(file) {
    return { file: file.slice(0, file.size, "application/pdf"), id: file.size + "-" + await signature(file) };
  }

  // Wait for transaction completion before leaving the reader page.
  async function bookRequest(mode, operation) {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open("endo-exam-book-library", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("books");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("books", mode);
        const request = operation(tx.objectStore("books"));
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error || new Error("Storage unavailable"));
      });
    } finally {
      db.close();
    }
  }

  function enableBookImport(dialog) {
    const files = document.getElementById("book-files");
    const folder = document.getElementById("book-folder");
    const pickFiles = document.getElementById("choose-books");
    const pickFolder = document.getElementById("choose-book-folder");
    const message = document.getElementById("book-import-status");
    const issues = document.getElementById("book-import-issues");
    const previews = new Set();
    function clearPreviews() {
      for (const url of previews) URL.revokeObjectURL(url);
      previews.clear();
    }
    dialog.addEventListener("close", clearPreviews);
    let busy = false;
    let catalog;
    const orderedBooks = () => [...coreKeys, ...Object.keys(catalog).filter(id => !coreKeys.includes(id))];

    function showList(keys) {
      const main = document.getElementById("core-book-list");
      const other = document.querySelector("#extra-book-list ul");
      main.replaceChildren();
      other.replaceChildren();
      let connected = 0;
      for (const id of orderedBooks()) {
        const book = catalog[id];
        const exact = keys?.has(storageKeyFor(id, book));
        const personal = keys?.has(personalKey(id));
        const row = document.createElement("li");
        const title = document.createElement("span");
        title.textContent = bookLabel(book) + (syllabusYears[id] ? `（${syllabusYears[id]}）` : "");
        const state = document.createElement("small");
        const fromFull = id.startsWith("ingle6ch") && keys?.has(personalKey("ingle6"));
        state.textContent = exact ? "可直接跳頁" : personal ? "已連結個人 PDF" : fromFull ? "已連結全冊" : keys ? "未匯入" : "";
        if (personal) {
          const unlink = document.createElement("button");
          unlink.type = "button";
          unlink.className = "shelf-unlink";
          unlink.textContent = "解除";
          unlink.setAttribute("aria-label", "解除個人 PDF 連結：" + bookLabel(book));
          unlink.addEventListener("click", async () => {
            if (busy) return;
            setBusy(true);
            try {
              await bookRequest("readwrite", store => store.delete(personalKey(id)));
              const updated = new Set(await bookRequest("readonly", store => store.getAllKeys()));
              message.textContent = `指定用書已連結 ${showList(updated)}／5 本。`;
            } catch {
              message.textContent = "無法解除連結，請再試一次。";
            } finally {
              setBusy(false);
            }
          });
          state.append(" ", unlink);
        }
        row.append(title, state);
        const core = coreKeys.includes(id);
        (core ? main : other).append(row);
        if (core && (exact || personal)) connected++;
      }
      return connected;
    }

    function offerEdition(row, file, onSaved) {
      const form = document.createElement("form");
      form.className = "shelf-match";
      const select = document.createElement("select");
      select.required = true;
      select.setAttribute("aria-label", file.name + " 的書名與版次");
      select.add(new Option("選擇這份 PDF 的書名與版次", ""));
      for (const id of orderedBooks()) select.add(new Option(bookLabel(catalog[id]), id));
      const bind = document.createElement("button");
      bind.className = "button small secondary";
      bind.textContent = "確認版次並連結";
      const feedback = document.createElement("span");
      feedback.setAttribute("role", "status");
      const preview = document.createElement("a");
      preview.href = "#";
      preview.target = "_blank";
      preview.rel = "noopener";
      preview.textContent = "查看 PDF 封面 ↗";
      preview.addEventListener("click", () => {
        if (!previews.has(preview.href)) {
          preview.href = URL.createObjectURL(file.slice(0, file.size, "application/pdf"));
          previews.add(preview.href);
        }
      });
      select.addEventListener("change", () => {
        feedback.textContent = "";
        const id = select.value;
        if (id) bookRequest("readonly", store => store.getKey(personalKey(id))).then(key => {
          if (key && select.value === id) feedback.textContent = "連結後會改用這份個人 PDF。";
        }).catch(() => {});
      });
      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (busy || !select.value) return;
        const id = select.value;
        setBusy(true);
        bind.disabled = select.disabled = true;
        try {
          const keys = new Set(await bookRequest("readonly", store => store.getAllKeys()));
          if (keys.has(storageKeyFor(id, catalog[id]))) {
            feedback.textContent = "這個版次已匯入可直接跳頁的 PDF，請核對選擇。";
            return;
          }
          const copy = await personalCopy(file);
          await bookRequest("readwrite", store => store.put(copy, personalKey(id)));
          keys.add(personalKey(id));
          showList(keys);
          row.replaceChildren(document.createTextNode(file.name + " → " + bookLabel(catalog[id])));
          onSaved();
        } catch {
          feedback.textContent = "無法儲存，請檢查瀏覽器的可用空間後重試。";
        } finally {
          setBusy(false);
          bind.disabled = select.disabled = false;
        }
      });
      form.append(preview, select, bind, feedback);
      row.append(form);
    }

    function setBusy(value) {
      busy = value;
      pickFiles.disabled = pickFolder.disabled = value;
    }

    document.getElementById("import-books").addEventListener("click", async () => {
      dialog.showModal();
      if (busy) return;
      issues.replaceChildren();
      issues.hidden = true;
      message.textContent = "正在讀取本機書庫…";
      setBusy(true);
      try {
        catalog = await readCatalog();
        showList();
        const keys = await bookRequest("readonly", store => store.getAllKeys());
        message.textContent = `指定用書已連結 ${showList(new Set(keys))}／5 本。`;
      } catch {
        message.textContent = "暫時無法讀取書庫，可重新選檔匯入。";
      } finally {
        setBusy(false);
      }
    });

    pickFolder.hidden = !("webkitdirectory" in folder);
    pickFiles.addEventListener("click", () => files.click());
    pickFolder.addEventListener("click", () => folder.click());
    files.addEventListener("change", () => importSelected(files));
    folder.addEventListener("change", () => importSelected(folder));

    async function importSelected(input) {
      if (busy || !input.files.length) return;
      const selected = Array.from(input.files).filter(file =>
        input === files || /\.pdf$/i.test(file.name) || file.type === "application/pdf");
      input.value = "";
      clearPreviews();
      issues.replaceChildren();
      issues.hidden = true;
      if (!selected.length) {
        message.textContent = "這個資料夾裡找不到 PDF。";
        return;
      }
      setBusy(true);
      let added = 0;
      let existing = 0;
      let pending = 0;
      const summary = () => {
        message.textContent = `新匯入 ${added} 份，已匯入過 ${existing} 份，未匯入 ${pending} 份。`;
      };
      try {
        message.textContent = "正在讀取參考書目…";
        catalog = await readCatalog();
        const savedKeys = new Set(await bookRequest("readonly", store => store.getAllKeys()));
        for (const [index, file] of selected.entries()) {
          message.textContent = `正在核對 ${index + 1}／${selected.length}：${file.name}`;
          let problem = "";
          let manual = false;
          try {
            const id = await identify(file, catalog);
            if (id) {
              const key = storageKeyFor(id, catalog[id]);
              if (savedKeys.has(key)) {
                existing++;
              } else {
                await bookRequest("readwrite", store => store.add(file.slice(0, file.size, "application/pdf"), key));
                savedKeys.add(key);
                added++;
              }
            } else {
              manual = await isPDF(file);
              problem = manual ? "請對照封面或版權頁選擇版次" : "無法辨識為 PDF";
            }
          } catch (error) {
            if (error.name === "ConstraintError") existing++;
            else problem = error.name === "QuotaExceededError" ? "空間不足，請用一般視窗或釋放空間後重試" : "讀取或儲存失敗，請重新選檔";
          }
          if (problem) {
            pending++;
            const row = document.createElement("li");
            row.textContent = file.name + "：" + problem;
            if (manual) offerEdition(row, file, () => { added++; pending--; summary(); });
            issues.append(row);
            issues.hidden = false;
          }
        }
        showList(savedKeys);
        summary();
      } catch {
        message.textContent = "無法讀取書庫。請確認網路連線，並允許瀏覽器儲存網站資料後再試。";
      } finally {
        setBusy(false);
      }
    }
  }

  const importDialog = document.getElementById("book-import");
  if (importDialog) enableBookImport(importDialog);
  if (!document.getElementById("book-reader")) return;

  const status = document.getElementById("book-status");
  const picker = document.getElementById("book-picker");
  const input = document.getElementById("book-file");

  async function readPage() {
    const params = new URLSearchParams(location.search);
    const key = params.get("book");
    const page = Number(params.get("page"));
    const catalog = await readCatalog();
    const book = Object.hasOwn(catalog, key) ? catalog[key] : null;
    const printPage = params.get("print");
    const validLocation = book?.signature
      ? Number.isSafeInteger(page) && page >= 1 && page <= book.pages
      : Boolean(printPage);
    if (!book || !validLocation) {
      status.textContent = "引用連結不完整。請回到題目重新開啟。";
      return;
    }
    const fragment = "#page=" + page;
    document.getElementById("book-title").textContent = book.title;
    document.getElementById("book-location").textContent = [
      editionLabel(book), printPage && "紙本書頁 " + printPage, book.signature && "題庫核對檔 PDF 第 " + page + " 頁",
    ].filter(Boolean).join(" · ");
    const chapter = document.getElementById("book-chapter");
    chapter.textContent = params.get("chapter") || "";
    chapter.hidden = !chapter.textContent;
    document.title = book.title + (book.signature ? " · PDF " + page : " · 書頁 " + printPage);

    if (book.signature && ["localhost", "127.0.0.1"].includes(location.hostname)) {
      const path = "./local-books/" + encodeURIComponent(key) + ".pdf";
      const local = new URL(path, location.href);
      const candidates = [local];
      // Keep the original preview origin and its exam progress usable.
      if (location.port === "8763") candidates.push(new URL(path, "http://" + location.hostname + ":8764/"));
      for (const candidate of candidates) {
        try {
          const check = await fetch(candidate, { method: "HEAD", cache: "no-store" });
          if (check.ok && check.headers.get("X-Endo-Book-Signature") === book.signature) {
            location.replace(candidate.href + fragment);
            return;
          }
        } catch { /* A plain static host can still open a personal copy below. */ }
      }
    }

    async function openPersonal(copy, remember, editionKey = key) {
      const view = document.getElementById("personal-reader");
      const field = document.getElementById("personal-page");
      const browse = document.getElementById("browse-personal");
      const form = document.getElementById("personal-page-form");
      // One confirmed location belongs to one edition and one physical PDF.
      const mark = JSON.stringify(["page", editionKey, copy.id, printPage || key + ":" + page]);
      const anchorKey = JSON.stringify(["anchor", editionKey, copy.id]);
      const firstPage = /^(\d+)(?:\s*[-–—]\s*\d+)?$/.exec((printPage || "").trim());
      const printed = firstPage ? Number(firstPage[1]) : 0;
      const pdf = URL.createObjectURL(copy.file);
      picker.hidden = true;
      document.getElementById("confirm-edition").hidden = true;
      view.hidden = false;
      browse.href = pdf;
      status.textContent = "請在自己的 PDF 找到上方引用，再填入閱讀器顯示的 PDF 頁序。";
      if (!remember) document.getElementById("personal-go").textContent = "開啟這一頁";
      const previous = remember ? await bookRequest("readonly", store => store.get(mark)).catch(() => null) : null;
      const confirmed = Number.isSafeInteger(previous) && previous > 0;
      if (confirmed) {
        field.value = String(previous);
        status.textContent = "這個頁碼由你核對，可在下方修正。";
      } else if (printed && remember) {
        const anchor = await bookRequest("readonly", store => store.get(anchorKey)).catch(() => null);
        const estimate = anchor && anchor.pdf + printed - anchor.printed;
        if (Number.isSafeInteger(estimate) && estimate > 0 && estimate <= 99999) {
          browse.href = pdf + "#page=" + estimate;
          browse.textContent = "查看推估的 PDF 第 " + estimate + " 頁 ↗";
          status.textContent = `依你核對的紙本第 ${anchor.printed} 頁（PDF 第 ${anchor.pdf} 頁）推估。請對照原文再儲存。`;
          field.value = String(estimate);
        }
      }
      function jump(n) {
        // Back from the PDF lets the resident correct a previously entered page.
        const adjust = new URL(location.href);
        adjust.searchParams.set("adjust", "1");
        history.replaceState(null, "", adjust);
        location.assign(pdf + "#page=" + n);
      }
      form.onsubmit = async event => {
        event.preventDefault();
        const n = field.valueAsNumber;
        if (!Number.isSafeInteger(n) || n < 1 || n > 99999) return;
        if (remember) {
          try {
            await bookRequest("readwrite", store => {
              if (printed) store.put({ printed, pdf: n }, anchorKey);
              return store.put(n, mark);
            });
          } catch {
            status.textContent = "無法記住頁碼，這次仍可開啟。";
            browse.href = pdf + "#page=" + n;
            browse.textContent = "開啟我的 PDF 第 " + n + " 頁 ↗";
            return;
          }
        }
        jump(n);
      };
      if (confirmed && !params.has("adjust")) jump(previous);
    }
    // Changing the catalog edition automatically invalidates the previous copy.
    const storageKey = storageKeyFor(key, book);
    const pdfURL = file => URL.createObjectURL(file.slice(0, file.size, "application/pdf")) + fragment;
    try {
      const saved = book.signature && await bookRequest("readonly", store => store.get(storageKey));
      if (saved instanceof Blob && saved.size === book.size && await signature(saved) === book.signature) {
        location.replace(pdfURL(saved));
        return;
      }
      const personal = await bookRequest("readonly", store => store.get(personalKey(key)));
      if (personal?.file instanceof Blob) {
        await openPersonal(personal, true);
        return;
      }
      if (key.startsWith("ingle6ch")) {
        const full = await bookRequest("readonly", store => store.get(personalKey("ingle6")));
        if (full?.file instanceof Blob) {
          await openPersonal(full, true, "ingle6");
          return;
        }
      }
    } catch { /* File picking also works with browser storage disabled. */ }

    status.textContent = "請選擇這本書的同版 PDF。不同掃描檔可以自行核對頁碼。";
    picker.hidden = false;
    const confirmEdition = document.getElementById("confirm-edition");
    const remember = document.getElementById("remember-book");
    let candidate;
    confirmEdition.addEventListener("click", async () => {
      if (!candidate) return;
      confirmEdition.disabled = input.disabled = true;
      const persist = remember.checked;
      try {
        const copy = await personalCopy(candidate);
        if (persist) await bookRequest("readwrite", store => store.put(copy, personalKey(key)));
        await openPersonal(copy, persist);
      } catch {
        status.textContent = "無法保存。可取消「記住課本」，只在這次開啟。";
      } finally {
        confirmEdition.disabled = input.disabled = false;
      }
    });
    input.addEventListener("change", async () => {
      const file = input.files[0];
      if (!file) return;
      input.disabled = true;
      candidate = null;
      confirmEdition.hidden = true;
      remember.disabled = true;
      status.textContent = "正在核對版本…";
      try {
        const recognized = await identify(file, catalog);
        if (recognized !== key) {
          if (recognized) {
            status.textContent = "這份檔案是 " + bookLabel(catalog[recognized]) + "，本題引用 " + bookLabel(book) + "。";
          } else if (await isPDF(file)) {
            candidate = file;
            status.textContent = "無法自動辨識這份 PDF。請從封面或版權頁確認書名與版次。";
            confirmEdition.textContent = "確認是" + bookLabel(book) + "，使用此檔";
            confirmEdition.hidden = false;
          } else {
            status.textContent = "無法辨識為 PDF，請重新選檔。";
          }
          return;
        }
        const url = pdfURL(file);
        if (remember.checked) {
          status.textContent = "正在將課本存入這個瀏覽器…";
          try {
            await bookRequest("readwrite", store => store.put(file.slice(0, file.size, "application/pdf"), storageKey));
          } catch {
            status.textContent = "瀏覽器未能保存這本書。這次仍可開啟，下次需重新選檔。";
            picker.hidden = true;
            const link = document.getElementById("book-jump");
            link.href = url;
            link.hidden = false;
            link.focus();
            return;
          }
        }
        location.replace(url);
      } catch {
        status.textContent = "讀取失敗。請確認 PDF 可在這台裝置開啟，再重新選檔。";
      } finally {
        input.value = "";
        input.disabled = false;
        remember.disabled = false;
      }
    });
  }
  readPage().catch(() => { status.textContent = "無法讀取課本版本資料。請重新整理後再試。"; });
})();
