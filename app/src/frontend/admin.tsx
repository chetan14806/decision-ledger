// Entry for the `admin` UI resource entry (manifest.yml). Owner: WP0. Keep it thin:
// the component lives in ./admin/App.tsx so it can be reused and tested.
import React from 'react';
import ForgeReconciler from '@forge/react';
import { App } from './admin/App';

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
