import { useState } from 'react';
import { Link, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { action, identify, newSession, trackStep, variant } from './rum';
import Login from './pages/Login';
import Catalog from './pages/Catalog';
import Product from './pages/Product';
import Cart from './pages/Cart';
import Checkout from './pages/Checkout';
import Done from './pages/Done';

export default function App() {
  const [user, setUser] = useState(null);
  const [cart, setCart] = useState([]); // [{ sku, name, price, qty }]
  const navigate = useNavigate();

  const login = (u) => {
    // Fresh session per login: one user per session, even if the tab resumed an older session.
    newSession();
    setUser(u);
    identify(u);
    trackStep('login', { plan: u.plan });
    navigate('/');
  };

  const logout = () => {
    trackStep('logout');
    newSession(); // next login starts its own RUM session
    setUser(null);
    setCart([]);
    navigate('/login');
  };

  const addToCart = (p, qty) => {
    setCart((c) => {
      const found = c.find((i) => i.sku === p.sku);
      if (found) return c.map((i) => (i.sku === p.sku ? { ...i, qty: i.qty + qty } : i));
      return [...c, { sku: p.sku, name: p.name, price: p.price, qty }];
    });
    trackStep('add_to_cart', { sku: p.sku, qty, value: p.price * qty });
  };

  const removeFromCart = (sku) => setCart((c) => c.filter((i) => i.sku !== sku));
  const count = cart.reduce((n, i) => n + i.qty, 0);

  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<Login onLogin={login} />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  return (
    <div className="shell">
      <header className="top">
        <Link to="/" className="brand" {...action('nav_home')}>Orbit Supply</Link>
        <nav>
          <span className="who">
            {user.name} · {user.plan} · variant {variant}
          </span>
          <Link to="/cart" {...action('nav_cart', { items: count })}>Cart ({count})</Link>
          <button className="link" onClick={logout} {...action('logout')}>Log out</button>
        </nav>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<Catalog />} />
          <Route path="/product/:sku" element={<Product onAdd={addToCart} />} />
          <Route path="/cart" element={<Cart cart={cart} onRemove={removeFromCart} />} />
          <Route path="/checkout" element={<Checkout cart={cart} user={user} onPaid={() => setCart([])} />} />
          <Route path="/done/:orderId" element={<Done />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}
