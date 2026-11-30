import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { initRum } from './rum';
import App from './App';
import './styles.css';

// Start RUM before React renders so the first page load and early errors are captured.
initRum();

createRoot(document.getElementById('root')).render(
  // No StrictMode: it runs effects twice in dev, which would double every API call in RUM.
  <BrowserRouter>
    <App />
  </BrowserRouter>
);
