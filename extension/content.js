(() => {
  const ID = "t3code-pr-links";
  const ACTIONS = "t3code-pr-actions";
  let currentKey = null;
  let currentQuery = null;
  let generation = 0;
  let result = null;
  let inFlight = false;
  let scheduled = false;
  let lastChecked = 0;
  let pendingLookup = null;
  let settled = null;
  let settledUrl = null;
  // Render signatures stay off the DOM: they hold host fields the panel never shows
  // (workspace paths, projects, raw errors) that github.com scripts could read.
  const signatures = new WeakMap();

  function removePanel() {
    document.getElementById(ID)?.remove();
    document.getElementById(ACTIONS)?.remove();
  }
  // GitHub's React header groups its buttons. Sit just before the Code group, which
  // follows Preview when there is one: Preview only appears on some tabs, and narrow
  // layouts put it after Code.
  function headerSlot(anchor) {
    const group = anchor.querySelector('[data-component="PH_Actions"]');
    if (!group) return null;
    const child = selector => [...group.children].find(node => node.id !== ACTIONS && (node.matches(selector) || node.querySelector(selector)));
    const code = child('button[aria-label="Code"]');
    const preview = child('button[aria-label^="Preview:"]');
    // Signed-out pages render the group empty and hidden.
    if (!code && !preview) return null;
    const before = code || preview.nextElementSibling;
    return { group, before };
  }
  // Keep the click target in place as optional previews load or filters change.
  function prActions(anchor, pr) {
    let actions = document.getElementById(ACTIONS);
    if (actions?.dataset.key !== pr.key) {
      actions?.remove();
      actions = document.createElement("div");
      actions.id = ACTIONS;
      actions.dataset.key = pr.key;
      actions.append(T3Ui.openPullRequest(document, pr));
    }
    const slot = headerSlot(anchor);
    actions.classList.toggle("t3code-pr-in-header", Boolean(slot));
    if (!slot) {
      if (actions.previousElementSibling !== anchor) anchor.insertAdjacentElement("afterend", actions);
    } else if (slot.before !== actions && (actions.parentElement !== slot.group || actions.nextElementSibling !== slot.before)) {
      slot.group.insertBefore(actions, slot.before);
    }
    return actions;
  }
  // Thread previews are too wide for the header's button group, so they go below it.
  function placePanel(panel, anchor, actions) {
    const inHeader = Boolean(actions?.classList.contains("t3code-pr-in-header"));
    panel.classList.toggle("t3code-pr-below-header", inHeader);
    if (inHeader) {
      if (panel.previousElementSibling !== anchor) anchor.insertAdjacentElement("afterend", panel);
    } else if (actions) {
      if (panel.parentElement !== actions) actions.append(panel);
    } else if (!panel.isConnected) anchor.prepend(panel);
  }
  function reset() {
    generation++;
    result = null;
    inFlight = false;
    removePanel();
    globalThis.T3Badge?.clear("pr", "branch");
  }
  function queryFor(context) { return context.query ? JSON.stringify([context.query, T3Settings.get().liveBranches]) : null; }

  // GitHub briefly drops the branch picker or the PR header's branch links while
  // it re-renders. On the same URL, keep the last complete context instead.
  function pageContext() {
    const context = T3Pr.pageContext(document, location.href);
    if (settled?.key && location.href === settledUrl
        && (!context.key || (context.key === settled.key && settled.head && !context.head))) return settled;
    settled = context;
    settledUrl = location.href;
    return context;
  }

  function render() {
    const context = pageContext();
    if (queryFor(context) !== currentQuery) { removePanel(); return; }
    if (!currentKey) { removePanel(); return; }
    const allThreads = Array.isArray(result?.threads) ? result.threads : [];
    const threads = T3Settings.sort(T3Settings.filter(allThreads));
    const hiddenCount = allThreads.length - threads.length;
    const unavailable = (result?.environments || []).filter(environment => !environment.ok);
    const warnings = result?.lookupWarnings || [];
    // The toolbar count does not depend on finding a place for the panel.
    globalThis.T3Badge?.show(context.pr ? "pr" : "branch", threads.length, result);
    const anchor = context.branch ? document.querySelector("main") : document.querySelector("#partial-discussion-header")
      || document.querySelector(".gh-header")
      || document.querySelector('[data-testid="issue-header"]')
      || document.querySelector('[data-component="PageHeader"][data-has-nav]')
      || document.querySelector('h1[data-component="PH_Title"]')?.closest('[data-component="PageHeader"]');
    if (!anchor) return;
    const actions = context.pr && prActions(anchor, context.pr);
    let panel = document.getElementById(ID);
    if (panel?.dataset.key !== currentKey) { panel?.remove(); panel = null; }
    if (!result || (result.ok && !allThreads.length && !unavailable.length && !warnings.length)) {
      panel?.remove();
      return;
    }
    if (panel) placePanel(panel, anchor, actions);
    const signature = JSON.stringify([threads, hiddenCount, unavailable, warnings, result.error]);
    if (signatures.get(panel) === signature) {
      const refresh = panel.querySelector('[data-action="refresh"]');
      if (refresh) {
        refresh.disabled = inFlight;
        // Setting the same text again still counts as a mutation, which would re-render forever.
        const label = inFlight ? "Checking…" : "Refresh";
        if (refresh.textContent !== label) refresh.textContent = label;
        refresh.title = lastChecked ? `Last checked ${new Date(lastChecked).toLocaleTimeString()}` : "Check all configured computers again";
      }
      return;
    }
    if (!panel) {
      panel = document.createElement("section");
      panel.id = ID;
      panel.setAttribute("aria-label", "T3 Code threads");
      panel.dataset.key = currentKey;
      if (!actions) panel.className = "t3code-pr-card";
      placePanel(panel, anchor, actions);
    }
    signatures.set(panel, signature);
    panel.replaceChildren();
    if (context.branch) panel.append(T3Ui.element(document, "span", "t3code-pr-mark", "T3"));
    const body = T3Ui.element(document, "div", "t3code-pr-body");
    const links = T3Ui.element(document, "div", "t3code-pr-thread-list");
    for (const thread of threads) {
      const row = T3Ui.threadRow(document, thread, { single: Boolean(context.branch) && threads.length === 1 });
      if (row) links.append(row);
      if (["branch", "checkout"].includes(thread.matchType)) {
        links.append(T3Ui.element(document, "p", "t3code-pr-source-branch", `Matching branch: ${thread.matchedBranch || thread.branch}`));
      }
    }
    body.append(links);
    if (hiddenCount) {
      const notice = T3Ui.element(document, "p", "t3code-pr-filter-notice", `${hiddenCount} ${hiddenCount === 1 ? "thread hidden" : "threads hidden"} by your filters. `);
      const reset = T3Ui.element(document, "button", "t3code-pr-button", "Show all threads");
      reset.type = "button";
      reset.addEventListener("click", async () => {
        try { await T3Settings.update({ includeArchived: true, includeBranch: true, includeSubagents: true, computer: "all" }); }
        catch { notice.textContent = "Could not save filters. Try again in the extension popup."; }
      });
      notice.append(reset);
      body.append(notice);
    }
    if (unavailable.length || !result.ok) {
      const warning = T3Ui.element(document, "p", "t3code-pr-warning", unavailable.length
        ? `Could not check: ${unavailable.map(environment => environment.name).join(", ")}. Available computers may still have matches.`
        : result.error || "T3 Code data could not be read.");
      warning.setAttribute("role", "status");
      body.append(warning);
    }
    for (const text of warnings) body.append(T3Ui.element(document, "p", "t3code-pr-warning", text));
    const controls = T3Ui.element(document, "div", "t3code-pr-controls");
    const refresh = T3Ui.element(document, "button", "t3code-pr-button", "Refresh");
    refresh.type = "button";
    refresh.dataset.action = "refresh";
    refresh.disabled = inFlight;
    refresh.title = lastChecked ? `Last checked ${new Date(lastChecked).toLocaleTimeString()}` : "Check all configured computers again";
    refresh.addEventListener("click", () => void sync(true));
    controls.append(refresh);
    panel.append(body, controls);
  }

  async function sync(force = false) {
    await T3Settings.ready;
    const context = pageContext();
    const { head, branch, key } = context;
    const query = queryFor(context);
    if (query !== currentQuery) {
      currentKey = key;
      currentQuery = query;
      reset();
    }
    if (!key) return;
    render();
    if (inFlight) return pendingLookup;
    if (!force && result) return;
    const requestGeneration = generation;
    inFlight = true;
    render();
    pendingLookup = (async () => { try {
      const response = await chrome.runtime.sendMessage(branch
        ? { type: "branchLookup", repository: branch.repository, branch: branch.branch, liveBranches: T3Settings.get().liveBranches }
        : { type: "lookup", url: location.href, liveBranches: T3Settings.get().liveBranches, ...(head ? { head } : {}) });
      if (requestGeneration !== generation) return;
      if (queryFor(pageContext()) !== query) {
        void sync(true);
        return;
      }
      result = response || { ok: false, error: "No response from T3 Code. Refresh to try again." };
      lastChecked = Date.now();
    } catch {
      if (requestGeneration !== generation) return;
      result = { ok: false, error: "The extension was reloaded. Refresh this GitHub tab to reconnect." };
    } finally {
      if (requestGeneration === generation) { inFlight = false; render(); }
    } })();
    return pendingLookup;
  }

  chrome.runtime.onMessage?.addListener((message, sender, sendResponse) => {
    if (message?.type !== "pageContext" || sender.id !== chrome.runtime.id
        || sender.url !== chrome.runtime.getURL("popup.html")) return false;
    const reply = () => {
      const context = pageContext();
      sendResponse({ pr: context.pr, head: context.head, branch: context.branch,
        repository: context.repository,
        result: queryFor(context) === currentQuery ? result : null, lastChecked });
    };
    // The popup asks for what is known now so its desktop action never waits,
    // then asks again for the finished lookup.
    if (message.immediate === true) { reply(); return false; }
    void (async () => {
      if (!inFlight) await sync(message.force === true);
      // A connection change can replace the lookup while this waits for it.
      while (inFlight && pendingLookup) await pendingLookup;
    })().catch(() => {}).then(reply);
    return true;
  });

  // Hidden tabs sync when shown, so a settings change does not query T3 from every open tab.
  function syncIfVisible() { if (!document.hidden) void sync(); }
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => { scheduled = false; syncIfVisible(); }, 100);
  }

  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
  for (const event of ["turbo:load", "turbo:render", "pjax:end", "popstate"]) {
    window.addEventListener(event, schedule);
  }
  document.addEventListener("visibilitychange", syncIfVisible);
  window.addEventListener("focus", () => void sync());
  T3Settings.subscribe(() => { render(); syncIfVisible(); });
  T3Settings.onConnectionsChanged(() => { reset(); syncIfVisible(); });
  void sync();
})();
