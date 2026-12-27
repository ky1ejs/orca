import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.js';
import './index.css';
import { followThemeColor } from './utils/theme-color.js';

followThemeColor();

// Chromium marks clicked text fields :focus-visible so they can accept typing.
// Remember pointer input before the default focus action runs.
document.addEventListener(
  'pointerdown',
  () => {
    document.documentElement.setAttribute('data-pointer-focus', '');
  },
  { capture: true },
);
document.addEventListener(
  'keydown',
  (event) => {
    if (!event.altKey && !event.ctrlKey && !event.metaKey) {
      document.documentElement.removeAttribute('data-pointer-focus');
    }
  },
  { capture: true },
);

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
