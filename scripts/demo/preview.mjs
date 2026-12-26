import { mkdirSync, writeFileSync, accessSync } from 'node:fs';
import { preview } from 'vite';
import { makeTextPdf } from '../../apps/worker/src/extraction/pdf-text.ts';

accessSync('apps/web/dist/index.html');
mkdirSync('demo-files', { recursive: true });
for (const [name, serial] of [['conflict', 'FL-004821'], ['no-match', 'FL-999999'], ['incomplete', null]]) {
  const bytes = makeTextPdf([
    'LOANWICK DEMO - SYNTHETIC DOCUMENT',
    'Business name: Redwood Warehouse Services',
    'Requested loan amount: USD 180,000.00',
    'Currency: USD',
    'Equipment description: Warehouse forklift',
    ...(serial ? ['Equipment serial number: ' + serial] : []),
    'Redwood Warehouse Services claims sole and exclusive ownership of the listed equipment.',
  ]);
  writeFileSync('demo-files/' + name + '.pdf', bytes);
}

// Serve only the built fixture frontend. The worker owns both API routes.
await preview({
  configFile: false, root: 'apps/web', logLevel: 'silent',
  preview: {
    host: '127.0.0.1', port: 5188, strictPort: true,
    proxy: { '^/api/(health|investigate)$': 'http://127.0.0.1:18787' },
  },
});
console.log('Open http://127.0.0.1:5188/verify and use the synthetic PDFs in demo-files/.');
