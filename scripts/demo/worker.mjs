// Pin the local rehearsal to synthetic data even if the developer uses live mode elsewhere.
process.env.AGENT_MODE = 'fixture';
process.env.WORKER_API_PORT = '18787';
await import('../../apps/worker/src/api.ts');
