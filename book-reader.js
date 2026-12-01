(() => {
  "use strict";
  const files = new Map();
  let catalog;
  let dialog;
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
  function supports(ref) {
    return Boolean(keyFor(ref)) && Number.isInteger(Number(ref.pdfPage)) && Number(ref.pdfPage) > 0;
  }
  function make(tag, text) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    return el;
  }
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
  function open(ref) {
    if (!supports(ref)) return;
    if (dialog?.open) dialog.close();
    if (dialog) dialog.remove();
    const key = keyFor(ref);
    const page = Number(ref.pdfPage);
    const panel = make("dialog");
    dialog = panel;
    panel.className = "book-reader-dialog";
    panel.style.cssText = "color:#192e36;max-width:min(32rem,90vw);border:1px solid #b6cdd3;border-radius:12px;padding:1.6rem;line-height:1.6";
    const heading = make("h2", "開啟我的課本");
    heading.id = "book-reader-title";
    panel.setAttribute("aria-labelledby", heading.id);
    const detail = make("p", ref.book + " · " + (ref.page ? "紙本第 " + ref.page + " 頁 · " : "") + "PDF 第 " + page + " 頁");
    const status = make("p");
    status.setAttribute("role","status");
    const fileBox = make("input");
    fileBox.type = "file";
    fileBox.accept = "application/pdf,.pdf";
    fileBox.setAttribute("aria-label","選擇自己的課本 PDF");
    fileBox.style.cssText = "max-width:100%;margin-bottom:1rem";
    const jump = make("a", "開啟 PDF 第 " + page + " 頁 ↗");
    jump.target = "_blank";
    jump.rel = "noopener";
    jump.hidden = true;
    const close = make("button","關閉");
    close.type = "button";
    close.style.cssText = "display:block;margin-top:1.25rem;padding:.4rem 1rem";
    close.addEventListener("click", () => panel.close());
    function ready(url) {
      status.textContent = "已核對檔案與引用所用版本。";
      fileBox.hidden = true;
      jump.href = url + "#page=" + page;
      jump.hidden = false;
      jump.focus();
    }
    fileBox.addEventListener("change", async () => {
      const file = fileBox.files?.[0];
      if (!file) return;
      status.textContent = "正在核對版本…";
      try {
        catalog ||= fetch("./data/books.json", { cache: "no-cache" }).then(res => {
          if (!res.ok) throw Error("load");
          return res.json();
        }).catch(error => { catalog = undefined; throw error; });
        const book = (await catalog)[key];
        if (!book || file.size !== book.size || (await signature(file)) !== book.signature) {
          status.textContent = "這份 PDF 的排版和引用版本不同。請按上方紙本頁碼翻閱，或選擇相符的檔案。";
          return;
        }
        const url = URL.createObjectURL(file);
        files.set(key, url);
        ready(url);
      } catch {
        status.textContent = "無法核對檔案，請依紙本頁碼翻閱。";
      }
    });
    panel.append(heading, detail, status, fileBox, jump, close);
    document.body.append(panel);
    panel.showModal();
    if (files.has(key)) ready(files.get(key));
    else status.textContent = "選擇你的 PDF。檔案只在本機開啟。";
  }
  window.EndoBooks = { supports, open };
})();
