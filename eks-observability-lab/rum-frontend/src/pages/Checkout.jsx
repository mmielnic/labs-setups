import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { checkout } from '../api';
import {
  action,
  endCheckoutTimer,
  reportError,
  sendMeasurement,
  startCheckoutTimer,
  trackStep,
} from '../rum';

export default function Checkout({ cart, user, onPaid }) {
  const navigate = useNavigate();
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState(null);
  const [shipping, setShipping] = useState('standard');
  const total = cart.reduce((s, i) => s + i.price * i.qty, 0);
  const started = useRef(false);

  // Time from opening checkout to a completed purchase.
  useEffect(() => {
    if (cart.length && !started.current) {
      started.current = true;
      startCheckoutTimer({ items: String(cart.length) });
      trackStep('begin_checkout', { items: cart.length, value: total });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!cart.length && !paying) return <Navigate to="/cart" replace />;

  const pay = async (e) => {
    e.preventDefault();
    setPaying(true);
    setError(null);
    try {
      // Backend runs inventory.reserve -> payment.charge -> order.confirm in one trace.
      const { order_id: orderId } = await checkout({ items: cart, user_id: user.id, shipping });
      endCheckoutTimer();
      sendMeasurement('order_value', total);
      trackStep('purchase', { order_id: orderId, value: total, items: cart.length, shipping });
      onPaid();
      navigate(`/done/${orderId}`);
    } catch (err) {
      // ~10% of payments are declined by the backend: shows up as a RUM error + a failed trace.
      trackStep('purchase_failed', { value: total, status: err.status, order_id: err.body?.order_id });
      reportError(err, { where: 'checkout', order_id: err.body?.order_id, status: err.status });
      setError(err.message);
      setPaying(false);
    }
  };

  return (
    <form className="card" onSubmit={pay} data-cx-action-name="checkout_form">
      <h2>Checkout · ${total}</h2>
      <label>
        Shipping
        <select value={shipping} onChange={(e) => setShipping(e.target.value)}>
          <option value="standard">Standard (free)</option>
          <option value="express">Express</option>
        </select>
      </label>
      <label>
        Card number
        <input className="cx-mask" defaultValue="4242 4242 4242 4242" autoComplete="off" />
      </label>
      <label>
        CVC
        <input className="cx-mask" type="password" defaultValue="123" autoComplete="off" />
      </label>
      {error && <p className="error">Payment failed: {error}. Try again.</p>}
      <button
        className="primary"
        type="submit"
        disabled={paying}
        {...action(error ? 'retry_order' : 'place_order', { value: total, items: cart.length, shipping })}
      >
        {paying ? 'Processing…' : error ? 'Try again' : 'Place order'}
      </button>
    </form>
  );
}
