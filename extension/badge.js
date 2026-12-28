(function (root) {
  let signature = null;
  let shown = null;
  function set(kind, count = 0, problem = false) {
    const next = JSON.stringify([location.href, kind, count, problem]);
    if (next === signature) return;
    signature = next;
    shown = kind;
    void chrome.runtime.sendMessage({ type: "badge", url: location.href, kind, count, problem }).catch(() => {});
  }
  // The PR panel and PR-list scripts share the toolbar badge. Each clears only its own kinds.
  function clear(...kinds) { if (kinds.includes(shown)) set("none"); }
  // Links-only results claim no matches, so they leave the toolbar icon plain.
  function show(kind, count, result) {
    if (!result) return;
    if (result.linksOnly) clear(kind);
    else set(kind, count, !result.ok || Boolean(result.lookupWarnings?.length) || (result.environments || []).some(environment => !environment.ok));
  }
  root.T3Badge = { show, clear };
})(globalThis);
