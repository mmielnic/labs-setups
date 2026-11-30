import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getProduct, getRecommendations } from '../api';
import { action, reportError } from '../rum';

export default function Product({ onAdd }) {
  const { sku } = useParams();
  const [p, setP] = useState(null);
  const [recs, setRecs] = useState([]);
  const [missing, setMissing] = useState(false);
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);

  useEffect(() => {
    setP(null);
    setAdded(false);
    setQty(1);
    getProduct(sku)
      .then(setP)
      .catch((err) => {
        setMissing(true);
        if (err.status !== 404) reportError(err, { where: 'product', sku });
      });
    // Second backend call: recommendations (its own trace with a recommendations.compute span).
    getRecommendations(sku)
      .then(setRecs)
      .catch((err) => reportError(err, { where: 'recommendations', sku }));
  }, [sku]);

  if (missing) {
    return (
      <div className="card">
        Product not found. <Link to="/">Back to catalog</Link>
      </div>
    );
  }
  if (!p) return <p className="muted">Loading…</p>;

  return (
    <>
      <div className="card">
        <Link to="/" {...action('back_to_catalog')}>← Catalog</Link>
        <h2>{p.name}</h2>
        <p className="muted">{p.blurb}</p>
        <p className="price">${p.price}</p>
        <label>
          Qty{' '}
          <select value={qty} onChange={(e) => setQty(Number(e.target.value))}>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <div className="row">
          <button
            className="primary"
            onClick={() => {
              onAdd(p, qty);
              setAdded(true);
            }}
            {...action('add_to_cart', { sku: p.sku, qty, value: p.price * qty })}
          >
            Add to cart
          </button>
          {added && (
            <Link to="/cart" {...action('go_to_cart_after_add', { sku: p.sku })}>
              Added. View cart →
            </Link>
          )}
        </div>
      </div>
      {recs.length > 0 && (
        <>
          <h3>You may also like</h3>
          <div className="grid">
            {recs.map((r) => (
              <Link
                key={r.sku}
                to={`/product/${r.sku}`}
                className="tile"
                {...action('click_recommendation', { from_sku: p.sku, to_sku: r.sku })}
              >
                <strong>{r.name}</strong>
                <span className="price">${r.price}</span>
              </Link>
            ))}
          </div>
        </>
      )}
    </>
  );
}
