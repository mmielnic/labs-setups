import { users } from '../data';
import { action } from '../rum';

export default function Login({ onLogin }) {
  return (
    <div className="center">
      <div className="card">
        <h1>Orbit Supply</h1>
        <p className="muted">Pick a demo user. RUM tags the session with this user and plan.</p>
        {users.map((u) => (
          <button
            key={u.id}
            className="primary wide"
            onClick={() => onLogin(u)}
            {...action('login', { user_id: u.id, plan: u.plan })}
          >
            Sign in as {u.name} <span className="tag">{u.plan}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
