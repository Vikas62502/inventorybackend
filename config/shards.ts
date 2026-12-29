import { Sequelize } from 'sequelize';
import sequelize from './database';
import { shardEndpoints, shardIndex } from './dataTopology';

/**
 * Horizontal shards for high-volume, self-contained data (GPS points).
 * DB_SHARD_URLS=postgres://user:pass@host1/db,postgres://user:pass@host2/db
 * With no shards configured everything stays on the primary database.
 */
const endpoints = shardEndpoints();

const shards: Sequelize[] = endpoints.map(
  (ep) =>
    new Sequelize(
      ep.database || process.env.DB_NAME || 'chairbord_solar',
      ep.username || process.env.DB_USER || 'postgres',
      ep.password ?? process.env.DB_PASSWORD ?? '',
      {
        host: ep.host,
        port: ep.port,
        dialect: 'postgres',
        logging: false,
        pool: { max: 5, min: 0, acquire: 30_000, idle: 15_000 },
        dialectOptions: (sequelize as any).options.dialectOptions
      }
    )
);

const ready = new Map<number, Promise<void>>();

function ensureShardSchema(index: number): Promise<void> {
  let pending = ready.get(index);
  if (!pending) {
    pending = (async () => {
      await shards[index].query(`
        CREATE TABLE IF NOT EXISTS user_location_points (
          id           BIGSERIAL PRIMARY KEY,
          user_id      VARCHAR(64) NOT NULL,
          user_role    VARCHAR(40) NULL,
          user_name    VARCHAR(255) NULL,
          latitude     DOUBLE PRECISION NOT NULL,
          longitude    DOUBLE PRECISION NOT NULL,
          accuracy     REAL NULL,
          source       VARCHAR(16) NULL,
          recorded_at  TIMESTAMPTZ NOT NULL,
          day_ist      DATE NOT NULL,
          created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await shards[index].query(`
        CREATE INDEX IF NOT EXISTS ulp_day_user_time_idx
          ON user_location_points (day_ist, user_id, recorded_at);
      `);
    })().catch((error) => {
      ready.delete(index);
      throw error;
    });
    ready.set(index, pending);
  }
  return pending;
}

export const shardCount = (): number => shards.length;

export async function shardFor(key: string): Promise<Sequelize> {
  if (!shards.length) return sequelize;
  const index = shardIndex(key, shards.length);
  await ensureShardSchema(index);
  return shards[index];
}

/** Every shard plus the primary, which keeps rows written before sharding. */
export async function allLocationStores(): Promise<Sequelize[]> {
  if (!shards.length) return [sequelize];
  await Promise.all(shards.map((_, i) => ensureShardSchema(i)));
  return [sequelize, ...shards];
}

export async function closeShards(): Promise<void> {
  await Promise.all(shards.map((s) => s.close()));
}
