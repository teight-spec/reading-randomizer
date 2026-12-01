(() => {
  let ui, options, opener, saving = false;
  function configure(next) {
    options = next;
    if (ui) return;
    const get = (name) => document.getElementById(name);
    if (!get("queueCaptureDialog")) return;
    ui = { dialog: get("queueCaptureDialog"), form: get("queueCaptureForm"), url: get("queueCaptureUrl"),
      title: get("queueCaptureTitle"), error: get("queueCaptureError"), action: get("queueCaptureSubmit"), close: get("queueCaptureClose") };
    ui.close.addEventListener("click", () => ui.dialog.close());
    ui.dialog.addEventListener("cancel", (event) => { if (saving) event.preventDefault(); });
    ui.dialog.addEventListener("close", () => {
      const previous = opener;
      opener = null;
      if (previous?.isConnected && previous.getClientRects().length) previous.focus({ preventScroll: true });
    });
    ui.url.addEventListener("input", () => {
      ui.url.setCustomValidity("");
      ui.error.textContent = "";
    });
    ui.form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (saving) return;
      ui.error.textContent = "";
      saving = true;
      ui.dialog.setAttribute("aria-busy", "true");
      ui.action.disabled = ui.close.disabled = true;
      try {
        const result = await window.readerApi.captureQueueLink({ url: ui.url.value, title: ui.title.value });
        if (result.error === "invalid-link") {
          ui.error.textContent = "请输入无用户名和密码的 http 或 https 链接。";
          ui.url.focus();
          return;
        }
        if (result.error === "queue-full") {
          ui.error.textContent = "稍后读已满。先整理清单，链接仍在这里。";
          return;
        }
        ui.form.reset();
        ui.dialog.close();
        try { await options.onSaved(result); }
        catch { options.notify?.("链接已保存，暂时无法刷新清单。"); }
      } catch {
        ui.error.textContent = "还没存上。链接没有丢，可以重试。";
      } finally {
        saving = false;
        ui.dialog.removeAttribute("aria-busy");
        ui.action.disabled = ui.close.disabled = false;
      }
    });
  }
  window.QueueCapture = {
    configure,
    isOpen: () => Boolean(ui?.dialog.open),
    open(button) {
      if (!ui || ui.dialog.open) return;
      opener = button;
      ui.dialog.showModal();
      ui.url.focus({ preventScroll: true });
    }
  };
})();
