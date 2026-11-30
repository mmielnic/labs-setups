# 05 – Backend, traces and log correlation

The goal: from a RUM network request, open the backend trace, then the logs of that trace.

## How the chain works

```
browser fetch('/api/checkout')
  └─ RUM SDK adds  traceparent: 00-<trace_id>-<span_id>-01
       └─ backend HTTP instrumentation continues <trace_id>
            ├─ span: request handler - /api/checkout
            │    ├─ span: inventory.reserve
            │    ├─ span: payment.charge     (≈10% declined → error, ≈10% slow)
            │    └─ span: order.confirm
            └─ pino logs, each with trace_id + span_id of the active span
```

All three (RUM request, spans, logs) carry the same trace ID.

## Backend (`server/`)

- **Express** endpoints: `GET /api/products`, `GET /api/products/:sku`,
  `GET /api/recommendations?sku=`, `POST /api/checkout`, `GET /healthz`. Data is in memory.
- **OpenTelemetry** in [`server/src/otel.js`](../server/src/otel.js), loaded with
  `node --require ./src/otel.js`:
  - `@opentelemetry/sdk-node` 0.223 with `auto-instrumentations-node` (HTTP, Express, pino)
  - OTLP gRPC exporters for traces and logs, to `OTEL_EXPORTER_OTLP_ENDPOINT`
    (default `http://localhost:4317`)
  - resource: `service.name=rum-demo-backend`, `deployment.environment.name=aws-eks-lab`
- **Logs**: pino. The pino instrumentation adds `trace_id`/`span_id` to each line **and** sends the
  record over OTLP logs.
- **Custom spans** for checkout steps, via `tracer.startActiveSpan` (helper `step()` in
  [`server.js`](../server/src/server.js)); errors are recorded on the span with status ERROR.

Note for `@opentelemetry/sdk-logs` 0.2xx: the batch processor takes an options object.

```js
new BatchLogRecordProcessor({ exporter: new OTLPLogExporter({ url }) })  // correct
new BatchLogRecordProcessor(new OTLPLogExporter({ url }))                // crashes: "reading 'export'"
```

## Getting telemetry from a laptop to Coralogix

The backend runs on the laptop; the Coralogix collector runs in the cluster.

**Port-forwarding to the collector doesn't work.** Its OTLP receiver listens on the pod IP only:

```yaml
# configmap coralogix-opentelemetry-collector (key: relay)
endpoint: ${env:MY_POD_IP}:4317
```

`kubectl port-forward` always connects to `localhost` inside the pod, so it fails with
`dial tcp4 127.0.0.1:4317: connect: connection refused`.

**Workaround: a relay pod** that listens on every interface and forwards to the collector service:

```bash
kubectl -n coralogix run otel-relay --image=alpine/socat:1.8.0.0 --restart=Never \
  --labels=app=otel-relay,purpose=rum-demo-temp -- \
  tcp-listen:4317,fork,reuseaddr \
  tcp-connect:coralogix-opentelemetry-collector.coralogix.svc.cluster.local:4317
kubectl -n coralogix port-forward pod/otel-relay 4317:4317
```

It is temporary: delete it when done (`kubectl -n coralogix delete pod otel-relay`).

## Verified on 2026-11-30

A checkout sent with a known `traceparent` (trace `cf847e80…`) produced, in `msm-eks-o11y-lab`:

| Data | Found |
|---|---|
| Spans | `rum-demo-backend`: `request handler - /api/checkout`, `inventory.reserve`, `payment.charge`, `order.confirm`, all with trace `cf847e80…` |
| Logs | `checkout: started`, `inventory: reserved 1 items`, `payment: charged`, … with `traceId` `cf847e80…` and matching `spanId` |

Queries:

```
source spans | filter $l.serviceName == 'rum-demo-backend'
| groupby $l.operationName aggregate count()

source logs | filter $d.traceId == '<trace id>'
```

## Known issue: logs relabelled as kube-events

Going through the **cluster** collector, whose log pipeline is built for Kubernetes events:

- logs get `service.name = kube-events`, application `coralogix`, subsystem `kube-events`;
- spans keep `service.name = rum-demo-backend` but get application `coralogix`;
- both are tagged `k8s.pod.name = otel-relay`.

Correlation by trace ID still works, but the logs look like Kubernetes events. Fix: send to the
**node agent** (`coralogix-opentelemetry-agent` DaemonSet, hostPort 4317 on every node), which is
built for app telemetry. Locally, point the relay at the agent on its node; in EKS, the backend
sends to the agent directly and the relay goes away.
