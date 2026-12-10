import React from 'react';
import { createRoot } from 'react-dom/client';
import App, { loadPortal } from './App';
import './styles.css';

function Startup() {
  React.useLayoutEffect(() => {
    window.dispatchEvent(new Event('byob:mounted'));
    document.getElementById('startup-fallback')?.remove();
  }, []);
  return <App />;
}

const render = () => createRoot(document.getElementById('root')!).render(<React.StrictMode><Startup /></React.StrictMode>);
// Keep the startup screen until the host/member chunk is ready; a failed chunk goes to startup.js's retry.
if (location.pathname.startsWith('/v/')) render();
else loadPortal().then(render, () => window.dispatchEvent(new Event('vite:preloadError')));
