import './lib/polyfills.ts';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { installAndroidApiBridge } from './lib/androidEngine.ts';
import { applyPerfModeAttribute, loadPerfMode } from './lib/desktop.ts';
import './index.css';

installAndroidApiBridge();
applyPerfModeAttribute(loadPerfMode());

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary scope="app">
    <App />
  </ErrorBoundary>
);
