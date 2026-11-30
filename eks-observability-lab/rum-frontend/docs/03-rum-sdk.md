# 03 – RUM SDK implementation

Everything below is in [`src/rum.js`](../src/rum.js) and was checked against the type
definitions of `@coralogix/browser` **5.0.0**.

## Initialisation

```js
CoralogixRum.init({
  public_key, coralogixDomain: 'US2',
  application: 'rum-analytics-demo',
  environment: 'aws-eks-lab',
  version: '1.0.0',
  labels: { ab_variant, traffic_source },

  trackSoftNavigations: true,          // SPA route changes become views (Chrome 151+)
  traceParentInHeader: { enabled: true },

  urlBlueprinters: {
    pageUrlBlueprinters: [(url) => url
      .replace(/\/product\/[^/?#]+/, '/product/{sku}')
      .replace(/\/done\/[^/?#]+/, '/done/{order_id}')],
    networkUrlBlueprinters: [(url) => url.replace(/\/api\/products\/[^/?#]+/, '/api/products/{sku}')],
  },

  sessionConfig: { sessionSampleRate: 100, keepSessionAfterReload: true },
  sessionRecordingConfig: {
    enable: true, autoStartSessionRecording: true,
    recordConsoleEvents: true, sessionRecordingSampleRate: 100,
  },
  maskClass: 'cx-mask',
});
```

| Option | What it does here |
|---|---|
| `labels` | `ab_variant` (A or B, picked once per tab) and `traffic_source` (from `?utm_source=`, stripped to letters, digits, `-`, `_`) are on every event, so funnels can be split by them. |
| `trackSoftNavigations` | Each route change is a view with its own web vitals. |
| `traceParentInHeader` | Adds `traceparent` to every `/api` call, so the backend continues the trace ([05](05-backend-traces-logs.md)). |
| `urlBlueprinters` | The SDK only collapses UUIDs and all-digit path segments. Without these rules, every product and every order was a separate page (8 orders = 8 "done" pages). |
| `maskClass` | Card number and CVC inputs carry `cx-mask` and are masked in session replay. |

## User context

On login ([`App.jsx`](../src/App.jsx)):

```js
CoralogixRum.setUserContext({
  user_id: 'u-1001', user_name: 'Ada Lovelace', user_email: 'ada@example.com',
  account_id: 'acc-77', account_name: 'Analytical Engines',
  user_metadata: { plan: 'pro', ab_variant },
});
```

These show on every later event as `session_context.user_*`.

## Sessions: one user per session

A RUM session belongs to the **browser tab**, not the user. Two things had to be handled:

```js
// On logout: the SDK keeps the last user context across createNewSession(),
// so clear it first or the new session starts as the previous user.
export function newSession() {
  CoralogixRum.setUserContext({ user_id: '', user_name: '' });
  CoralogixRum.createNewSession();
}
```

```js
// On login: start a fresh session too, because keepSessionAfterReload can resume
// an older session (with another user) after a page reload.
const login = (u) => { newSession(); setUser(u); identify(u); /* ... */ };
```

Before these two fixes, Ada, Carl and Mae all ended up in one session, which broke per-user views
and funnels.

## Errors, measurements and logs

| Call | Where | Shows up as |
|---|---|---|
| `CoralogixRum.captureError(err, data)` | failed API calls, declined payments | RUM error with `where`, `order_id`, `status` |
| `startTimeMeasure / endTimeMeasure('checkout_duration')` | checkout opened → order confirmed | custom measurement (ms) |
| `sendCustomMeasurement('order_value', total)` | order confirmed | custom measurement |
| `CoralogixRum.info('funnel:<step>', data, { funnel_step })` | login, add_to_cart, begin_checkout, purchase, purchase_failed, logout | RUM log; usable as a **Custom** funnel step |

## Checking the data

All RUM events are in the `rum.events` dataset:

```
source rum.events
| filter $l.applicationName == 'rum-analytics-demo'
| countby $d.event_context.type
```

Useful fields: `$d.session_context.session_id`, `$d.session_context.user_name`,
`$d.interaction_context.cx_action_name`, `$d.interaction_context.cx_action_payload`,
`$d.log_context.message`, `$d.custom_measurement_context`, `$d.fingerPrint`.

Next: [04 – Product Analytics](04-product-analytics.md).
