import { Link } from 'react-router-dom';
import { action } from '../rum';

export default function Cart({ cart, onRemove }) {
  const total = cart.reduce((s, i) => s + i.price * i.qty, 0);

  if (cart.length === 0) {
    return (
      <div className="card">
        <h2>Your cart is empty</h2>
        <Link to="/" {...action('continue_shopping_empty_cart')}>Browse the catalog</Link>
      </div>
    );
  }

  return (
    <div className="card">
      <h2>Cart</h2>
      <table>
        <tbody>
          {cart.map((i) => (
            <tr key={i.sku}>
              <td>{i.name}</td>
              <td>× {i.qty}</td>
              <td>${i.price * i.qty}</td>
              <td>
                <button
                  className="link"
                  onClick={() => onRemove(i.sku)}
                  {...action('remove_from_cart', { sku: i.sku, qty: i.qty })}
                >
                  remove
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="price">Total ${total}</p>
      <div className="row">
        <Link to="/" {...action('continue_shopping')}>← Keep shopping</Link>
        <Link
          to="/checkout"
          className="button primary"
          {...action('begin_checkout', { items: cart.length, value: total })}
        >
          Checkout
        </Link>
      </div>
    </div>
  );
}
