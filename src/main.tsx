import {useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

function Bootstrap() {
  useEffect(() => {
    // The crawlable HTML fallback stays available until the application is mounted.
    document.getElementById('ember-index-content')?.remove();
  }, []);

  return <App />;
}

createRoot(document.getElementById('root')!).render(<Bootstrap />);
