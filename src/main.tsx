import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import BusinessDashboard from './business/BusinessDashboard.tsx';
import './index.css';
import './green.css';

const isBusinessPreview = window.location.pathname.startsWith('/business-preview');
createRoot(document.getElementById('root')!).render(
  isBusinessPreview ? <BusinessDashboard /> : <App />
);
