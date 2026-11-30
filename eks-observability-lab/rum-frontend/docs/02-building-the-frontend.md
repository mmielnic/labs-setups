# 02 – Building the frontend

## Stack

| Piece | Choice | Why |
|---|---|---|
| UI | React 18 + react-router 6 | The most common customer stack |
| Build | Vite 5.4 | Vite 7 needs Node 20; the lab machine has Node 18.20 |
| RUM | `@coralogix/browser` 5.0.0 (npm) | Bundled with the app; source maps can be uploaded later |
| Backend | Node + Express + OpenTelemetry (`server/`) | Gives every API call a real trace and logs; see [05](05-backend-traces-logs.md) |

## Layout

```
rum-frontend/
├── .env.example          # RUM key, domain, application, environment (copy to .env)
├── vite.config.js        # dev server :5173, /api proxy to :3001, source maps on
├── index.html
├── src/
│   ├── main.jsx          # initRum() before React renders
│   ├── rum.js            # all Coralogix SDK calls live here
│   ├── api.js            # fetch helpers for the backend
│   ├── data.js           # demo users (Ada, Carl, Mae)
│   ├── App.jsx           # routes, login/logout, cart state
│   └── pages/            # Login, Catalog, Product, Cart, Checkout, Done
└── server/               # rum-demo-backend (see docs/05)
```

## Pages and flow

```
Login ─► Catalog ─► Product (+ recommendations) ─► Cart ─► Checkout ─► Done
         GET /api/products   GET /api/products/:sku      POST /api/checkout
                             GET /api/recommendations
```

- **Login** offers three demo users on different plans (free, pro, enterprise) so sessions differ
  by user.
- **Catalog**, **Product** and **Checkout** call the backend, so each of those calls is a RUM
  network request with a trace behind it.
- **Checkout** fails about 1 in 10 times (backend returns 502 "payment declined") and is slow about
  1 in 10 times, to have error and latency cases to show.

## Decisions worth knowing

- **All SDK calls are in `src/rum.js`.** Pages only import helpers (`action()`, `identify()`,
  `trackStep()`), so the instrumentation is easy to read and reuse.
- **RUM starts before React** (`initRum()` at the top of `main.jsx`), so the first page load and
  early errors are captured.
- **No `React.StrictMode`.** In development it runs effects twice, which doubled every API call in
  RUM and the funnel logs.
- **Same-origin API calls.** The Vite proxy serves `/api` from `:5173`, so the SDK adds
  `traceparent` without any CORS configuration.
- **Source maps** are generated on `npm run build` (`build.sourcemap: true`) for readable stack
  traces once uploaded.

## Configuration

`.env` (git-ignored; template in `.env.example`):

```
VITE_CX_RUM_KEY=cxtp_...            # RUM public key (browser key, ships to every visitor)
VITE_CX_DOMAIN=US2
VITE_CX_APPLICATION=rum-analytics-demo
VITE_CX_ENVIRONMENT=aws-eks-lab
VITE_APP_VERSION=1.0.0
```

The key was created as a **Send-Your-Data RUM key** in the `msm-eks-o11y-lab` team. If the RUM
integration restricts allowed URLs, add `http://localhost:5173`.

Next: [03 – RUM SDK implementation](03-rum-sdk.md).
