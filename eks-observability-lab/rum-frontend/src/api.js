// Calls to rum-demo-backend. Each one is a RUM network request carrying a traceparent header,
// so in Coralogix it links to the backend trace and that trace's logs.
async function request(path, options) {
  const res = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options && options.headers) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}

export const getProducts = () => request('/api/products');
export const getProduct = (sku) => request(`/api/products/${encodeURIComponent(sku)}`);
export const getRecommendations = (sku) => request(`/api/recommendations?sku=${encodeURIComponent(sku)}`);
export const checkout = (payload) => request('/api/checkout', { method: 'POST', body: JSON.stringify(payload) });
