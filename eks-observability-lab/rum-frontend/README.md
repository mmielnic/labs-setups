# rum-frontend: Coralogix RUM, Product Analytics and RUM → trace → logs

A small demo shop ("Orbit Supply") built to exercise three Coralogix features end to end:

1. **Real User Monitoring (RUM)** with the `@coralogix/browser` SDK
2. **Product Analytics**: named actions, funnels, drop-offs, per-user analysis
3. **RUM → trace → logs**: a browser request continues into a backend trace, and the backend logs carry the same trace ID

It sits next to the Astronomy Shop in this lab (`msm-tam-lab-cluster`, Coralogix team
`msm-eks-o11y-lab`, US2), and sends backend telemetry through the same Coralogix OpenTelemetry
collector as the rest of the cluster.

```
Browser: React + @coralogix/browser (RUM, actions, user context, session replay)
   │  fetch /api/...  + traceparent header
   ▼
Vite dev server :5173  ──proxy /api──►  rum-demo-backend :3001 (Node, Express, OpenTelemetry)
                                              │ OTLP gRPC: traces + logs
                                              ▼
                     localhost:4317 → kubectl port-forward → otel-relay pod (socat)
                                              ▼
                     coralogix-opentelemetry-collector (namespace coralogix)
                                              ▼
                                  Coralogix msm-eks-o11y-lab (US2)
```

## Documentation

| Doc | What it covers |
|---|---|
| [01 – Chrome extension on the Astronomy Shop](docs/01-chrome-extension-astronomy-shop.md) | The first step: injecting RUM into the existing Astronomy Shop with the SE Chrome extension, and why a dedicated app was needed |
| [02 – Building the frontend](docs/02-building-the-frontend.md) | Stack, project layout, pages, how it was scaffolded |
| [03 – RUM SDK implementation](docs/03-rum-sdk.md) | `CoralogixRum.init`, user context, labels, sessions, URL grouping, replay masking |
| [04 – Product Analytics](docs/04-product-analytics.md) | Enabling it, naming actions, funnels, drop-offs, the one-browser gotcha, verified numbers |
| [05 – Backend, traces and log correlation](docs/05-backend-traces-logs.md) | The OpenTelemetry backend, trace propagation from the browser, the collector path |
| [06 – Troubleshooting log](docs/06-troubleshooting.md) | Every problem hit while building this, with cause and fix |

## Run it

Requirements: Node 18.20+, `kubectl` access to `msm-tam-lab-cluster`, a Coralogix RUM key.

```bash
# 1. Frontend config
cp .env.example .env            # set VITE_CX_RUM_KEY=cxtp_...
npm install

# 2. Backend
cd server && npm install && cd ..

# 3. Path from your laptop to the in-cluster collector (see docs/05)
kubectl -n coralogix run otel-relay --image=alpine/socat:1.8.0.0 --restart=Never \
  --labels=app=otel-relay,purpose=rum-demo-temp -- \
  tcp-listen:4317,fork,reuseaddr \
  tcp-connect:coralogix-opentelemetry-collector.coralogix.svc.cluster.local:4317
kubectl -n coralogix wait pod/otel-relay --for=condition=Ready --timeout=90s
kubectl -n coralogix port-forward pod/otel-relay 4317:4317      # keep running

# 4. Backend and frontend (two more terminals)
cd server && npm start           # :3001
npm run dev                      # :5173
```

Open `http://localhost:5173`. Demo script: [docs/04-product-analytics.md](docs/04-product-analytics.md#demo-script).

## Start and stop the lab

The EKS node group is scaled to zero at the end of the day.

```bash
# Stop: nodes to zero (control plane keeps running)
aws eks update-nodegroup-config --region us-west-2 \
  --cluster-name msm-tam-lab-cluster --nodegroup-name msm-tam-lab-nodes \
  --scaling-config minSize=0,maxSize=2,desiredSize=0
kubectl -n coralogix delete pod otel-relay --ignore-not-found

# Start: nodes back to two, then repeat "Run it" steps 3 and 4
aws eks update-nodegroup-config --region us-west-2 \
  --cluster-name msm-tam-lab-cluster --nodegroup-name msm-tam-lab-nodes \
  --scaling-config minSize=2,maxSize=2,desiredSize=2
```

## Not done yet

- Deploying frontend and backend to EKS (Dockerfiles, ECR, manifests). Once the backend runs in
  the cluster it sends to the node agent directly and the relay pod is no longer needed.
- Backend logs sent through the cluster collector are relabelled as `kube-events` (see
  [docs/05](docs/05-backend-traces-logs.md#known-issue-logs-relabelled-as-kube-events)).
