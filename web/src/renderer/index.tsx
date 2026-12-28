import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.js';
import './index.css';
import { followThemeColor } from './utils/theme-color.js';

followThemeColor();

// Chromium marks clicked text fields :focus-visible so they can accept typing.
// Keep the ring hidden until keyboard input actually moves focus.
let pointerInput = false;
document.addEventListener(
  'pointerdown',
  () => {
    pointerInput = true;
    document.documentElement.setAttribute('data-pointer-focus', '');
  },
  { capture: true },
);
document.addEventListener(
  'keydown',
  (event) => {
    if (!event.altKey && !event.ctrlKey && !event.metaKey) {
      pointerInput = false;
    }
  },
  { capture: true },
);

document.addEventListener(
  'focusin',
  () => {
    document.documentElement.toggleAttribute('data-pointer-focus', pointerInput);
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
