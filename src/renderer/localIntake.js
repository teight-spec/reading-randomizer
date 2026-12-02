(() => {
  const LIMIT = 200_000;
  let ui, find, localReader, options = {}, pending = false, saved, draft, opener = null;
  const el = name => document.getElementById(name);

  function setError(message, input) {
    ui.error.textContent = message;
    for (const field of [ui.title, ui.source, ui.text]) field.removeAttribute("aria-invalid");
    if (input) { input.setAttribute("aria-invalid", "true"); input.focus(); }
  }

  function showSection(name) {
    if (name !== "preview") { find.setBody(null); localReader = null; }
    for (const section of ui.sections) section.hidden = section.dataset.intakeSection !== name;
    ui.dialog.setAttribute("aria-labelledby", `localIntakeHeading-${name}`);
    ui.dialog.querySelector(`[data-intake-section="${name}"] h2`).focus({ preventScroll: true });
  }

  function show() {
    if (!ui.dialog.open) {
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      ui.dialog.showModal();
    }
  }

  function showForm() {
    if (pending) return;
    show();
    setError("");
    showSection("compose");
    ui.text.focus({ preventScroll: true });
  }

  function showReading({ title, text }, sample) {
    ui.kicker.textContent = sample ? "随阅试读 · 原创短文" : "待收录 · 仅本机预览";
    ui.articleTitle.textContent = title;
    ui.addOwn.hidden = !sample;
    ui.edit.hidden = sample;
    ui.keep.hidden = sample;
    ui.saved.hidden = true;
    ui.notice.textContent = "";
    ui.privacyNote.hidden = sample;
    find.setBody(null);
    localReader = window.LocalRereader.mount(ui.prose, text);
    show();
    showSection("preview");
    ui.scroll.scrollTop = 0;
    find.setBody(ui.prose);
  }

  function sample() {
    if (pending || !window.SUIYUE_STARTER_ESSAY) return;
    draft = null;
    showReading(window.SUIYUE_STARTER_ESSAY, true);
  }

  function preview() {
    const text = ui.text.value.replace(/\r\n?/g, "\n").trim();
    const title = ui.title.value.trim();
    const sourceUrl = ui.source.value.trim();
    setError("");
    if (title.length > 160) return setError("标题最多 160 字符。", ui.title);
    if (!text) return setError("请输入或粘贴文章的正文，不只是网页链接。", ui.text);
    if (/^https?:\/\/\S+$/i.test(text)) {
      return setError("这里不会打开网址。请粘贴文章正文；网址可另填在出处。", ui.text);
    }
    if (text.length > LIMIT || text.includes("\0")) return setError("正文最多 20 万字符，请缩短后再试。", ui.text);
    if (sourceUrl) {
      try {
        const url = new URL(sourceUrl);
        if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || sourceUrl.length > 2000) throw new Error();
      } catch {
        return setError("出处可以留空，或填写以 https:// 或 http:// 开头的网页链接。", ui.source);
      }
    }
    draft = { title: title || Array.from(text.split("\n", 1)[0].trim()).slice(0, 85).join(""), text, sourceUrl };
    showReading(draft, false);
  }

  async function keep() {
    if (pending || !draft) return;
    const item = draft;
    pending = true;
    ui.keep.disabled = ui.close.disabled = ui.edit.disabled = true;
    ui.notice.textContent = "正在本机收录…";
    try {
      saved = await options.save(item);
      if (!Number.isSafeInteger(saved?.id) || saved.id < 1) throw new Error("No saved article");
      draft = null;
      ui.compose.reset();
      ui.kicker.textContent = "已保存在本机";
      ui.notice.textContent = saved.created ? "已收进知识库。" : `知识库已有这篇，保留《${saved.title}》不重复存。`;
      ui.saved.hidden = false;
      ui.saved.focus();
      ui.keep.hidden = ui.edit.hidden = ui.privacyNote.hidden = true;
    } catch {
      ui.notice.textContent = "暂时无法写入知识库。正文仍在这里，可以重试。";
    } finally {
      pending = false;
      ui.keep.disabled = ui.close.disabled = ui.edit.disabled = false;
      if (draft) ui.keep.focus();
    }
  }

  window.LocalIntake = {
    configure(next = {}) {
      options = next;
      if (ui || !el("localIntakeDialog")) return;
      ui = {
        dialog: el("localIntakeDialog"), compose: el("localIntakeForm"),
        title: el("localIntakeTitle"), source: el("localIntakeSource"), text: el("localIntakeText"), error: el("localIntakeError"),
        section: el("localIntakePreview"), kicker: el("localIntakeKicker"), articleTitle: el("localIntakeHeading-preview"),
        scroll: el("localIntakeScroll"), prose: el("localIntakeProse"), notice: el("localIntakeNotice"), privacyNote: el("localIntakePrivacyNote"),
        edit: el("localIntakeEdit"), addOwn: el("localIntakeAddOwn"), keep: el("localIntakeKeep"),
        saved: el("localIntakeSaved"), close: el("localIntakeClose")
      };
      ui.sections = [...ui.dialog.querySelectorAll("[data-intake-section]")];
      find = window.DocumentFind.configure({
        slot: el("intakeFindSlot"), toggle: el("intakeFindToggle"), scroll: ui.scroll, plainText: true,
        active: () => ui.dialog.open && !ui.section.hidden,
        capture: () => localReader?.capture(ui.scroll),
        restore: offset => localReader?.restore(ui.scroll, offset || 0)
      });
      ui.dialog.addEventListener("cancel", (event) => { if (pending) event.preventDefault(); });
      ui.dialog.addEventListener("close", () => {
        // A native close event may arrive after a quick reopen; it belongs to
        // the previous sample/draft, not to the newly shown composer.
        if (ui.dialog.open) return;
        find.setBody(null);
        localReader = null;
        ui.prose.replaceChildren();
        draft = saved = null;
        const target = opener;
        opener = null;
        const focused = document.activeElement;
        if (target?.isConnected && target.getClientRects?.().length &&
            (!focused || focused === document.body || focused === document.documentElement)) {
          target.focus({ preventScroll: true });
        }
      });
      ui.close.addEventListener("click", () => ui.dialog.close());
      ui.compose.addEventListener("submit", (event) => { event.preventDefault(); preview(); });
      ui.edit.addEventListener("click", showForm);
      ui.addOwn.addEventListener("click", showForm);
      ui.keep.addEventListener("click", keep);
      ui.saved.addEventListener("click", async () => {
        if (!saved?.id) return;
        const id = saved.id;
        ui.dialog.close();
        try { await options.openSaved(id); }
        catch { options.notify?.("已收进知识库。打开失败，可在知识库里查找。"); }
      });
    },
    open: showForm,
    isOpen: () => Boolean(ui?.dialog.open),
    sample
  };
})();
