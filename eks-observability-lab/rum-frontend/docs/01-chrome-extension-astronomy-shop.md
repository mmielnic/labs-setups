# 01 – RUM on the Astronomy Shop with the Chrome extension

Before building a dedicated app, RUM was tried on the existing Astronomy Shop (OpenTelemetry demo,
namespace `demo`) without touching its code, using the SE Chrome extension.

## The extension

- Source: Notion, **SE Toolkit → "Run RUM in chrome"** (`cxrum-extension.zip`, by Ian Bowers).
- A Manifest V3 extension that injects the Coralogix Browser SDK from a **local file**, so the
  page's Content-Security-Policy doesn't block it. It runs the SDK in the page's **MAIN** world, so
  `fetch`, XHR and errors are the page's own.
- All settings live in `background.js`, inside `window.CoralogixRum.init({...})`.

Install: unzip, edit `background.js`, open `chrome://extensions`, turn on **Developer mode**,
**Load unpacked** → select `cx-extension/`. After each edit: **Reload** the extension, then refresh
the tab. Injection errors appear under **Service worker → Inspect** as `[CX RUM]`.

## Configuration used for the Astronomy Shop

The shop was reached through `kubectl -n demo port-forward svc/frontend-proxy 8080:8080`.

```js
{
  application: 'astronomy-shop',
  coralogixDomain: 'US2',                 // lab team is on cx498.coralogix.com = US2
  environment: 'aws-eks-lab',             // same as deployment.environment.name on the backend
  public_key: '<RUM key>',
  version: '3.1.0',                       // matches service.version of the shop services
  labels: { k8s_cluster: 'msm-tam-lab-cluster', demo: 'chrome-ext' },
  traceParentInHeader: { enabled: true }, // links RUM requests to backend traces
  sessionConfig: { sessionSampleRate: 100, keepSessionAfterReload: true },
  sessionRecordingConfig: {
    enable: true, autoStartSessionRecording: true,
    recordConsoleEvents: true, sessionRecordingSampleRate: 100
  }
}
```

Why each value matters:

| Setting | Reason |
|---|---|
| `coralogixDomain` | Must match the region of the team that issued the key, or ingest returns 403. |
| `environment` | Matching the backend's `deployment.environment.name` lets RUM and APM filter the same way. |
| `traceParentInHeader` | Without it, a RUM network request can't open the backend trace. The shop's `/api/*` calls are same-origin, so no CORS URL list is needed. |

## Notes

- `kubectl port-forward` prints `write: broken pipe` errors while browsing. They mean the browser
  closed a connection before the response finished (navigation, reload, cancelled prefetch).
  Harmless.
- The shop's frontend has **its own OTel browser tracer** that also sets `traceparent`. Whichever
  instrumentation patches `fetch` last decides the header, so a RUM request may link to a trace
  that isn't the one RUM started.
- The extension config captures `Authorization` and `Cookie` headers for every URL
  (`networkExtraConfig`). Fine on the demo shop; remove them before browsing anything real.

## Why a dedicated app

The extension works for showing RUM on any site, but the Astronomy Shop:

- has no login, so there is no user context and no per-user Product Analytics;
- has no named actions (`data-cx-action-name`), so actions appear by inferred names;
- has a second browser tracer competing for `traceparent`.

To demo **RUM + Product Analytics + trace/log correlation** under our control, a small frontend with
its own backend was built: [02 – Building the frontend](02-building-the-frontend.md).
