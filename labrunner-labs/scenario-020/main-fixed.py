#!/usr/bin/env python3
"""Scenario 020: provision parsing + alert, then emit buffered ERROR bursts (shipper delay simulation)."""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

PARSING_GROUP_NAME = "scenario-020 delayed log alert training"
OTEL_RULE_GROUP_NAME = "k8s Opentelemetry parsing"
ALERT_NAME = "training-scenario-020-error-burst"
ALERT_DESCRIPTION = "Scenario 020: more than 50 ERROR logs in 5 minutes (API minimum window)"
SCENARIO_ID = "020"

KEY = "".join((os.environ.get("CORALOGIX_PERSONAL_KEY") or "").split())
DOMAIN = os.environ.get("CORALOGIX_DOMAIN", "").strip()
_UA_DEFAULT = "curl/8.7.1"
HTTP_USER_AGENT = (os.environ.get("CORALOGIX_HTTP_USER_AGENT") or "").strip() or _UA_DEFAULT
PARSING_MODE = (os.environ.get("PARSING_MODE") or "timestamp_override").strip().lower()
ALERT_LUCENE_QUERY = (os.environ.get("ALERT_LUCENE_QUERY") or "scenario_id:020").strip()

# v5 Alerts API has no 2-minute window; smallest is 5 minutes (see Coralogix LogsTimeWindowValue).
ALERT_WINDOW_MINUTES_MAP = {
    2: "LOGS_TIME_WINDOW_VALUE_MINUTES_5_OR_UNSPECIFIED",
    5: "LOGS_TIME_WINDOW_VALUE_MINUTES_5_OR_UNSPECIFIED",
    10: "LOGS_TIME_WINDOW_VALUE_MINUTES_10",
    15: "LOGS_TIME_WINDOW_VALUE_MINUTES_15",
    20: "LOGS_TIME_WINDOW_VALUE_MINUTES_20",
    30: "LOGS_TIME_WINDOW_VALUE_MINUTES_30",
}


def _int_env(name: str, default: int, minimum: int = 1) -> int:
    try:
        v = int(str(os.environ.get(name, str(default))).strip())
    except (TypeError, ValueError):
        v = default
    return max(v, minimum)


SHIP_BATCH_SECONDS = _int_env("SHIP_BATCH_SECONDS", 420, 1)
ERROR_BURST_COUNT = _int_env("ERROR_BURST_COUNT", 60, 1)
BURST_SPAN_SECONDS = _int_env("BURST_SPAN_SECONDS", 45, 1)
CYCLE_PAUSE_SECONDS = _int_env("CYCLE_PAUSE_SECONDS", 60, 0)
ALERT_WINDOW_MINUTES = _int_env("ALERT_WINDOW_MINUTES", 5, 1)
ALERT_THRESHOLD = _int_env("ALERT_THRESHOLD", 50, 1)


def coralogix_api_base_url(domain_raw: str) -> str:
    d = domain_raw.strip()
    if not d:
        return ""
    low = d.lower()
    for prefix in ("https://", "http://"):
        if low.startswith(prefix):
            d = d[len(prefix) :]
            low = d.lower()
    d = d.split("/")[0].strip()
    if not d:
        return ""
    if d.lower().startswith("api."):
        return f"https://{d}"
    return f"https://api.{d}"


API_BASE = coralogix_api_base_url(DOMAIN)
MGMT_OPENAPI_LATEST = f"{API_BASE}/mgmt/openapi/latest" if API_BASE else ""
MGMT_OPENAPI_5 = f"{API_BASE}/mgmt/openapi/5" if API_BASE else ""
RULE_GROUPS_URL = f"{MGMT_OPENAPI_LATEST}/parsing-rules/rule-groups/v1" if MGMT_OPENAPI_LATEST else ""
ALERTS_URL = f"{MGMT_OPENAPI_5}/alerts/alerts/v3" if MGMT_OPENAPI_5 else ""


def ingest_dims() -> Tuple[str, str]:
    app = (os.environ.get("CX_INGEST_APPLICATION_NAME") or "").strip()
    sub = (os.environ.get("CX_INGEST_SUBSYSTEM_NAME") or "").strip()
    return app, sub


def emit(level: str, message: str, **extra: Any) -> None:
    app, sub = ingest_dims()
    rec: Dict[str, Any] = {
        "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z",
        "level": level.upper(),
        "message": message,
        "component": "scenario-020",
        "scenario_id": SCENARIO_ID,
        "applicationName": app,
        "subsystemName": sub,
        **extra,
    }
    print(json.dumps(rec, ensure_ascii=False), flush=True)


def _auth_headers(method: str, body: Optional[Any]) -> Dict[str, str]:
    h: Dict[str, str] = {
        "Authorization": f"Bearer {KEY}",
        "User-Agent": HTTP_USER_AGENT,
    }
    if body is not None or method.upper() in ("POST", "PUT", "PATCH"):
        h["Content-Type"] = "application/json"
    return h


def http_json_or_fail(method: str, url: str, body: Optional[Any] = None) -> Any:
    data = None
    headers = _auth_headers(method, body)
    if body is not None:
        data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            raw = resp.read().decode("utf-8")
            if not raw.strip():
                return None
            return json.loads(raw)
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {e.code} {method} {url}: {detail[:4000]}") from e


def _http_error_hint(err_text: str) -> str:
    if "403" in err_text or "1010" in err_text:
        return "Use a Personal API key with the required preset (Parsing rules or Alerts)."
    if "400" in err_text:
        return "Request body rejected (check enum values and field names in the error text)."
    return ""


def _rule_sets_from_response(raw: Any) -> list:
    if raw is None:
        return []
    if isinstance(raw, dict):
        for key in ("ruleGroups", "companyRulesData", "data", "items", "ruleSets"):
            v = raw.get(key)
            if isinstance(v, list):
                return v
    if isinstance(raw, list):
        return raw
    return []


def rule_group_order_after_otel(groups: List[Any]) -> int:
    orders: List[int] = []
    otel_order: Optional[int] = None
    for g in groups:
        if not isinstance(g, dict):
            continue
        o = g.get("order")
        if isinstance(o, (int, float)):
            io = int(o)
            orders.append(io)
            if g.get("name") == OTEL_RULE_GROUP_NAME:
                otel_order = io
    mx = max(orders) if orders else 0
    floor = max(mx, otel_order if otel_order is not None else 0)
    return floor + 1


def _severity_extract_subgroup(order: int) -> Dict[str, Any]:
    return {
        "order": order,
        "enabled": True,
        "rules": [
            {
                "name": "JSON extract level to severity",
                "description": "Map JSON level field to Coralogix severity for alert filters",
                "enabled": True,
                "order": 1,
                "sourceField": "text.level",
                "parameters": {
                    "jsonExtractParameters": {
                        "destinationFieldType": "DESTINATION_FIELD_SEVERITY",
                        "rule": "level",
                    }
                },
            }
        ],
    }


def _timestamp_extract_subgroup(order: int) -> Dict[str, Any]:
    return {
        "order": order,
        "enabled": True,
        "rules": [
            {
                "name": "Timestamp extract from log body",
                "description": "Override Coralogix timestamp with JSON timestamp field (training misconfig)",
                "enabled": True,
                "order": 1,
                "sourceField": "text.timestamp",
                "parameters": {
                    "extractTimestampParameters": {
                        "format": "%Y-%m-%dT%H:%M:%S.%fZ",
                        "standard": "FORMAT_STANDARD_STRFTIME_OR_UNSPECIFIED",
                    }
                },
            }
        ],
    }


def _event_timestamp_subgroup(order: int) -> Dict[str, Any]:
    return {
        "order": order,
        "enabled": True,
        "rules": [
            {
                "name": "Copy timestamp to event_timestamp",
                "description": "Preserve original event time without overriding system timestamp",
                "enabled": True,
                "order": 1,
                "sourceField": "text.timestamp",
                "parameters": {
                    "extractParameters": {
                        "rule": "(?P<event_timestamp>.*)",
                    }
                },
            }
        ],
    }


def parsing_rule_subgroups() -> List[Dict[str, Any]]:
    subgroups = [_severity_extract_subgroup(1)]
    if PARSING_MODE == "timestamp_override":
        subgroups.append(_timestamp_extract_subgroup(2))
    elif PARSING_MODE == "event_field":
        subgroups.append(_event_timestamp_subgroup(2))
    elif PARSING_MODE == "ingestion":
        pass
    else:
        emit("WARNING", "Unknown PARSING_MODE; using timestamp_override", parsing_mode=PARSING_MODE)
        subgroups.append(_timestamp_extract_subgroup(2))
    return subgroups


def ensure_parsing_rule_group() -> None:
    app, sub = ingest_dims()
    if not app or not sub:
        emit(
            "ERROR",
            "Set CX_INGEST_APPLICATION_NAME and CX_INGEST_SUBSYSTEM_NAME to match OTel ingest dimensions",
        )
        sys.exit(1)
    if not KEY or not DOMAIN:
        emit("ERROR", "CORALOGIX_PERSONAL_KEY and CORALOGIX_DOMAIN are required")
        sys.exit(1)
    if not RULE_GROUPS_URL:
        emit("ERROR", "Could not derive rule groups URL from CORALOGIX_DOMAIN")
        sys.exit(1)

    try:
        existing_raw = http_json_or_fail("GET", RULE_GROUPS_URL)
    except Exception as e:
        emit("ERROR", "Parsing rules GET failed", error=str(e)[:2000])
        sys.exit(1)

    groups = _rule_sets_from_response(existing_raw)
    for g in groups:
        if isinstance(g, dict) and g.get("name") == PARSING_GROUP_NAME:
            emit(
                "INFO",
                "Parsing rule group already exists; skipping create",
                group_name=PARSING_GROUP_NAME,
                parsing_mode=PARSING_MODE,
                hint="Delete the group in Coralogix UI or remove this scenario via the training CLI before changing PARSING_MODE",
            )
            return

    next_order = rule_group_order_after_otel(groups)
    create_body = {
        "name": PARSING_GROUP_NAME,
        "description": "Scenario 020: severity mapping + optional timestamp extract for delayed-log-alert training",
        "enabled": True,
        "order": next_order,
        "ruleMatchers": [
            {"applicationName": {"value": app}},
            {"subsystemName": {"value": sub}},
        ],
        "ruleSubgroups": parsing_rule_subgroups(),
    }

    try:
        http_json_or_fail("POST", RULE_GROUPS_URL, create_body)
    except RuntimeError as e:
        et = str(e)
        hint = _http_error_hint(et)
        emit(
            "ERROR",
            "Rule group POST failed"
            + (f" ({hint})" if hint else ""),
            error=et[:2000],
        )
        sys.exit(1)

    emit(
        "INFO",
        "Parsing rule group created",
        group_name=PARSING_GROUP_NAME,
        rule_group_order=next_order,
        parsing_mode=PARSING_MODE,
    )


def _alert_defs_from_response(raw: Any) -> List[Dict[str, Any]]:
    if isinstance(raw, dict):
        for key in ("alertDefs", "alert_defs", "data", "items"):
            v = raw.get(key)
            if isinstance(v, list):
                return [x for x in v if isinstance(x, dict)]
    if isinstance(raw, list):
        return [x for x in raw if isinstance(x, dict)]
    return []


def _alert_name(item: Dict[str, Any]) -> Optional[str]:
    props = item.get("alertDefProperties")
    if isinstance(props, dict):
        n = props.get("name")
        if isinstance(n, str):
            return n
    n = item.get("name")
    return n if isinstance(n, str) else None


def alert_time_window_enum() -> str:
    if ALERT_WINDOW_MINUTES == 2:
        emit(
            "WARNING",
            "ALERT_WINDOW_MINUTES=2 is not supported by the Alerts API; using 5-minute window",
            requested_minutes=2,
        )
    return ALERT_WINDOW_MINUTES_MAP.get(
        ALERT_WINDOW_MINUTES,
        "LOGS_TIME_WINDOW_VALUE_MINUTES_5_OR_UNSPECIFIED",
    )


def alert_create_body(app: str, sub: str) -> Dict[str, Any]:
    return {
        "alertDefProperties": {
            "name": ALERT_NAME,
            "description": ALERT_DESCRIPTION,
            "enabled": True,
            "type": "ALERT_DEF_TYPE_LOGS_THRESHOLD",
            "logsThreshold": {
                "logsFilter": {
                    "simpleFilter": {
                        "luceneQuery": ALERT_LUCENE_QUERY,
                        "labelFilters": {
                            "subsystemName": [
                                {
                                    "operation": "LOG_FILTER_OPERATION_TYPE_IS_OR_UNSPECIFIED",
                                    "value": sub,
                                }
                            ],
                            "severities": ["LOG_SEVERITY_ERROR"],
                        },
                    }
                },
                "rules": [
                    {
                        "condition": {
                            "conditionType": "LOGS_THRESHOLD_CONDITION_TYPE_MORE_THAN_OR_UNSPECIFIED",
                            "threshold": ALERT_THRESHOLD,
                            "timeWindow": {
                                "logsTimeWindowSpecificValue": alert_time_window_enum(),
                            },
                        },
                        "override": {
                            "priority": "ALERT_DEF_PRIORITY_P5_OR_UNSPECIFIED",
                        },
                    }
                ],
            },
        }
    }


def ensure_alert() -> None:
    app, sub = ingest_dims()
    if not KEY or not DOMAIN:
        emit("ERROR", "CORALOGIX_PERSONAL_KEY and CORALOGIX_DOMAIN are required to create the alert")
        sys.exit(1)
    if not ALERTS_URL:
        emit("ERROR", "Could not derive alerts URL from CORALOGIX_DOMAIN")
        sys.exit(1)

    window_enum = alert_time_window_enum()
    emit(
        "INFO",
        "Alert sync starting",
        alert_name=ALERT_NAME,
        threshold=ALERT_THRESHOLD,
        window_minutes=ALERT_WINDOW_MINUTES,
        logs_time_window_enum=window_enum,
        lucene_query=ALERT_LUCENE_QUERY,
    )

    try:
        existing = http_json_or_fail("GET", ALERTS_URL)
    except Exception as e:
        emit("ERROR", "GET /alerts/alerts/v3 failed", error=str(e)[:2000])
        sys.exit(1)

    for item in _alert_defs_from_response(existing):
        if _alert_name(item) == ALERT_NAME:
            emit(
                "INFO",
                "Alert already exists; skipping create",
                alert_name=ALERT_NAME,
                alert_id=item.get("id"),
                hint="Delete the alert in Coralogix UI before changing ALERT_WINDOW_MINUTES or threshold",
            )
            return

    try:
        created = http_json_or_fail("POST", ALERTS_URL, alert_create_body(app, sub))
    except RuntimeError as e:
        et = str(e)
        hint = _http_error_hint(et)
        emit(
            "ERROR",
            "POST /alerts/alerts/v3 failed" + (f" ({hint})" if hint else ""),
            error=et[:2000],
        )
        sys.exit(1)

    new_id: Optional[str] = None
    if isinstance(created, dict):
        ad = created.get("alertDef")
        if isinstance(ad, dict) and isinstance(ad.get("id"), str):
            new_id = ad.get("id")
    emit("INFO", "Alert created", alert_name=ALERT_NAME, alert_id=new_id)


def utc_now_log_timestamp() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def make_error_record(app: str, sub: str, burst_id: str, message: str) -> Dict[str, Any]:
    return {
        "timestamp": utc_now_log_timestamp(),
        "level": "ERROR",
        "severity": 5,
        "severityText": "error",
        "applicationName": app,
        "subsystemName": sub,
        "scenario_id": SCENARIO_ID,
        "burst_id": burst_id,
        "message": message,
    }


def run_log_pipeline() -> None:
    app, sub = ingest_dims()
    emit(
        "INFO",
        "Log pipeline starting",
        ship_batch_seconds=SHIP_BATCH_SECONDS,
        error_burst_count=ERROR_BURST_COUNT,
        burst_span_seconds=BURST_SPAN_SECONDS,
        cycle_pause_seconds=CYCLE_PAUSE_SECONDS,
    )

    cycle = 0
    while True:
        cycle += 1
        burst_id = str(uuid.uuid4())
        event_time_start = utc_now_log_timestamp()
        batch: List[Dict[str, Any]] = []
        interval = BURST_SPAN_SECONDS / float(ERROR_BURST_COUNT)

        emit(
            "INFO",
            "Burst generation started",
            cycle=cycle,
            burst_id=burst_id,
            event_time_start=event_time_start,
            queued_target=ERROR_BURST_COUNT,
        )

        for i in range(ERROR_BURST_COUNT):
            batch.append(
                make_error_record(
                    app,
                    sub,
                    burst_id,
                    f"simulated payment failure burst={burst_id} seq={i + 1}",
                )
            )
            if i < ERROR_BURST_COUNT - 1:
                time.sleep(interval)

        emit(
            "INFO",
            "Burst queued; simulating shipper batch delay",
            burst_id=burst_id,
            queued=len(batch),
            ship_delay_seconds=SHIP_BATCH_SECONDS,
            first_event_timestamp=batch[0]["timestamp"] if batch else None,
            last_event_timestamp=batch[-1]["timestamp"] if batch else None,
        )
        time.sleep(float(SHIP_BATCH_SECONDS))

        for rec in batch:
            print(json.dumps(rec, ensure_ascii=False), flush=True)

        emit(
            "INFO",
            "Burst flushed to stdout",
            burst_id=burst_id,
            flushed=len(batch),
            ship_delay_seconds=SHIP_BATCH_SECONDS,
        )

        if CYCLE_PAUSE_SECONDS > 0:
            time.sleep(float(CYCLE_PAUSE_SECONDS))


def main() -> None:
    emit(
        "INFO",
        "Scenario 020 bootstrap",
        parsing_mode=PARSING_MODE,
        ship_batch_seconds=SHIP_BATCH_SECONDS,
    )
    ensure_parsing_rule_group()
    ensure_alert()
    run_log_pipeline()


if __name__ == "__main__":
    main()
