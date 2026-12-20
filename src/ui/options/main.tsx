import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles/index.css';
import { applyInitialTheme } from '../utils/theme';
import { OptionsApp } from './OptionsApp';

applyInitialTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <OptionsApp />
  </StrictMode>
);
