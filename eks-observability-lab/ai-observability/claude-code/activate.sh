#!/usr/bin/env bash
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

# Source this file (do NOT execute it) to export Claude Code telemetry env vars:
#   source activate.sh

# Source this file from bash or zsh:
#   source activate.sh
#
# Modified for the Coralogix AI observability lab.

# Resolve script location in Bash or zsh
if [ -n "${ZSH_VERSION:-}" ]; then
    CX_SCRIPT_DIR="$(dirname "${(%):-%x}")"
else
    CX_SCRIPT_DIR="$(dirname "${BASH_SOURCE[0]}")"
fi

CX_SCRIPT_DIR="$(cd "$CX_SCRIPT_DIR" && pwd)"

# Verify that the local environment file exists
if [ ! -f "$CX_SCRIPT_DIR/.env" ]; then
    echo "ERROR: .env file not found"
    return 1
fi

# Load local configuration
source "$CX_SCRIPT_DIR/.env"

# Validate API key
if [ -z "${CX_API_KEY:-}" ] || \
   [ "$CX_API_KEY" = "your-coralogix-private-key-here" ] || \
   [ "$CX_API_KEY" = "YOUR_SEND_YOUR_DATA_API_KEY" ]; then
    echo "ERROR: API key missing or placeholder"
    return 1
fi

# Enable native Claude Code telemetry
export CLAUDE_CODE_ENABLE_TELEMETRY=1

# Configure signal exporters
export OTEL_METRICS_EXPORTER=otlp
export OTEL_LOGS_EXPORTER=otlp
export OTEL_TRACES_EXPORTER=none

# OTLP transport configuration
export OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
export OTEL_EXPORTER_OTLP_ENDPOINT="${CX_OTLP_ENDPOINT}"

# Authentication
export OTEL_EXPORTER_OTLP_HEADERS="Authorization=Bearer ${CX_API_KEY},CX-Application-Name=${CX_APPLICATION_NAME},CX-Subsystem-Name=${CX_SUBSYSTEM_NAME}"

# Application, subsystem and dataset routing
export OTEL_RESOURCE_ATTRIBUTES="cx.application.name=${CX_APPLICATION_NAME},cx.subsystem.name=${CX_SUBSYSTEM_NAME},cx.integration.source.type=claude_code_agent"

# Metrics temporality
export OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE=delta

# Export intervals for lab validation (milliseconds)
export OTEL_METRIC_EXPORT_INTERVAL=10000
export OTEL_LOGS_EXPORT_INTERVAL=1000

# Privacy configuration
export OTEL_LOG_USER_PROMPTS=0
export OTEL_LOG_TOOL_DETAILS=0

# Defer enhanced telemetry
unset CLAUDE_CODE_ENHANCED_TELEMETRY_BETA

# Avoid retaining an unnecessary standalone API key variable
unset CX_API_KEY

# Display configuration without credentials
echo ""
echo "Claude Code -> Coralogix telemetry configured"
echo "Endpoint  : ${OTEL_EXPORTER_OTLP_ENDPOINT}"
echo "App       : ${CX_APPLICATION_NAME}"
echo "Subsystem : ${CX_SUBSYSTEM_NAME}"
echo "Metrics   : Enabled"
echo "Logs      : Enabled"
echo "Traces    : Disabled"
echo "Prompts   : Disabled"
echo ""
echo "Run 'claude' to start an instrumented session."
