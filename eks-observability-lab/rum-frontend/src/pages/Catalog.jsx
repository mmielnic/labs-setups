import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getProducts } from '../api';
import { action, reportError } from '../rum';

export default function Catalog() {
  const [products, setProducts] = useState(null);
  const [failed, setFailed] = useState(false);
  const [cat, setCat] = useState('all');

  useEffect(() => {
    getProducts()
      .then(setProducts)
      .catch((err) => {
        setFailed(true);
        reportError(err, { where: 'catalog' });
      });
  }, []);

  if (failed) return <div className="card">Could not load the catalog. Is the backend running?</div>;
  if (!products) return <p className="muted">Loading catalog…</p>;

  const categories = ['all', ...new Set(products.map((p) => p.category))];
  const shown = cat === 'all' ? products : products.filter((p) => p.category === cat);

  return (
    <>
      <h2>Catalog</h2>
      <div className="filters">
        {categories.map((c) => (
          <button
            key={c}
            className={c === cat ? 'chip on' : 'chip'}
            onClick={() => setCat(c)}
            {...action('filter_category', { category: c })}
          >
            {c}
          </button>
        ))}
      </div>
      <div className="grid">
        {shown.map((p) => (
          <Link
            key={p.sku}
            to={`/product/${p.sku}`}
            className="tile"
            {...action('view_product', { sku: p.sku, category: p.category, price: p.price })}
          >
            <strong>{p.name}</strong>
            <span className="muted">{p.blurb}</span>
            <span className="price">${p.price}</span>
          </Link>
        ))}
      </div>
    </>
  );
}
