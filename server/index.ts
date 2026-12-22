import { createAppServer } from './app';

const port = Number(process.env.PORT) || 3001;
const host = process.env.HOST || '0.0.0.0';

const { httpServer, game } = createAppServer();

httpServer.listen(port, host, () => {
  console.log(`\n  Auction 2025 server ready`);
  console.log(`  → http://localhost:${port}`);
  console.log(`  → Socket.IO + REST on the same port\n`);
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n${signal} received — closing auction rooms.`);
  game.dispose();
  httpServer.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2_500).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
