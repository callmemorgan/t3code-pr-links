<img src="extension/icons/logo.svg" width="72" alt="">

# T3Code PR Links

Open a GitHub pull request in the T3 Code desktop app with one click. T3 looks for a linked thread on the computers you've already connected in the app. Chrome needs no T3 credentials for this.

An independent community extension for [T3 Code](https://github.com/pingdotgg/t3code), not affiliated with, endorsed by, or sponsored by T3 Code or its developers. Licensed under MIT.

## Open a PR

1. Install [T3Code PR Links](https://chromewebstore.google.com/detail/t3code-pr-links/bdjdijcodngjbkggknipjfccihmadpln) in Chrome 123 or newer. Use a recent T3 Code desktop app with [PR link support](https://github.com/pingdotgg/t3code/blob/main/docs/user/prompt-links.md). T3 v0.1.3 or later can also find older settled threads.
2. On a GitHub pull request, click **Open in T3 Code**. On a PR list, click **Open in T3** beside a title. Reload GitHub tabs that were open before installation. Chrome may ask for permission to open the desktop app.
The desktop link itself needs no T3 server pairing, helper or terminal setup.

The extension passes only the repository and number to T3, for example `t3code://new?pr=owner%2Frepo%2F42`. T3 chooses a linked thread. If none is available, T3 can offer to check out the PR or add the repository. You decide whether to proceed. The link never sends a prompt.

Add or remove computers in the desktop app. No MCP server, helper, SSH tunnel or pairing code is needed in Chrome to open a PR. The app handles the lookup and doesn't send a list of matches back to Chrome.

## Optional thread previews in Chrome

Pair a server only if you want to see thread titles and computer names on GitHub, choose between matches, find archived threads, or search by branch or repository. **Open in T3 Code** stays available even if previews fail or your filters hide all matches. On lists, a **T3 ↗** badge opens a known thread directly and a numbered badge lets you choose one. A plain **Open in T3** link makes no claim that a thread exists.

**Already paired?** Your connections keep working. Choose **Settings → Pause previews** to stop new lookups on all computers without deleting the pairings. **Resume previews** turns them back on. Pausing keeps the saved tokens and site permissions, and the tokens can still expire.

Previews require a running T3 Code server with orchestration protocol 2 and its shell snapshot APIs.

1. In the extension’s **Settings**, expand **Pair a T3 server**. The default endpoint is `http://127.0.0.1:3773`. If T3 uses another port or runs on another computer, use its actual address.
2. In T3’s **Settings → Sharing & access** (formerly **Connections → Authorized clients**), create a pairing code with permission to read threads. Paste the code into the extension and click **Connect**.
3. Allow Chrome to access that endpoint when prompted.

Keep T3 Code running while looking up threads. Pairing grants the extension `orchestration:read` access. Tokens currently expire after approximately 30 days; if access expires or is revoked, open the extension’s **Settings**, select **Edit / pair again**, and paste a fresh code. The connection screen displays the expiry date returned by T3.

You can save up to 12 local or remote endpoints, each reaching a different T3 environment. Remote computers must run a reachable T3 server; use HTTPS for remote connections. SSH aliases and direct database access are no longer used. To open a remote thread using a `t3code://` link, the desktop app also needs to know that environment.

**Check saved connections** checks each saved endpoint’s identity and its WebSocket or MCP session without downloading thread metadata or changing unsaved form fields. Removing a connection forgets its token in the extension and gives up Chrome's access to that endpoint's site once no other connection uses it; revoke its authorized client in T3 too if you want to invalidate server access. Editing the display name at the same endpoint can keep the existing pairing. Changing the endpoint requires a fresh sign-in or code, and releases access to the old site when nothing else uses it.

### Optional MCP connection

Use an MCP URL to find explicit PR links on active threads, including machines already linked in T3. Keep the direct connection if you need archived threads, branch matches or Git workspace checks. You can use different connection types for different environments.

T3 rejects browser-origin requests to `/mcp`. Google Chrome on macOS and Linux can use an optional Python 3.9+ native messaging host. It runs on demand and uses the Python standard library. The direct connection needs no helper.

1. From this repository run `python3 scripts/install_mcp.py` on the computer running Chrome. Run it again after updating the helper.
2. Paste T3’s MCP URL into Settings, for example `http://127.0.0.1:3773/mcp`. Remote MCP servers require HTTPS. Select **Include machines linked in T3** to query those environments too.
3. Click **Connect**, allow native messaging, and choose **read-only** in T3’s browser sign-in. Return to Settings to confirm the connection. For an existing direct connection to the same environment, use **Edit / pair again** to switch. To renew an MCP connection, select **Sign in again**.
4. Reload GitHub. MCP uses `t3_thread_list` and follows up with `list_thread_pull_requests` for incomplete previews, including closed PRs. Large histories may be slower. A failed lookup or unavailable peer shows a coverage warning.

To uninstall, remove the MCP connection, revoke the client in T3, and run `python3 scripts/install_mcp.py --uninstall`. The old 1.x uninstaller is separate.

### Preview threads from an SSH environment

Skip this section if you only want to open PRs in T3. For previews, the local server's snapshot omits threads from SSH environments. Pair each remote server you want to preview separately. To reach a remote loopback-only API, you can forward its port through SSH.

```sh
ssh -N -T \
  -o ExitOnForwardFailure=yes \
  -o ServerAliveInterval=30 \
  -o ServerAliveCountMax=3 \
  -L 127.0.0.1:43773:127.0.0.1:3773 your-ssh-alias
```

Replace `your-ssh-alias` with your SSH alias. If the remote server uses a different port, replace the remote `3773` with that port. You can replace the local `43773` with any unused port. Keep the command running, then add `http://127.0.0.1:43773` as a connection in the extension.

Generate the pairing code in the remote environment.

```sh
t3 pair --scope orchestration:read --ttl 10m --label "T3Code PR Links"
```

Keep the local endpoint paired as well to search both environments. SSH encrypts the forwarded traffic, so use HTTP on the local forwarded port. On macOS, a per-user `launchd` agent with `RunAtLoad` and `KeepAlive` can start the tunnel at login and restart it after failures. This setup does not use the native messaging helper or read T3 databases.

If you installed the old native helper, it is no longer used. You can remove it with `python3 scripts/install.py --uninstall` from an older or current clone. To enable previews, pair the relevant T3 endpoints in Settings.

## How previews match threads

Direct connections read active and archived thread metadata across all projects in each paired environment. Explicit PR links match the GitHub host, repository and PR number. Deleted threads and dismissed stack links are excluded. An empty current PR-link array stays empty even if a migrated legacy field contains an old link. PR URLs mentioned only in chat messages do not count as explicit links.

**Branch match** means the thread’s recorded branch and its project repository identity match the GitHub source branch and source repository. Forked PRs use the contributor repository. T3’s fork-origin identity takes precedence over its canonical upstream identity. These matches rely on T3’s saved metadata; they do not independently verify a branch’s Git tracking remote or imply that the thread created the PR.

With **Check current workspaces for branch matches** enabled, the extension also asks T3 which branch each saved workspace in the matching repository has checked out. It reads local Git refs through T3’s `vcs.listRefs` API, so it does not fetch, refresh PR status, or pull. These results are labeled **Workspace match**, after explicit PR links and recorded-branch matches. Live checks cover up to 12 distinct workspaces per endpoint, active and recently updated threads first; a visible warning reports skipped or failed checks. Explicit links and recorded branches are checked on all loaded threads.

Unavailable endpoints produce coverage warnings alongside results from available endpoints. Lookups return at most 200 threads; PR-list results are limited to 10 threads per PR and 200 in total. A visible warning reports omitted results. Only the first 100 visible PR rows are checked on a GitHub list.

## Using thread previews

- The GitHub PR/branch panel shows matching thread links, computer names, and inferred branch matches. PR lists display badges beside linked PRs.
- The toolbar popup launches matching threads, groups PR-list results, and links source branches to an exact branch lookup. **Refresh** requests fresh metadata; there is no periodic polling.
- **Find threads** opens a repository browser. Enter `owner/repository`, a GitHub repository URL, or a PR URL; optionally supply an exact branch for a repository lookup. A pasted PR URL checks explicit links, while visiting the PR on GitHub also supplies its source branch.
- Sub-agent threads, such as `delegate_task` children and council reviewers, are hidden by default, as in T3’s own sidebar. Turn on **Include sub-agent threads** in the popup’s **Display options** to show them with a **Sub-agent** badge. Parent threads rank ahead of their sub-agents, so a PR with many sub-agents still shows its parent within the result limits.
- Display filters, sorting, and search apply to the loaded results. **Show all loaded threads** restores results hidden by filters. Changing live-workspace lookup rechecks an active branch query.
- **Check current checkout** asks T3 for the current branch of a thread’s saved workspace, using the same local Git ref read. It does not fetch, pull, or otherwise change that workspace.
- **Export shown links** downloads the displayed thread links, associated PR URLs, lookup timestamp, and coverage information as JSON.

Use **Alt+Shift+T** (Option+Shift+T on Mac) to open the toolbar popup. Configure shortcuts at `chrome://extensions/shortcuts`.

## Permissions and privacy

The extension uses local storage and a content script on github.com. Opening a PR hands its repository and number directly to the desktop app. Endpoint access is optional and requested when you connect a server. It uses HTTP requests and short-lived WebSocket tickets to read T3 metadata with a paired token. Tokens and settings stay in your Chrome profile, with token storage restricted to extension contexts. GitHub content scripts receive only display preferences and matching thread results.
MCP connections pass their token to the local helper for each request. GitHub content scripts never receive endpoint credentials.

T3’s shell snapshots include thread and project metadata and can include a latest-message excerpt. The extension discards excerpts and other unrelated fields immediately, does not fetch full conversations, and does not persist lookup results. No data is sent to the extension developer or an analytics service. See [PRIVACY.md](PRIVACY.md) for details.

## Development and release

Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select `extension`. Disable the store version while running the unpacked build. The manifest key retains the published extension ID. Reload an open GitHub PR to try the desktop link. Use Settings to test optional previews.

```sh
npm ci
npm test
npm run package
```

Node.js 22 or newer runs the tests. Python runs packaging, helper tests and the optional MCP host. The extension has no build step. The API integration test uses a synthetic HTTP/WebSocket server with T3’s Effect 4 RPC implementation; it never reads user T3 data or starts a T3 server.

Version 2.0.0 replaces native messaging and SSH/database lookups with paired T3 endpoints. Version 2.1.0 reads live workspace branches with `vcs.listRefs` instead of `vcs.refreshStatus`, which fetched and could auto-pull, and removes the old helper's code apart from its uninstaller. Release versions must agree in `extension/manifest.json`, `package.json`, and `package-lock.json`. Packaging writes `dist/t3code-pr-links-<version>.zip`, without the manifest key, for upload in the [Chrome Web Store developer dashboard](https://chrome.google.com/webstore/devconsole).

The current API implementation targets orchestration protocol 2. The installed nightly `0.0.46-nightly.20261012.3010` advertised that protocol during development. Automated tests validate pairing, matching, partial failures, credential isolation, and real Effect RPC framing with synthetic data. Chrome pairing and the saved-connection check passed against that local nightly; matching links worked after refreshing the GitHub tab.

`python3 scripts/preview.py` serves sample-data previews of the GitHub panel, popup, thread browser, and connection screen. Append `?unpaired=1` to a preview URL to try the default experience. The sample data requires no T3 server. Stop the preview with Ctrl+C.

## Remove

Remove the extension at `chrome://extensions`. If you paired servers, you can also revoke the authorized clients in T3’s settings. Uninstalling removes the extension’s stored endpoints, access tokens, and display preferences.
