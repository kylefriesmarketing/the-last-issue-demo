# Vendored libraries

- pixi.min.mjs — PixiJS v8.19.0 (MIT), copied from node_modules/pixi.js/dist/pixi.min.mjs.

Vendored on purpose: the importmap in index.html points here, not at a CDN.
ES modules will not load from file://, so serve over http (npm run serve).
