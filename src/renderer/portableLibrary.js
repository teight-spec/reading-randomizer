(() => {
  const LIMIT = 32 * 1024 * 1024;
  const errors = {
    empty: "还没有可备份的正文。",
    invalid: "这不是可读取的随阅正文备份。请选择随阅导出的 JSON 文件。",
    checksum: "文件内容不完整或已被修改。知识库没有变更，请换一份备份。",
    version: "这份备份版本较新。请使用创建它的版本或更新的随阅。",
    "too-large": "备份超出 32 MiB 或 10,000 篇限制，未进行部分操作。",
    exists: "已保留同名文件。请用新文件名保存。",
    folder: "这个位置不支持安全保存。请选择本机的另一个文件夹。",
    read: "暂时无法读取这个文件。请检查它是否已下载到本机，再重试。",
    write: "未能保存备份。请检查可用空间与文件夹权限，再重试。",
    expired: "预览已过期。重新选择备份文件即可继续。",
    restore: "未能恢复文章，知识库没有变更。请检查磁盘空间再重试。"
  };
  let ui, options, opener, token, busy = false;

  function show(phase) {
    ui.options.hidden = phase !== "options";
    ui.preview.hidden = phase !== "preview";
    ui.result.hidden = phase !== "result";
    ui.heading.textContent = phase === "preview" ? "确认恢复" : phase === "result" ? "正文已恢复" : "正文备份";
    ui.error.textContent = ui.status.textContent = "";
    ui.heading.focus({ preventScroll: true });
  }

  function showError(code) { ui.error.textContent = errors[code] || errors.read; }

  async function run(label, action, fallback) {
    if (busy) return;
    busy = true;
    ui.error.textContent = "";
    ui.status.textContent = label;
    ui.dialog.setAttribute("aria-busy", "true");
    for (const button of ui.buttons) button.disabled = true;
    try { await action(); }
    catch { showError(fallback); }
    finally {
      busy = false;
      ui.status.textContent = "";
      ui.dialog.removeAttribute("aria-busy");
      for (const button of ui.buttons) button.disabled = button === ui.confirm && !token;
    }
  }

  function abandon() {
    if (!token) return;
    token = null;
    window.readerApi.discardLibraryBackup().catch(() => {});
  }

  function configure(next) {
    options = next;
    if (ui) return;
    const get = id => document.getElementById(id);
    if (!get("libraryBackupDialog")) return;
    ui = { dialog: get("libraryBackupDialog"), options: get("backupOptions"), heading: get("backupHeading"), description: get("backupDescription"),
      close: get("backupClose"), export: get("backupExport"), choose: get("backupChoose"), file: get("backupFile"), privacy: get("backupPrivacy"),
      preview: get("backupPreview"), summary: get("backupSummary"), list: get("backupContents"), fileInfo: get("backupFileInfo"),
      confirm: get("backupConfirm"), back: get("backupBack"), result: get("backupResult"),
      resultText: get("backupResultText"), view: get("backupView"), status: get("backupStatus"), error: get("backupError") };
    ui.buttons = [...ui.dialog.querySelectorAll("button")];
    ui.dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
    ui.dialog.addEventListener("close", () => {
      abandon();
      ui.file.value = "";
      ui.list.replaceChildren();
      if (opener?.isConnected && opener.getClientRects().length) opener.focus({ preventScroll: true });
      opener = null;
    });
    ui.close.addEventListener("click", () => ui.dialog.close());
    ui.choose.addEventListener("click", () => ui.file.click());
    ui.export.addEventListener("click", () => run("正在保存备份…", async () => {
      await window.KnowledgeUI?.flushPlace?.();
      const result = await window.readerApi.exportLibraryBackup();
      if (result.cancelled) return;
      if (result.error) return showError(result.error);
      show("result");
      ui.heading.textContent = "正文备份已保存";
      const omitted = result.omitted ? `另有 ${result.omitted} 条记录没有本地正文，未包含。` : "";
      ui.resultText.textContent = `已保存 ${result.count} 篇正文到「${result.name}」。${omitted}划线和批注仍留在原来的随阅，不在备份中。`;
    }, "write"));
    ui.file.addEventListener("change", () => {
      const file = ui.file.files[0];
      ui.file.value = "";
      if (!file) return;
      run("正在检查备份…", async () => {
        abandon();
        if (file.size > LIMIT) return showError("too-large");
        const result = await window.readerApi.prepareLibraryBackup(new Uint8Array(await file.arrayBuffer()));
        if (result.error) return showError(result.error);
        token = result.added ? result.token : null;
        if (!token) window.readerApi.discardLibraryBackup().catch(() => {});
        show("preview");
        const created = new Intl.DateTimeFormat("zh-CN", { dateStyle: "long", timeStyle: "short" }).format(new Date(result.createdAt));
        ui.fileInfo.textContent = `${file.name} · ${created}`;
        ui.summary.textContent = result.added
          ? `将添加 ${result.added} 篇正文，跳过 ${result.skipped} 篇已有或重复正文。`
          : "这些正文都已经在知识库里，不需要再添加。";
        ui.list.replaceChildren(...result.titles.map((title) => {
          const item = document.createElement("li");
          item.textContent = title;
          return item;
        }));
        ui.confirm.hidden = !token;
      }, "read");
    });
    ui.back.addEventListener("click", () => {
      abandon();
      show("options");
      ui.choose.focus();
    });
    ui.confirm.addEventListener("click", () => run("正在写入知识库…", async () => {
      if (!token) return;
      const result = await window.readerApi.applyLibraryBackup(token);
      if (result.error) {
        if (result.error === "expired") {
          abandon();
          show("options");
        }
        return showError(result.error);
      }
      token = null;
      show("result");
      ui.resultText.textContent = result.added
        ? `已恢复 ${result.added} 篇正文。已有的 ${result.skipped} 篇保持不变。`
        : "这些正文已在本机，未新增或覆盖记录。";
    }, "restore"));
    ui.view.addEventListener("click", () => {
      ui.dialog.close();
      options?.openLibrary?.().catch(() => {});
    });
  }

  window.LibraryBackup = {
    configure,
    isOpen: () => Boolean(ui?.dialog.open),
    open(button) {
      if (!ui || ui.dialog.open) return;
      opener = button;
      const restoring = button.dataset.libraryBackup === "restore";
      ui.export.hidden = restoring;
      ui.privacy.hidden = restoring;
      ui.description.textContent = restoring ? "选择随阅导出的正文备份，先预览再添加。不恢复划线或批注。"
        : "把已保存的正文、标题、出处和重读位置带到另一台 Mac。不含划线、批注或稍后读清单。";
      ui.dialog.showModal();
      show("options");
      if (restoring) {
        ui.heading.textContent = "恢复正文备份";
        ui.choose.focus({ preventScroll: true });
      }
    }
  };
})();
