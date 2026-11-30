const express = require('express');
const pino = require('pino');
const { trace, SpanStatusCode } = require('@opentelemetry/api');
const { products } = require('./data');

const log = pino({ level: 'info' });
const tracer = trace.getTracer('rum-demo-backend');
const app = express();
app.use(express.json());

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Run fn inside a named child span; errors mark the span as failed.
async function step(name, attrs, fn) {
  return tracer.startActiveSpan(name, { attributes: attrs }, async (span) => {
    try {
      return await fn(span);
    } catch (err) {
      span.recordException(err);
      span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
      throw err;
    } finally {
      span.end();
    }
  });
}

app.get('/api/products', (req, res) => {
  log.info({ count: products.length }, 'catalog: listed products');
  res.json(products);
});

app.get('/api/products/:sku', (req, res) => {
  const p = products.find((x) => x.sku === req.params.sku);
  if (!p) {
    log.warn({ sku: req.params.sku }, 'catalog: product not found');
    return res.status(404).json({ error: 'not found' });
  }
  log.info({ sku: p.sku }, 'catalog: product viewed');
  res.json(p);
});

app.get('/api/recommendations', async (req, res) => {
  const sku = String(req.query.sku || '');
  const picks = await step('recommendations.compute', { 'product.sku': sku }, async () => {
    await sleep(40 + Math.random() * 80);
    return products.filter((p) => p.sku !== sku).sort(() => Math.random() - 0.5).slice(0, 3);
  });
  log.info({ sku, recommended: picks.map((p) => p.sku) }, 'recommendations: returned %d products', picks.length);
  res.json(picks);
});

app.post('/api/checkout', async (req, res) => {
  const { items = [], user_id: userId, shipping = 'standard' } = req.body || {};
  const value = items.reduce((s, i) => s + (Number(i.price) || 0) * (Number(i.qty) || 0), 0);
  const orderId = 'ORD-' + Math.random().toString(36).slice(2, 8).toUpperCase();
  const span = trace.getActiveSpan();
  span?.setAttributes({ 'order.id': orderId, 'order.value': value, 'order.items': items.length, 'user.id': userId || '' });
  log.info({ order_id: orderId, user_id: userId, value, items: items.length }, 'checkout: started');

  try {
    await step('inventory.reserve', { 'order.id': orderId }, async () => {
      await sleep(30 + Math.random() * 50);
      log.info({ order_id: orderId }, 'inventory: reserved %d items', items.length);
    });

    await step('payment.charge', { 'order.id': orderId, 'payment.amount': value }, async (s) => {
      const roll = Math.random();
      if (roll < 0.1) {
        // ~10%: slow payment provider
        s.setAttribute('payment.slow', true);
        log.warn({ order_id: orderId }, 'payment: provider slow, waiting');
        await sleep(2000 + Math.random() * 1000);
      } else {
        await sleep(100 + Math.random() * 200);
      }
      if (roll > 0.9) {
        // ~10%: declined
        log.error({ order_id: orderId, user_id: userId, value }, 'payment: card declined by provider');
        const e = new Error('payment declined');
        e.status = 502;
        throw e;
      }
      log.info({ order_id: orderId, value }, 'payment: charged');
    });

    await step('order.confirm', { 'order.id': orderId, 'shipping.method': shipping }, async () => {
      await sleep(20 + Math.random() * 40);
    });

    log.info({ order_id: orderId, user_id: userId, value }, 'checkout: order confirmed');
    res.json({ order_id: orderId, value });
  } catch (err) {
    log.error({ order_id: orderId, err: err.message }, 'checkout: failed');
    res.status(err.status || 500).json({ error: err.message, order_id: orderId });
  }
});

app.get('/healthz', (req, res) => res.send('ok'));

const port = Number(process.env.PORT || 3001);
app.listen(port, () => log.info({ port }, 'rum-demo-backend listening'));
