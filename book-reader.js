(() => {
  "use strict";
  function keyFor(ref) {
    const name = String(ref.book || "").toLowerCase();
    if (/seltzer|bender/.test(name) && /2002/.test(String(ref.edition || ""))) return "dentalpulp2002";
    if (/pathways/.test(name)) {
      const edition = String(ref.edition || "12").match(/\d+/)?.[0];
      if (edition === "12") return "pathways";
      return ["10", "11"].includes(edition) ? "pathways" + edition : "";
    }
    if (/ingle/.test(name)) {
      const edition = String(ref.edition || "7").match(/\d+/)?.[0];
      if (edition === "7") return "ingle";
      return edition === "6" && /^Chapter 6:/.test(ref.chapter || "") ? "ingle6ch6" : "";
    }
    if (/principles.*practice/.test(name) && String(ref.edition || "6").match(/\d+/)?.[0] === "6") return "principles";
    if (/atlas.*traumatic|traumatic.*atlas/.test(name)) return "trauma";
    return "";
  }

  function pageLink(ref) {
    const key = keyFor(ref);
    const page = Number(ref.pdfPage);
    if (!key || !Number.isSafeInteger(page) || page < 1) return "";
    const params = new URLSearchParams({ book: key, page: String(page) });
    if (ref.page) params.set("print", String(ref.page));
    return "./book.html?" + params;
  }
  window.EndoBooks = { pageLink };
  if (!document.getElementById("book-reader")) return;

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

  // Wait for transaction completion before leaving the reader page.
  async function storedBook(key, file) {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open("endo-exam-book-library", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("books");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("books", file ? "readwrite" : "readonly");
        const store = tx.objectStore("books");
        const request = file ? store.put(file, key) : store.get(key);
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error || new Error("Storage unavailable"));
      });
    } finally {
      db.close();
    }
  }

  const status = document.getElementById("book-status");
  const picker = document.getElementById("book-picker");
  const input = document.getElementById("book-file");

  async function readPage() {
    const params = new URLSearchParams(location.search);
    const key = params.get("book");
    const page = Number(params.get("page"));
    const response = await fetch("./data/books.json", { cache: "no-cache" });
    if (!response.ok) throw Error("Book catalog unavailable");
    const catalog = await response.json();
    if (!Object.hasOwn(catalog, key) || !Number.isSafeInteger(page) || page < 1) {
      status.textContent = "引用連結不完整。請回到題目重新開啟。";
      return;
    }
    const book = catalog[key];
    const fragment = "#page=" + page;
    const printPage = params.get("print");
    document.getElementById("book-title").textContent = book.title;
    document.getElementById("book-location").textContent = [
      book.edition === "2002" ? "2002 年版" : "第 " + book.edition + " 版",
      printPage && "書頁 " + printPage, "PDF 第 " + page + " 頁",
    ].filter(Boolean).join(" · ");
    document.title = book.title + " · PDF " + page;

    if (key === "ingle" && ["localhost", "127.0.0.1"].includes(location.hostname)) {
      const local = new URL("./local-books/ingle.pdf", location.href);
      const candidates = [local];
      // Keep the original preview origin and its exam progress usable.
      if (location.port === "8763") candidates.push(new URL("http://127.0.0.1:8764/local-books/ingle.pdf"));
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

    async function matches(file) {
      return file instanceof Blob && file.size === book.size && await signature(file) === book.signature;
    }
    // Changing the catalog edition automatically invalidates the previous copy.
    const storageKey = key + ":" + book.signature;
    const pdfURL = file => URL.createObjectURL(file.slice(0, file.size, "application/pdf")) + fragment;
    try {
      const saved = await storedBook(storageKey);
      if (await matches(saved)) {
        location.replace(pdfURL(saved));
        return;
      }
    } catch { /* File picking also works with browser storage disabled. */ }

    status.textContent = "選擇與引用版本相符的 PDF。檔案只在本機開啟。";
    picker.hidden = false;
    input.addEventListener("change", async () => {
      const file = input.files[0];
      if (!file) return;
      input.disabled = true;
      const remember = document.getElementById("remember-book");
      remember.disabled = true;
      status.textContent = "正在核對版本…";
      try {
        if (!await matches(file)) {
          status.textContent = "PDF 與引用版本不同。請重新選檔，或依書頁翻閱。";
          return;
        }
        const url = pdfURL(file);
        if (remember.checked) {
          status.textContent = "正在將課本存入這個瀏覽器…";
          try {
            await storedBook(storageKey, file.slice(0, file.size, "application/pdf"));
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
