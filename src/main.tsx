import {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import business from '../business-demo/index.html?raw';
import './index.css';

// EMBER Business (demonstração) abre em #business. A app fica montada por baixo.
function Root() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  const open = hash === '#business';

  return (
    <>
      <App />
      {open && (
        <iframe
          title="EMBER Business"
          srcDoc={business}
          sandbox="allow-scripts"
          style={{position: 'fixed', inset: 0, width: '100%', height: '100%', border: 0, zIndex: 9998, background: '#000'}}
        />
      )}
      <a
        href={open ? '#' : '#business'}
        style={{position: 'fixed', right: 0, top: '50%', zIndex: 9999, padding: '12px 8px', writingMode: 'vertical-rl', borderRadius: '12px 0 0 12px', background: '#0b6b4a', color: '#fff', font: '600 12px sans-serif', textDecoration: 'none'}}
      >
        {open ? 'Voltar ao EMBER' : 'Business'}
      </a>
    </>
  );
}

createRoot(document.getElementById('root')!).render(<Root />);
