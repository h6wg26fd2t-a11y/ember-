import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import WebsiteBuilder from './components/WebsiteBuilder.tsx';
import './index.css';

const isStudio = window.location.pathname.replace(/\/+$/, '') === '/studio';

createRoot(document.getElementById('root')!).render(
  isStudio ? <WebsiteBuilder /> : <App />,
);
