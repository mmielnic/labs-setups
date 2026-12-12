#!/usr/bin/env bash
# "Release" email v3.2.0: a real rollout (new ReplicaSet, new revision) whose
# pods read their flags from flagd-email-v2, where emailMemoryLeak is 1000x.
# Roll back with:  kubectl -n demo rollout undo deploy/email
set -euo pipefail
NS=demo
VERSION=3.2.0
DIR="$(cd "$(dirname "$0")" && pwd)"

# 1. Make sure the second flagd is running (safe to repeat).
kubectl -n "$NS" apply -f "$DIR/flagd-email-v2.yaml"
kubectl -n "$NS" rollout status deploy/flagd-email-v2 --timeout=120s

# 2. Current OTEL_RESOURCE_ATTRIBUTES, with service.version replaced.
CUR=$(kubectl -n "$NS" get deploy email \
  -o jsonpath='{.spec.template.spec.containers[?(@.name=="email")].env[?(@.name=="OTEL_RESOURCE_ATTRIBUTES")].value}')
if [[ "$CUR" == *service.version=* ]]; then
  ATTRS=$(sed -E "s/service\.version=[^,]*/service.version=${VERSION}/" <<<"$CUR")
else
  ATTRS="service.version=${VERSION}${CUR:+,$CUR}"
fi

# 3. Roll out the new version. The change-cause annotation is what
#    `kubectl rollout history` shows.
kubectl -n "$NS" patch deploy email --type strategic -p "$(cat <<JSON
{
  "metadata": {"annotations": {"kubernetes.io/change-cause": "release email ${VERSION}"}},
  "spec": {"template": {
    "metadata": {"labels": {"app.kubernetes.io/version": "${VERSION}"}},
    "spec": {"containers": [{"name": "email", "env": [
      {"name": "FLAGD_HOST", "value": "flagd-email-v2"},
      {"name": "OTEL_RESOURCE_ATTRIBUTES", "value": "${ATTRS}"}
    ]}]}
  }}
}
JSON
)"
kubectl -n "$NS" rollout status deploy/email --timeout=180s
kubectl -n "$NS" rollout history deploy/email
echo "email ${VERSION} released at $(date -u +%H:%M:%S) UTC"
