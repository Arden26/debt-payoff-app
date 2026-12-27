import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import { PageBoundary } from './components/ux/PageBoundary.jsx';
import { applyTheme } from './hooks/useTheme.js';
import './index.css';
import './styles/native.css';
import './styles/ux.css';
import { installNative } from './lib/native.js';
import { installCrashReports } from './lib/crashReport.js';
import { installScreenChecks, scanScreen, chipStuck } from './lib/screenCheck.js';
import { restoreRoute, startUpdateWatcher } from './lib/updates.js';

// Back where you were after an update reload, then (production only) watch for new builds:
// open apps pick up deploys by themselves (lib/updates.js, docs/RELEASES.md).
restoreRoute();
if (import.meta.env.PROD) startUpdateWatcher();

// Sync <html> and the browser chrome colour with the saved appearance.
applyTheme();

// Behave like an iPhone app: no zooming, keyboard-aware sheets, haptic taps (lib/native.js).
installNative();

// Crashes report themselves to the owner's feedback inbox (lib/crashReport.js).
installCrashReports();

// The app checks its own screens and logs what's wrong (lib/screenCheck.js, docs/SCREEN_BUGS.md).
// The browser tests run the same checks on every page.
window.__fosScan = scanScreen;
window.__fosChipStuck = chipStuck;
if (import.meta.env.PROD) installScreenChecks();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <PageBoundary root>
      <App />
    </PageBoundary>
  </React.StrictMode>
);
