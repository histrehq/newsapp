import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';
import { app } from './lib/state.svelte';

mount(App, { target: document.getElementById('app') as HTMLElement });

// For tools/ctl.mjs: the page's own state, readable from the DevTools protocol.
(window as unknown as { __app: typeof app }).__app = app;
