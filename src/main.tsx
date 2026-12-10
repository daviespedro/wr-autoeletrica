import { createRoot } from 'react-dom/client';
import '@fontsource/barlow/400.css';
import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import '@fontsource/barlow/700.css';
import '@fontsource/chakra-petch/700.css';
import './styles.css';
import App from './App';

createRoot(document.getElementById('root')!).render(<App/>);
