# Story: "Bad release: decide the rollback"
For a DevOps / platform audience. About 15 minutes live.
A new version of `email` (3.2.0) is released. Minutes later an alert warns that its container is going to run out of memory. You find what changed, prove the new version is the cause, decide to roll back, and watch it recover.

## How the "release" works (for you, not the audience)
- `email` reads its feature flags from the flagd server named in its `FLAGD_HOST` setting.
- A second, small flagd server, `flagd-email-v2`, serves just one flag: `emailMemoryLeak` at `1000x`. The main flagd is never touched.
- **Releasing 3.2.0** is a real Kubernetes rollout of `email`: new ReplicaSet, new revision. It does three things:
  - points `FLAGD_HOST` at `flagd-email-v2`;
  - sets `service.version=3.2.0` on the spans and logs `email` sends;
  - sets the pod label `app.kubernetes.io/version=3.2.0`.
- **Rolling back** with `kubectl rollout undo` really fixes it: the previous revision points at the main flagd again and reports `service.version=3.1.0`. There's no hidden step.
- The code inside the image is the same in both versions; the leak comes from the flag. Nobody can tell from the outside.

## 0. Before the demo
- Cluster up, pods spread over both nodes (appendix).
- Main flag `emailMemoryLeak` is **off** (appendix: check the flag value).
- The SLO burn-rate alerts are already in place, so there's nothing to do here. This only matters if you ever delete and recreate them: a new burn-rate alert looks back over a whole window (1 hour for the fast burn, 6 hours for the slow burn), so it needs that much time after creation before it can fire. In that case, create them at least 6 hours before the demo.
- Have these open: your mailbox, Alerts, the dashboard **"Email memory: now vs forecast"**, APM → `email`, a terminal with `kubectl`.
- **Start the cluster at least 20 minutes before the demo.** Freshly started containers warm up fast, so the predictive alert fires for several of them (`kafka`, `agent`, `accounting`...) for 1–3 minutes after a scale-up or a restart, and 3.1.0's latency is high in those first minutes too. `email`'s own start-up does not trigger it.
- **Timing:** in the rehearsal the first OOMKill came about **4 minutes after the release**; the predictive alert fires about 2 minutes before it. Either release on stage ("let's ship 3.2.0") and keep talking, or release about 5 minutes before you start and tell it in the past tense.

## 1. "We just shipped email 3.2.0" (the release)
- Run the release script (appendix). The audience sees an ordinary rollout: new pod, old pod terminated, `rollout history` shows revision **"release email 3.2.0"**.
- The new pod is healthy, no errors. *"Release done, everything green."*

## 2. "A few minutes later, an email" (Alerts)
- The email from **"EKS Lab – Container Will Hit Memory Limit"** (P2) arrives: container `email`, namespace `demo`. Open the alert from the link in that email, which goes to the `email` incident.
  - Don't open it from the Alerts list. That shows the most recent result of the alert, which may belong to another container (for example `accounting`, pod `accounting-xxxx`). If you land there, go to **Incidents** and filter on container `email`.
- **Why the alert can show another container.** It's **one alert for every container** in the cluster, grouped by cluster, namespace, container and pod. Each container fires and resolves its own result:
  - when `email` leaks, you get the `email` result;
  - when a container such as `accounting` has just started, its memory jumps during warm-up and it fires its own result for 1–3 minutes.
  - Point it out to the audience: one alert definition covers every container, and each one is tracked on its own, so nobody writes an alert per service.
  - To check in a rehearsal: that the email's link opens the `email` incident and not just the alert.
- **Still nothing has failed.** No errors, no restarts.
- What it does: it projects the last 3 minutes' memory trend 10 minutes ahead and fires if that reaches the container's memory limit. `kafka` and `accounting` sit at 80–85% all day without firing it; only a *growing* trend does.

## 3. "What changed?" (the DevOps question)
- Infrastructure Explorer → pod `email`: its label `app.kubernetes.io/version` is **3.2.0**, and the pod is only a few minutes old.
- Dashboard **"Email memory: now vs forecast"**: memory starts climbing **right when the new pod started**. The old pod's memory was flat.
- Terminal: `kubectl -n demo rollout history deploy/email` shows the release a few minutes before the alert.
- **If you're live, the crash happens here:** the pod is OOMKilled, memory drops to zero and climbs again. **"Restarts by reason"** shows `email` bars labelled **OOMKilled**, one every 3–4 minutes. Pod events: **BackOff / Created / Started**.
- Point: *alert → "what changed?" → the release. Two minutes, no guessing.*

## 4. "Is it the version, and does anyone feel it?" (APM)
- **Compare the versions in APM:** APM → `email` → **Overview** → on the **Latency** (or Transactions) widget, open the drop-down at the top-left → **By version**. 3.1.0 and 3.2.0 appear as separate lines. This needs no CI/CD integration: APM reads the `service.version` attribute the service already sends.
- The same comparison in DataPrime (Explore → Traces, shown as a chart), as a backup or to show the raw data:
  ```
  source spans
  | filter $l.serviceName == 'email'
      && $l.operationName == 'POST /send_order_confirmation'
  | groupby formatTimestamp($m.timestamp / 1m, '%Y-%m-%d %H:%M') as minute,
            $d.process.tags['service.version']:string as version
    aggregate count() as requests,
              percentile(0.95, $m.duration) / 1000 as p95_ms
  | orderby minute
  ```
  In the rehearsal: **3.1.0** about **5 ms**; **3.2.0** swings between about 25 ms and **320–360 ms**, peaking before each crash.
  Only the 3.2.0 spans (full spans, so a trace opens from them): `source spans | filter $l.serviceName == 'email' && $d.process.tags['service.version'] == '3.2.0'`.
  On logs the version is in `$d.resource.attributes['service.version']` (only logs sent by the app's logging SDK carry it).
- APM → `checkout` (the only caller of `email`): p95 rises (peaked at about 345 ms) and its outgoing `HTTP POST` shows errors.
- Open one failed order. Explore → Traces → DataPrime, last 15 min:
  ```
  source spans
  | filter $l.serviceName == 'checkout'
      && $d.tags['server.address'] == 'email'
      && $d.tags['otel.status_code'] == 'ERROR'
  ```
  (No `choose`/`groupby`, or the rows stop being spans and the trace won't open.) Without DataPrime: Explore → Traces, Service `checkout`, Status Error, Operation `HTTP POST`, tag `server.address` = `email`.
  Click a row → open its trace: in `PlaceOrder`, the `HTTP POST` to `email` is red with **`EOF`** or **`connection refused`**. Select `PlaceOrder` → Logs tab: `[PlaceOrder]` → `payment went through` → `order placed`.
- Finding: **orders and payments go through; confirmation emails don't.** The business dashboard (Purchases) looks normal.

## 5. "Roll back or fix forward?" (the decision)
Put the evidence together:
- The problem started with 3.2.0 and only 3.2.0 shows it.
- Customers are affected: on the SLO **Order confirmation emails delivered** (target 99% over 7 days), the dry run had **5 of 42** confirmations failing, about **12%**. That's a **burn rate of about 12×**: the week's error budget gone in about 14 hours.
- The previous version ran fine for days.

→ **Roll back now, investigate 3.2.0 afterwards.** A fix forward means a code change, a build and a deploy while customers keep missing emails.

## 6. The rollback
```sh
kubectl -n demo rollout undo deploy/email
kubectl -n demo annotate deploy/email kubernetes.io/change-cause="rollback to 3.1.0" --overwrite
kubectl -n demo rollout status deploy/email
```
- The new pod reports `service.version=3.1.0`; its memory stays flat.
- In APM, the `email` latency goes back to about 7 ms, and the `checkout` → `email` errors stop.
- The predictive alert resolves; you get the "resolved" email.
- The SLO stops dropping, but the budget already spent **stays spent** until those failures leave the 7-day window.

## 7. "Never ship this again" (wrap-up)
- **Alerts and SLOs as code:** the predictive alert and the SLO alerts are in Terraform, reviewed and versioned like the app.
- **Three layers, three jobs:**
  - **Predictive memory alert:** warns *before* the crash. It watches the cause (a container about to run out of memory) and is the only signal that came before any customer impact.
  - **SLO "Order confirmation emails delivered"** (measured on `checkout`): tells you *whether customers are affected* and how urgent it is (burn rate). Its dual burn-rate alert pages on that.
  - **SLO "Email p95 latency"** (owned by `email`, visible under APM → `email` → Monitoring): the *release gate*. In a canary rollout, 3.2.0 gets a small share of the traffic and the pipeline judges that version against this SLO. If it breaks it, the rollout stops before everyone gets the bad version. That's the layer that actually prevents the impact.
- **Why not just an SLO on `email` for everything?** It doesn't prevent anything on its own (an SLO counts failures that already happened), and it can't see most of these failures: when the container is killed mid-request, `email` never records a span. The `EOF` / `connection refused` errors exist only on `checkout`'s side. So the customer-impact SLO belongs to `checkout`, and `email`'s SLO measures its latency.

## Check in a rehearsal before using this live
Rehearsal on 2026-12-12 (UTC): release 02:47:05, first OOMKill 02:51:01, rollback 03:00:28. Confirmed: `email` reads the leak from `flagd-email-v2`; spans and logs carry `service.version`; the rollback restored 3.1.0 on the main flagd.
Still open:
1. **The image name gives it away:** the pod events show `ghcr.io/open-telemetry/demo:3.1.0-email` on the "3.2.0" pod. Either copy the same image to ECR as `email:3.2.0` and release that, or tell it as a configuration release.
2. That the pod label `app.kubernetes.io/version` shows in Infrastructure Explorer.
3. When the predictive alert's email arrives relative to the release.
4. **Rollout history numbering:** `rollout undo` doesn't go back to the old revision number. It re-uses that revision's settings under a new number, so the history reads `release email 3.2.0` then `rollback to 3.1.0` (the old revision number disappears).

Reference timings: release rehearsal 2026-12-12, first OOMKill about 4 min after the release. Earlier flag dry run (2026-12-10): first OOMKill at about +3 min, then one every 3–4 min; the predictive alert fired about 2 minutes before the first OOMKill.

## Appendix: commands

### Start the lab (after a night at 0 nodes)
```sh
aws eks update-nodegroup-config --region us-west-2 --cluster-name msm-tam-lab-cluster \
  --nodegroup-name msm-tam-lab-nodes --scaling-config minSize=2,maxSize=2,desiredSize=2
kubectl get pods -n demo -o wide   # check that pods are spread over both nodes
```
If most pods are on one node, restart the heavy ones one by one (`load-generator`, `kafka`, `agent`, `fraud-detection`, `frontend`, `accounting`, `chatbot`) with `kubectl -n demo rollout restart deploy/<name>`.

### Release email 3.2.0
From `eks-observability-lab/astronomy-shop/demo-release/`:
```sh
./release-email-v3.2.0.sh
```
It starts `flagd-email-v2` if it isn't running (manifest `flagd-email-v2.yaml`), rolls out `email` 3.2.0, waits for it and prints the rollout history.

### Roll back
```sh
kubectl -n demo rollout undo deploy/email
kubectl -n demo annotate deploy/email kubernetes.io/change-cause="rollback to 3.1.0" --overwrite
```

### Check which flagd and version email is using
```sh
kubectl -n demo get deploy email -o jsonpath='{range .spec.template.spec.containers[0].env[*]}{.name}={.value}{"\n"}{end}' \
  | grep -E 'FLAGD_HOST|OTEL_RESOURCE_ATTRIBUTES'
```

### Check the flag value (main flagd, or flagd-email-v2)
```sh
kubectl -n demo port-forward deploy/flagd 18016:8016 >/dev/null 2>&1 &   # or deploy/flagd-email-v2
sleep 6
curl -s -X POST http://127.0.0.1:18016/ofrep/v1/evaluate/flags/emailMemoryLeak \
  -H 'Content-Type: application/json' -d '{"context":{}}'; echo
kill %1
```
Main flagd should say `off`; `flagd-email-v2` always says `1000x`.

### Remove the demo's extra flagd (optional)
```sh
kubectl -n demo delete -f flagd-email-v2.yaml
```
Only after `email` is rolled back, or `email` will lose its flag server.

### A Helm upgrade resets everything
A `helm upgrade` of the shop puts `email` back on its chart settings (main flagd, 3.1.0) and leaves `flagd-email-v2` running. Nothing breaks; just release again for the next demo.

### Stop the lab
```sh
aws eks update-nodegroup-config --region us-west-2 --cluster-name msm-tam-lab-cluster \
  --nodegroup-name msm-tam-lab-nodes --scaling-config minSize=0,maxSize=2,desiredSize=0
```
