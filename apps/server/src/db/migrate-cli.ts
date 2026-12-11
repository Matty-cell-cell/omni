// `npm run migrate`: applies pending migrations and exits. The server also does this on start.
import { loadConfig } from '../config';
import { createDb } from './index';
import { migrate } from './migrate';

const config = loadConfig();
const sql = createDb(config.DATABASE_URL, 1);
await migrate(sql, undefined, console.log);
await sql.end();
console.log('migrations complete');
