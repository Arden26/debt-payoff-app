import React from 'react';
import ReactDOM from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.jsx';
import { PageBoundary } from './components/ux/PageBoundary.jsx';
import { applyTheme } from './hooks/useTheme.js';
import './index.css';
import './styles/native.css';
import './styles/ux.css';
import { installNative } from './lib/native.js';

// The service worker serves the cached app shell first, so a new deploy would otherwise only
// appear on the *second* load — and an installed PWA can stay resumed for days. With
// registerType 'autoUpdate' this reloads the page once the new worker takes control; checking on
// every return to the foreground makes that happen promptly.
registerSW({
  immediate: true,
  onRegisteredSW(_url, registration) {
    if (!registration) return;
    const check = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) registration.update().catch(() => {});
    };
    document.addEventListener('visibilitychange', check);
    setInterval(check, 60 * 60 * 1000);
  },
});

// Sync <html> and the browser chrome colour with the saved appearance.
applyTheme();

// Behave like an iPhone app: no zooming, keyboard-aware sheets, haptic taps (lib/native.js).
installNative();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <PageBoundary>
      <App />
    </PageBoundary>
  </React.StrictMode>
);
