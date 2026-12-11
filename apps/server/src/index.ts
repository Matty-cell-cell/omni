import { loadConfig } from './config';
import { buildApp } from './app';
import { migrate } from './db/migrate';
import { startJobs } from './jobs';

const config = loadConfig();
const { app, ctx } = await buildApp(config);

await migrate(ctx.sql, undefined, (m) => app.log.info(m));

if (config.STAFF_USERNAMES.trim()) {
  const names = config.STAFF_USERNAMES.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  await ctx.sql`UPDATE users SET is_staff = true WHERE username = ANY(${names}::text[])`;
}

const stopJobs = startJobs(ctx);

const shutdown = async (signal: string) => {
  app.log.info(`received ${signal}, shutting down`);
  stopJobs();
  for (const c of ctx.hub.all()) {
    if (c.socket.readyState === 1) c.socket.send(JSON.stringify({ op: 'reconnect', d: null }));
    c.socket.close(4010, 'server restarting');
  }
  await app.close();
  await ctx.sql.end({ timeout: 5 });
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: config.HOST, port: config.PORT });
app.log.info(`OMNI API listening on ${config.HOST}:${config.PORT} (voice ${config.voiceEnabled ? 'enabled' : 'not configured'})`);
