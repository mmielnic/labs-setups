import { Link, useParams } from 'react-router-dom';
import { action } from '../rum';

export default function Done() {
  const { orderId } = useParams();
  return (
    <div className="card">
      <h2>Thanks! Order {orderId} is confirmed.</h2>
      <Link to="/" {...action('shop_again', { order_id: orderId })}>Shop again</Link>
    </div>
  );
}
