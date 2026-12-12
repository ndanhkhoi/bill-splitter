#!/usr/bin/env node
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createChiaBillServer } from './server.js';

serveStdio(() => createChiaBillServer(), {
  onerror: (error) => console.error('[chia-bill]', error),
});
