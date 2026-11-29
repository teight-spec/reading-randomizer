(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) root.KnowledgeCopy = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  return {
    emptyTitle: "完成的阅读会出现在这里。",
    emptyBody: "滑到文末并在收口上继续向前，过线后才会收录。只打开或只滑一点不会进入这里。"
  };
});
