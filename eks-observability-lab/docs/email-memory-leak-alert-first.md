# Story: "Something is about to break": starting from the alert
Feature flag `emailMemoryLeak` at `1000x`. About 15 minutes live.
Told from the on-call engineer's seat: you start with a warning and nothing broken yet, and work your way to the customer impact.

## 0. Before the demo
- **Apply the SLO alerts at least 1 hour before the demo** (6 hours for the slow-burn ones). Burn-rate alerts only start evaluating after one full window has passed since they were created.
- Have these open in browser tabs: Alerts (Incidents), the dashboard **"Email memory: now vs forecast"**, APM → `email`, the E-Commerce dashboard, the SLO Center.
- **Timing is the whole trick.** The predictive alert fires about **2 minutes before the first OOMKill**, and the first OOMKill comes at about **+3 min** after the flag is on. Turn the flag on and **start talking as soon as the alert fires**. Then the crash happens live, in front of the audience, a couple of minutes after you said it would.
- If you'd rather not race the clock, turn the flag on about 5 minutes early and tell it in the past tense: "this fired at 14:02, the first crash came at 14:04".

## 1. "My phone just went off" (Alerts)
- Show the email notification: the alert sends an email when it fires and again when it resolves (re-sent at most every 10 minutes while it stays firing).
- From the email, open the firing alert **"EKS Lab – Container Will Hit Memory Limit"** (P2).
- Read it out: container `email`, namespace `demo`. **Nothing has failed yet.** No errors, no restarts, the pod is Running.
- Explain what it does: it projects the last 3 minutes' memory trend 10 minutes ahead and fires if that projection reaches the container's memory limit.
- Why that's better than "memory > 90%": `kafka` and `accounting` sit at 80–85% all day and never fire this alert. Only a *growing* trend does. A static threshold would either page all day or fire seconds before the crash.
- Point: *this is the alert that gives you minutes to act, not a post-mortem.*

## 2. "Is it real?" (Infrastructure)
- Dashboard **"Email memory: now vs forecast"**: the real line climbs steadily; the forecast line is already above 100%.
- Infrastructure Explorer → pod `email`: memory climbing toward the limit, restart count still 0.
- **Wait here for the crash if you're live.** The pod gets OOMKilled, the memory line drops to zero and starts climbing again. *"That's the crash the alert announced two minutes ago."*
- **"Restarts by reason"**: the first `email` bar, labelled **OOMKilled**. From now on, one every 3–4 minutes.
- Kubernetes events on the pod: **BackOff / Created / Started**.

## 3. "Does anyone feel it?" (APM)
The question an on-call engineer asks next: is this a noisy pod or a customer problem?
- APM → `email`: `POST /send_order_confirmation` p95 goes from about **7 ms to about 410 ms**.
- APM → `checkout` (the only caller of `email`): p95 rises (peaked at about 345 ms) and its outgoing `HTTP POST` shows errors.
- So the blast radius is: `email` crashes → `checkout`'s call to `email` fails.

## 4. "What happens to one order?" (Traces → Logs)
Open one failed call, in clicks:
1. **Span → trace:** Explore → Traces → DataPrime, last 15 min:
   ```
   source spans
   | filter $l.serviceName == 'checkout'
       && $d.tags['server.address'] == 'email'
       && $d.tags['otel.status_code'] == 'ERROR'
   ```
   (No `choose`/`groupby`, or the rows stop being spans and the trace won't open.) Without DataPrime: Service `checkout`, Status Error, Operation `HTTP POST`, tag `server.address` = `email`.
   Click a row and open its trace. In `PlaceOrder`, the `HTTP POST` to `email` is red with **`EOF`** or **`connection refused`**, and has no `email` child span (the container died mid-request).
2. **Trace → logs:** select `PlaceOrder` → Logs tab: `[PlaceOrder]` → `payment went through` → `order placed`.
3. **Log → trace:** open `order placed` in Logs and use its trace link to come back to the same trace.

The finding: **the order succeeded, the payment was taken, the confirmation email was never sent.**
Notes for questions: "Missing root span" = the load-generator's request isn't traced (excluded from eBPF); one trace = a whole simulated visit.

## 5. "So is the business affected?" (Dashboard)
- E-Commerce dashboard → **Purchases**: orders and revenue look normal.
- **"Warnings & Errors by Pattern"**: `checkout · failed to send order confirmation` climbs together with `email · Ruby start-up warnings (container restarted)`.
- Point: *if you had started from the business dashboard, you'd have seen nothing wrong. The alert is why you're looking at all.*
- That warning log has no trace ID (`checkout` writes it without trace context), so it can't take you to a trace. That's why this flow goes alert → infra → trace, and uses the logs to confirm.

## 6. "How bad, and how urgent?" (SLOs)
Open the SLO Center:
- **checkout-sucess_rate** stays green: orders don't fail.
- **Order confirmation emails delivered** drops: confirmations sent ÷ confirmations attempted, target **99% over 7 days**.
- **Burn rate:** in the dry run **5 of 42** confirmations failed, about **12%**. 12% ÷ 1% allowed ≈ **12×**: at that speed the week's error budget is gone in about 14 hours.
- **Permutations:** on **"errors for checout opeartions"** (grouped by operation), only **`HTTP POST`** (checkout → email) drops; `PlaceOrder`, `Charge`, `GetCart` stay green.
- This is the answer to "do I wake someone up?": the predictive alert said *a container will crash*; the SLO says *customers are missing emails, and at this rate the week's budget is gone by tomorrow*.

## 7. "Stop the bleeding" (mitigation)
- The trace and the memory curve point at `email`, and nothing changed in its deployment, so the likely cause is a feature flag. Turn `emailMemoryLeak` back to `off` (commands in the appendix).
- `email` recovers at its next restart; the memory line goes flat and the predictive alert resolves.
- The budget already spent **stays spent** until those failures leave the 7-day window.

## 8. "Close the loop" (alert from the SLO)
- The predictive alert warns about the **cause** (a container about to crash). It says nothing about customers. Add an alert on the **symptom**: a dual burn-rate alert on the confirmation-email SLO.
- Create it live: SLO Center → hover over the SLO row → row menu → **Create alert** → burn rate, dual (1 h window, **10×**). Alternatively, Alerts → New → SLO type. The finished alert appears under Alert Definitions, type **SLO – Threshold**.

| Type | What it answers | When it fires | Use it for |
|---|---|---|---|
| **Burn rate, dual** (e.g. 1 h window, **10×**) | "Are we burning too fast *right now*?" | Whole last hour above 10×, **or** a sharp drop in the last 10 minutes | **Paging (P1/P2).** The 10-minute check catches a sudden collapse quickly; the 1-hour window stops one blip from paging someone |
| **Burn rate, single** (e.g. 6 h, **3×**) | "Is it degrading slowly?" | Sustained burn over 6 h | **Tickets (P3).** Catches slow leaks the fast alert ignores |
| **Error budget** (e.g. ≤25% / ≤10% left) | "How much budget is left?" | When remaining budget drops below the threshold | **Planning:** slow down releases, prioritise reliability. It fires late, so it isn't for incidents |

- One alert on the SLO covers every permutation; you don't create one per permutation, and you can't target a single one.
- Low-traffic permutations make noisy alerts, because one error can empty their budget. That's why the per-operation SLO is filtered to the operations with real traffic.
- The message: *cause alerts give you time; SLO alerts tell you whether it matters. You want both.* The lab already has both, in Terraform (`alerts-infrastructure.tf`, `alerts-slo.tf`).

## Check in a rehearsal before using this live
1. Exactly when the predictive alert fires after the flag is turned on. The dry run only tells us "about 2 minutes before the first OOMKill", so roughly +1 min. Note the time, so you know how long you'll have to talk before the crash.
2. That the alert's email actually arrives, and how long after the alert fires. Have the mailbox open before you start.
3. Does the confirmation-email SLO's dual burn-rate alert fire within about 10–15 minutes? That is an estimate from the dry run's failure rate, not tested.
4. How does an alert on a grouped SLO label the permutation that breached?

Reference timings: 1000x dry run on 2026-12-10, flag on 01:48:44 UTC. First OOMKill at about +3 min, then one every 3–4 min.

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
