// Entry for the `register` UI resource entry (manifest.yml). Owner: WP0. Keep it thin:
// the component lives in ./register/App.tsx so it can be reused and tested.
import React from 'react';
import ForgeReconciler from '@forge/react';
import { App } from './register/App';

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
