// `pnpm start`: serves the production build the way the Docker image does (standalone server.js).
import { startServer } from './lib/server.ts';

const port = Number(process.env.PORT ?? 3000);
const server = await startServer({ port, quiet: false });
console.log(`\nGalaxy Star production build: ${server.origin}  (Ctrl+C to stop)`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => void server.stop().then(() => process.exit(0)));
}
