# Story: "Orders work, but customers don't get their email"
Feature flag `emailMemoryLeak` at `1000x`. About 15 minutes live.

## 0. Before the demo
- **Apply the SLO alerts at least 1 hour before the demo** (6 hours for the slow-burn ones). Burn-rate alerts only start evaluating after one full window has passed since they were created.
- Have these open in browser tabs: the E-Commerce dashboard, APM → `checkout`, the SLO Center, Alerts.
- **Turn the flag to `1000x` about 3 minutes before you start.** The first OOMKill comes around +3 min, so the symptoms are already visible when you begin talking.

## 1. "Everything looks fine": the business view (Dashboard)
- Show the **Purchases** panels: orders keep coming in and revenue looks normal.
- Point: *a business dashboard alone would say nothing is wrong.*

## 2. "Something is going to break": the predictive alert (Alerts)
- Open **"EKS Lab – Container Will Hit Memory Limit"**. It fired about **2 minutes before the first crash**.
- Explain: it doesn't wait for 80% or 90%. It projects the last 3 minutes' memory trend 10 minutes ahead and fires if that would reach the limit. Services like `kafka` sit at 80–85% all day without firing; only a *growing* trend triggers it.

## 3. "What is happening to the container?" (Infrastructure)
- Dashboard **"Email memory: now vs forecast"**: the forecast line goes above 100% before the real line reaches the limit.
- **"Restarts by reason"**: `email` bars labelled **OOMKilled**, one every 3–4 minutes.
- Infrastructure Explorer → pod `email`: Kubernetes events **BackOff / Created / Started**.

## 4. "Who feels it?" (APM)
- APM → `email`: `POST /send_order_confirmation` p95 goes from about **7 ms to about 410 ms**.
- APM → `checkout`: p95 rises (it peaked at about 345 ms), and its outgoing `HTTP POST` shows errors.
- Start here, not from the full trace list sorted by duration. The top of that list is full of rootless browser visits and long-lived `flagd` connections, which look slow but aren't.

## 5. "Show me one order" (Traces)
- Open a failed `checkout` trace: the call to `email` is red with **`EOF` / `connection refused`**.
- The trace's linked logs (`order placed`, `payment went through`) show **the order itself succeeded**.

Find the failed calls (Explore → Traces → DataPrime, last 15 min):
```
source spans
| filter $l.serviceName == 'checkout'
    && $d.tags['server.address'] == 'email'
    && $d.tags['otel.status_code'] == 'ERROR'
```
Don't add `choose`/`groupby`: then the rows are no longer full spans and the trace can't be opened from them.
Without DataPrime: Explore → Traces, Service `checkout`, Status Error, Operation `HTTP POST`, tag `server.address` = `email`.
Filter on `server.address == 'email'`: checkout's `HTTP POST` spans also go to `shipping`.

What the trace looks like:
- "Missing root span": the load-generator's own request isn't traced (it's excluded from eBPF).
- One trace = a whole simulated visit (product and cart requests, then checkout). Go to `PlaceOrder` → the red `HTTP POST` (`EOF`). It has no `email` child span, because the container died mid-request.

Logs of one of those traces (Explore → Logs; paste the trace ID):
```
source logs
| filter $d.traceId == '<traceID>'
| orderby $m.timestamp
| choose $m.timestamp, $l.subsystemname, $d.body
```
Dry run example: trace `e1cc6916c05a698df75d1132fc30c38a` (01:51:46 UTC, error `EOF`). Its logs read `[PlaceOrder]` → `payment went through` → `Tracking ID Created` → `order placed`, and the proxy logged `POST /api/checkout` **200** after 414 ms.

## 6. "What did the customer experience?" (Logs)
- Dashboard table **"Warnings & Errors by Pattern"**: `checkout · failed to send order confirmation` climbs together with `email · Ruby start-up warnings (container restarted)`.
- This log has no trace ID, because `checkout` writes it without trace context. That's why you start from the trace and confirm with the logs.

**Showing span → trace and log → trace on the same failed order:**
1. **Span → trace:** run the spans query from step 5 (no `choose`), click a row, open its trace.
2. **Trace → logs:** in the trace, select the `PlaceOrder` span → Logs tab: `[PlaceOrder]`, `payment went through`, `order placed`.
3. **Log → trace:** open one of those logs (e.g. `order placed`) in Logs, then use its trace link to come back to the same trace.

Which logs can link to a trace (dry run, 1000x):

| Log | Trace ID? |
|---|---|
| checkout `[PlaceOrder]`, `payment went through`, `order placed` | yes (every order) |
| email `order confirmation email sent` | yes (successful sends only) |
| frontend-proxy access log `POST /api/checkout` | yes |
| checkout WARN `failed to send order confirmation` | **no** |
| checkout `order confirmation email sent`, `sending to postprocessor` | no |
| email Ruby start-up warnings | no (not in a request) |

No warning or error log can take you to a trace. Filtering proxy logs on slow `/api/checkout` (>300 ms) is not a reliable way in either. In the dry run, only 3 of the 6 slow checkouts were failed orders, and the 2 `connection refused` failures were fast.

## 7. "How much does it matter?" (SLOs: the central point)
Open the SLO Center and compare two SLOs:
- **checkout-sucess_rate** stays green, because orders don't fail.
- **Order confirmation emails delivered** drops: the share of orders whose email was sent, measured from `checkout`'s own logs.

**What to explain:**
- **SLI and target:** good events ÷ total events, here confirmations sent ÷ confirmations attempted. The target is **99% over 7 days**.
- **Error budget** (your "burn budget"): the failures you're allowed. 99% means **1 in 100 confirmations may fail over the week**; that 1% is the budget. The SLO page shows how much is left. In the dry run, 12 minutes of the leak spent a visible chunk of the week's budget.
- **Burn rate:** how fast you're spending that budget compared with the sustainable pace.
  - **1×** = the budget lasts exactly the 7 days.
  - In the dry run, **5 of 42** confirmations failed, about **12%**. 12% failure ÷ 1% allowed = a **burn rate of about 12×**: at that speed, a week's budget is gone in about 14 hours.
  - The key message: *burn rate tells you it's urgent long before the budget runs out.*
- **Permutations:** open **"errors for checout opeartions"**. It's grouped by operation, so each operation is tracked separately with its own budget. Only **`HTTP POST`** (checkout → email) drops; `PlaceOrder`, `Charge`, `GetCart` stay green. *One SLO definition shows you exactly where the problem is.*

## 8. "Never miss it again": creating the alert from the SLO (live)
**How:** SLO Center → hover over the SLO row → menu at the start of the row → **Create alert**. Alternatively, Alerts → New → SLO type. The finished alert appears under Alert Definitions, type **SLO – Threshold**.

**Which type, and why:**

| Type | What it answers | When it fires | Use it for |
|---|---|---|---|
| **Burn rate, dual** (e.g. 1 h window, **10×**) | "Are we burning too fast *right now*?" | Whole last hour above 10×, **or** a sharp drop in the last 10 minutes | **Paging (P1/P2).** The 10-minute check catches a sudden collapse quickly; the 1-hour window stops one blip from paging someone |
| **Burn rate, single** (e.g. 6 h, **3×**) | "Is it degrading slowly?" | Sustained burn over 6 h | **Tickets (P3).** Catches slow leaks the fast alert ignores |
| **Error budget** (e.g. ≤25% / ≤10% left) | "How much budget is left?" | When remaining budget drops below the threshold | **Planning:** slow down releases, prioritise reliability. It fires late, so it isn't for incidents |

- **For the demo, create the dual burn-rate alert.** It's the one that fires during an incident like this, and it shows the "fast and slow signal in one alert" idea.
- Explain why this beats "alert when errors > X": it's tied to what the customer experiences over time and to an agreed target, so it pages for real impact, not for every blip.
- Then show that the lab already has all three alerts per SLO, managed in Terraform (`alerts-slo.tf`). That's the "SLOs as code" message.

**Permutations and alerts:** you **don't create one alert per permutation**. You create **one alert on the SLO**, and it covers every permutation; you can't target a single one. The docs don't say whether a firing alert opens a separate incident for each permutation that breaches, or one for the whole SLO. Let's check that in the rehearsal: with the leak on, only `HTTP POST` should breach on the per-operation SLO, and we'll see how the incident is labelled. Also tell the audience: **low-traffic permutations make noisy alerts**, because one error can empty their budget. That's why we filtered that SLO down to the operations with real traffic.

## 9. Reset
- Set the flag back to `off`. `email` recovers at its next restart.
- The budget the leak spent **stays spent** until those failures roll out of the 7-day window. That's worth saying too: it's how error budgets make reliability accountable.

## Appendix: commands

### Start the lab (after a night at 0 nodes)
```sh
aws eks update-nodegroup-config --region us-west-2 --cluster-name msm-tam-lab-cluster \
  --nodegroup-name msm-tam-lab-nodes --scaling-config minSize=2,maxSize=2,desiredSize=2
kubectl get pods -n demo -o wide   # check that pods are spread over both nodes
```
If most pods are on one node, restart the heavy ones one by one (`load-generator`, `kafka`, `agent`, `fraud-detection`, `frontend`, `accounting`, `chatbot`) with `kubectl -n demo rollout restart deploy/<name>`.
After a restart, flagd loads its ConfigMap again, so `emailMemoryLeak` starts **off**.

### Turn the leak on (1000x)
flagd reads a live copy of the file inside the pod, not the ConfigMap, so edit it in the `flagd-ui` container:
```sh
P=$(kubectl -n demo get pod -l app.kubernetes.io/name=flagd -o name | head -1)
L=$(( $(kubectl -n demo exec $P -c flagd-ui -- grep -n '"emailMemoryLeak"' /app/data/demo.flagd.json | cut -d: -f1) + 1 ))
kubectl -n demo exec $P -c flagd-ui -- sed -i "${L}s/\"defaultVariant\": \"[^\"]*\"/\"defaultVariant\": \"1000x\"/" /app/data/demo.flagd.json
kubectl -n demo exec $P -c flagd-ui -- sed -n "${L}p" /app/data/demo.flagd.json
```

### Turn it off
Same command, with `1000x` replaced by `off`. Restarting flagd also sets it back to off (`kubectl -n demo rollout restart deploy/flagd`).

### Check the flag value
```sh
kubectl -n demo port-forward deploy/flagd 18016:8016 >/dev/null 2>&1 &
sleep 6
curl -s -X POST http://127.0.0.1:18016/ofrep/v1/evaluate/flags/emailMemoryLeak \
  -H 'Content-Type: application/json' -d '{"context":{}}'; echo
kill %1
```

### Stop the lab
```sh
aws eks update-nodegroup-config --region us-west-2 --cluster-name msm-tam-lab-cluster \
  --nodegroup-name msm-tam-lab-nodes --scaling-config minSize=0,maxSize=2,desiredSize=0
```

## Check in a rehearsal before using this live
1. Does the confirmation-email SLO's dual burn-rate alert fire within about 10–15 minutes? That is an estimate from the dry run's failure rate. It hasn't been tested.
2. How does an alert on a grouped SLO label the permutation that breached?

Reference timings: 1000x dry run on 2026-12-10, flag on 01:48:44 UTC. First OOMKill came at about +3 min, then one every 3–4 min.
