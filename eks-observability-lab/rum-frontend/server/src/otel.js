// Loaded with `node --require ./src/otel.js` so instrumentation is in place before express/pino load.
const { NodeSDK } = require('@opentelemetry/sdk-node');
const { getNodeAutoInstrumentations } = require('@opentelemetry/auto-instrumentations-node');
const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-grpc');
const { OTLPLogExporter } = require('@opentelemetry/exporter-logs-otlp-grpc');
const { BatchLogRecordProcessor } = require('@opentelemetry/sdk-logs');
const { resourceFromAttributes } = require('@opentelemetry/resources');

// Locally: kubectl -n coralogix port-forward svc/coralogix-opentelemetry-collector 4317:4317
// In EKS: http://coralogix-opentelemetry-collector.coralogix:4317
const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT || 'http://localhost:4317';

const sdk = new NodeSDK({
  resource: resourceFromAttributes({
    'service.name': process.env.OTEL_SERVICE_NAME || 'rum-demo-backend',
    'service.version': '1.0.0',
    'deployment.environment.name': process.env.DEPLOY_ENV || 'aws-eks-lab',
    'cx.application.name': 'rum-analytics-demo',
    'cx.subsystem.name': 'rum-demo-backend',
  }),
  traceExporter: new OTLPTraceExporter({ url: endpoint }),
  // sdk-logs 0.2xx takes an options object ({ exporter }), not the exporter itself.
  logRecordProcessors: [new BatchLogRecordProcessor({ exporter: new OTLPLogExporter({ url: endpoint }) })],
  instrumentations: [
    getNodeAutoInstrumentations({
      // pino: adds trace_id/span_id to each log line and sends it over OTLP logs.
      '@opentelemetry/instrumentation-fs': { enabled: false },
      '@opentelemetry/instrumentation-dns': { enabled: false },
      '@opentelemetry/instrumentation-net': { enabled: false },
    }),
  ],
});

sdk.start();

const shutdown = () => sdk.shutdown().finally(() => process.exit(0));
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
