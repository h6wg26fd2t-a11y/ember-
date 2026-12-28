import {createRoot} from 'react-dom/client';
import BusinessApp from './BusinessApp.tsx';
import './index.css';
import './business.css';

createRoot(document.getElementById('root')!).render(<BusinessApp />);
