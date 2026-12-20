import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles/index.css';
import { applyInitialTheme } from '../utils/theme';
import { SidePanelApp } from './SidePanelApp';

applyInitialTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SidePanelApp />
  </StrictMode>
);
