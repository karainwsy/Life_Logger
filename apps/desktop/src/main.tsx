import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { readTheme } from './theme';
import './styles.css';

const initialTheme = readTheme();
document.documentElement.dataset.theme = initialTheme;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App initialTheme={initialTheme} />
  </React.StrictMode>
);
