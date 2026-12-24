import React, { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import './app/globals.css';

const pages = {
  '/': lazy(() => import('./app/page')),
  '/analyzer': lazy(() => import('./app/analyzer/page')),
  '/converter': lazy(() => import('./app/converter/page')),
  '/history': lazy(() => import('./app/history/page')),
  '/settings': lazy(() => import('./app/settings/page')),
};
const Page = pages[window.location.pathname.replace(/\/$/, '') || '/'] || pages['/'];
createRoot(document.getElementById('root')).render(
  <Suspense fallback={<main className="page-shell"><p>Loading…</p></main>}><Page /></Suspense>
);
