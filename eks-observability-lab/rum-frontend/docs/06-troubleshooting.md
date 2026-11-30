# 06 – Troubleshooting log

Problems hit while building this lab, with cause and fix.

| Symptom | Cause | Fix |
|---|---|---|
| `portforward.go … write: broken pipe` while browsing the shop | Browser closed the connection before the response finished (navigation, reload, cancelled request) | Harmless. Hide with `2>/dev/null`, or wrap the port-forward in a restart loop |
| `cx … /usr/bin/security did not finish within 5 seconds` | The Homebrew build of the `cx` CLI couldn't read its OAuth login from the macOS keychain in a non-interactive shell; `cx profiles refresh` and `cx profiles migrate` didn't resolve it | Used the Coralogix MCP connector (browser OAuth, no keychain) for queries and settings |
| Wrong `cx` profile | Default profile is a different team | The lab team `msm-eks-o11y-lab` is the profile `eks-astronomer-demo`: always pass `-p eks-astronomer-demo` |
| Funnels, heatmaps and pathways return 412 | Product Analytics disabled for the team | Enable it (Data Admin / Platform Admin) |
| Product Analytics shows "start integration" after enabling | Page loaded before the change | Refresh, select the application, set the time range |
| All demo users in one RUM session | A session belongs to the tab; logout didn't start a new one | `createNewSession()` on logout and on login ([03](03-rum-sdk.md#sessions-one-user-per-session)) |
| New session starts as the previous user | The SDK keeps the user context across `createNewSession()` | Clear it first with `setUserContext({ user_id: '', user_name: '' })` |
| Funnel drawer lists only one user | Every test user shared one browser `cx-fingerprint` | One browser or incognito window per demo user ([04](04-product-analytics.md#the-one-browser-gotcha)) |
| No drop-off rows in the funnel drawer | Nobody actually dropped off in the selected time range | Have one user leave before paying; narrow the time range |
| Buyers counted as drop-offs | `remove_from_cart` added as a required funnel step | Separate purchase and abandonment funnels |
| `traffic_source` = `newsletter.` | Trailing punctuation copied with the URL | Value is now stripped to `[A-Za-z0-9_-]` |
| One product page per SKU, one done page per order | SDK only blueprints UUIDs and numeric IDs | `pageUrlBlueprinters` → `/product/{sku}`, `/done/{order_id}` |
| Every API call doubled in RUM | `React.StrictMode` runs effects twice in dev | Removed StrictMode |
| No backend traces at all | The first version had no backend, so no network requests to link | Added `server/` with OpenTelemetry |
| Port-forward to the collector refused | Collector listens on the pod IP only | `otel-relay` socat pod ([05](05-backend-traces-logs.md#getting-telemetry-from-a-laptop-to-coralogix)) |
| Backend export stuck after the tunnel came back | gRPC exporter in reconnect back-off | Restart the backend |
| `TypeError: Cannot read properties of undefined (reading 'export')` | `sdk-logs` 0.2xx changed the `BatchLogRecordProcessor` constructor | Pass `{ exporter }` |
| Backend logs show as `kube-events` | Cluster collector log pipeline relabels them | Send to the node agent ([05](05-backend-traces-logs.md#known-issue-logs-relabelled-as-kube-events)) |
