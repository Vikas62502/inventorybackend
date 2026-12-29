# Scaling and performance

| Feature | Where | Setting |
| --- | --- | --- |
| Caching | `utils/redisListCache.ts` | `REDIS_URL`, `LIST_CACHE_MEMORY_MB` (default 96) |
| Load balancing | `cluster.ts` | `WEB_CONCURRENCY` (default 1) |
| Queue | `utils/jobQueue.ts` | `JOB_QUEUE_CONCURRENCY` (default 2) |
| Replication | `config/database.ts`, `middleware/dbRouting.ts` | `DB_READ_HOSTS=replica1:5432,replica2:5432` |
| Sharding | `config/shards.ts` | `DB_SHARD_URLS=postgres://user:pass@host/db,...` |
| CAP policy | `config/dataTopology.ts` | `DB_READ_YOUR_WRITES_MS` (default 10000) |
| Login rate limit | `middleware/loginRateLimit.ts` | `LOGIN_RATE_LIMIT_ACCOUNT` (10), `LOGIN_RATE_LIMIT_IP` (100), `LOGIN_RATE_LIMIT_WINDOW_SECONDS` (900) |

## Notes

- **Caching** keeps responses in memory and Redis. Cached responses are gzipped once and reused.
- **Load balancing** runs several API workers behind one port. Socket.IO stays on the first worker, and scheduled jobs run only there. Raise `DB_POOL_MAX` if you add workers, because the pool is split between them.
- **Queue** uses Redis when it is available and memory otherwise. Approval emails go through it.
- **Replication** needs a PostgreSQL read replica (for example an RDS read replica). Only read-only list requests use it. If the replica fails, reads go back to the primary.
- **Sharding** splits GPS location points across separate databases by user. Core business tables stay on one database so joins and transactions keep working.
- **CAP** keeps writes, logins, payments and stock consistent on the primary. List and report reads favour availability through replicas and cache.
- **Login rate limit** counts failed password and OTP attempts per account. A successful login clears that account's count.
