# Scale and high availability

For Kubernetes, use the Helm chart. See [Deploy on Kubernetes](../deploy-kubernetes.md).

The worker has two queues in Valkey. Each has its own worker loop in the same process:

- `zerodot-runs` holds run jobs. `ZERODOT_WORKER_CONCURRENCY` (default 20) sets how many run at once.
- `zerodot-system` holds cron, poll, retention, and sweep jobs. `ZERODOT_SYSTEM_CONCURRENCY` (default 5) sets how many run at once. A slow run cannot delay a cron tick.

To run more jobs at once, raise `ZERODOT_WORKER_CONCURRENCY`, or add workers. With Docker Compose, set `WORKER_REPLICAS` in `.env` or run `docker compose up -d --scale worker=3`. All workers take jobs from the same queue. Each worker opens about `ZERODOT_WORKER_CONCURRENCY + ZERODOT_SYSTEM_CONCURRENCY + 5` Postgres connections, so check `max_connections` before you add many. Docker Compose sets it to 200. Change it with `ZERODOT_DB_MAX_CONNECTIONS` in `.env`.

`GET /queue` on the worker gives `{"runs":{"backlog":N}}`, the runs that wait or run, for autoscalers. `/metrics` has it as `zerodot_queue_backlog`.

When a worker starts, it removes the old schedulers from `zerodot-runs`. They now live in `zerodot-system`, so nothing fires twice. `GET /metrics` on the worker shows `zerodot_queue_jobs{queue="runs"|"system",state=...}`.

### Health, readiness, and shutdown

- `GET /healthz` on web (3000), API (3003), worker (3001), and sandbox (3002) says that the process runs. Use it as the liveness probe.
- `GET /readyz` on web, API, and worker answers 200 only when Postgres and Valkey answer within 2 seconds, else 503. Use it as the readiness probe.
- After a stop signal `/readyz` answers 503. Web and API then wait `ZERODOT_DRAIN_DELAY_MS` (default 0) and take no new connections. Open requests, such as `wait=true` calls, get `ZERODOT_WEBHOOK_SYNC_TIMEOUT_MS` (default 30000) plus 5 seconds to finish. Then the connections that stay open are cut.
- The worker takes no new jobs after a stop signal. It waits `ZERODOT_SHUTDOWN_GRACE_MS` (default 30000) for the runs in progress, then interrupts them and puts them back in the queue. A sub-workflow that its parent waits for ends as cancelled, and the parent starts a new one.
- Docker and Kubernetes must wait longer than these times before they kill the process. `docker-compose.yml` has `stop_grace_period` 45s for web and API and 60s for the worker. If you raise one of the times, raise the period in `docker-compose.override.yml`. A native install uses the systemd default of 90 seconds (`TimeoutStopSec`).
- Migrations run before the API and the worker listen. Give a start probe enough time for a long migration.

### Fair share between projects

- `ZERODOT_ORG_MAX_CONCURRENT_RUNS` is the most runs of one project that run at once over all workers. `0` (default) means no cap.
- `ZERODOT_WORKFLOW_MAX_CONCURRENT_RUNS` is the same for one workflow. `0` (default) means no cap.

A job that finds no free slot waits 1 to 3 seconds in the queue and tries again. It does not use up a retry. A slot expires after 30 seconds without renewal, so a crashed worker frees its slots. A sub-workflow that a node waits for runs inside the parent run and takes no extra slot.

### Listen triggers

`ZERODOT_MAX_LISTEN_TRIGGERS` (default 100) is the most listen triggers (for example IMAP) that one worker keeps open. Workers try the triggers in random order, so the triggers spread over the workers. Add workers when the cap is reached. The log shows `listen.cap_reached`.

### Worker pools

A pool is a separate run queue with its own workers. Use it to keep heavy or important workflows apart from the rest.

1. Give web, API, and all workers the same routes. A workflow route wins over a project route. Runs with no route go to the pool `default`.

   ```
   ZERODOT_POOLS={"reports":{"projects":["<project id>"],"workflows":["<workflow id>"]}}
   ```

   The workflow id is in the address of the editor. A pool name has 1 to 32 lower case letters, digits, or `-`.

2. Give each worker the pools it serves, comma separated, in `ZERODOT_WORKER_POOLS`. The default is `default`. A worker has `ZERODOT_WORKER_CONCURRENCY` slots for each pool.

With Docker Compose, put this in `.env`:

```
ZERODOT_POOLS='{"reports":{"workflows":["<workflow id>"]}}'
```

and this in `docker-compose.override.yml`:

```yaml
services:
  worker-reports:
    extends: { file: docker-compose.yml, service: worker }
    environment:
      ZERODOT_WORKER_POOLS: reports
```

Then run `docker compose up -d`.

- Runs of a pool with no worker stay `queued` until a worker of that pool starts. The sweep job logs `pool.unserved`. They do not move to another pool.
- Before you remove a pool or change its routes, wait until its queue has no waiting and no delayed jobs. The sweep job looks only at the configured pools.
- Every worker also runs cron, poll, and listen triggers, whatever its pools.
- Fair share caps count over all pools. A sub-workflow that a node waits for runs inside the parent run, in the pool of the parent.
- `/metrics` has the pool queues as `queue="runs-<pool>"`. `GET /queue` has them as `pools.<name>.backlog`.
- The System page shows the default queue only.

### PgBouncer

Many workers need many Postgres connections. PgBouncer in transaction mode lets them share a small number of server connections. With the bundled Postgres:

```sh
docker compose -f docker-compose.yml -f docker-compose.pgbouncer.yml up -d
```

On a server install with the `zerodot` command, use `zerodot scale pgbouncer=on`. The Windows installer has `-PgBouncer on`.

`ZERODOT_PGBOUNCER_POOL_SIZE` (default 40) is the number of server connections. `ZERODOT_PGBOUNCER_MAX_CLIENTS` (default 2000) is the number of app connections that PgBouncer accepts.

For your own pooler, point `DATABASE_URL` of web, API, and worker at it. It must have:

- PgBouncer 1.21 or later with `max_prepared_statements` above 0. The apps use prepared statements. With 0, queries fail with `prepared statement ... does not exist`.
- A pool of 2 server connections or more. The migration at start uses 2.

Tested with PgBouncer 1.26.1 in transaction mode: the database tests, and concurrent starts that run migrations.

### Large and binary data

By default, files (`binary.<property>`) and all node data are `jsonb` in Postgres. To keep them out of Postgres, set a blob store. Web, API, and worker must all use the same store.

- `ZERODOT_BLOB_DIR`: a directory. Use a volume that all processes share. The `node` user must be able to write to it. At start, web and worker log `blobs.not_writable` if it cannot. In Docker the image creates `/blobs` for `node`. If the volume is older and owned by root, see "Fix blob permissions on an older install" in the [VPS guide](../deploy-vps.md).
- `ZERODOT_BLOB_S3_BUCKET` with `ZERODOT_BLOB_S3_ACCESS_KEY_ID` and `ZERODOT_BLOB_S3_SECRET_ACCESS_KEY`: S3 or an S3-compatible service. Also `ZERODOT_BLOB_S3_ENDPOINT`, `ZERODOT_BLOB_S3_REGION`, `ZERODOT_BLOB_S3_PREFIX`, `ZERODOT_BLOB_S3_FORCE_PATH_STYLE`. S3 wins over the directory.
- `ZERODOT_INLINE_OUTPUT_BYTES` (default 262144): a node input or output above this size is stored as one blob (`output_ref`). Files are always blobs.

The result row keeps a small reference. The API and the UI read the data back. A resumed run reads a blob when a node needs it. Blobs are named `<run id>/<hash>`. They go with their run: `clearData` deletes them, and `deleteOrphanBlobs` (`@zerodot/db`) deletes the blobs of runs that a purge removed. Run it after `purgeRuns`. With no store set, nothing changes.

`ZERODOT_MAX_NODE_OUTPUT_BYTES` still counts the base64 data in memory.

### Fewer node writes

A node result is written once, when the node ends. There is no `running` row. The live event `node.started` still goes out. A node that was running during a crash has no result, so a resumed run starts it again.

`ZERODOT_SAVE_SUCCESS_NODE_DATA=false` (or the workflow setting "save success data" off) stops production runs from keeping the input and output of nodes that succeeded. The rows keep status, port, and timing. The data is written again when the run waits, fails, or is stopped, because a resume or a retry needs it. When the run succeeds, only the last node keeps its output, because it is the answer of `wait=true` and `lastNode` calls. A resumed run runs a node again if its data was not saved.

### Valkey: plain, Sentinel, or Cluster

By default the apps use `VALKEY_URL` only. For high availability set one of these in the web app, the API, and the worker:

| Mode     | Variables                                                                                                         |
| -------- | ----------------------------------------------------------------------------------------------------------------- |
| Sentinel | `VALKEY_SENTINELS=host:port,host:port`, `VALKEY_SENTINEL_NAME` (default `mymaster`), `VALKEY_PASSWORD` (optional) |
| Cluster  | `VALKEY_CLUSTER=true`, `VALKEY_PASSWORD` (optional)                                                               |
- `VALKEY_URL` must stay set. In Sentinel mode the apps ignore it. In Cluster mode it is the first node, and the client finds the other nodes.
- In Cluster mode all queue keys use the prefix `{zerodot}`, so they share one hash slot. Changing mode does not move jobs: drain the queues first.
- Valkey must keep its data (AOF on). The sweep job queues again the runs that lost their job.

## Webhook load test

`apps/worker/src/webhook-load.ts` sends requests to a webhook at a fixed rate. It does not wait for an answer before it sends the next request, and it measures latency from the planned send time. With `--api` and `--key`, it then waits until no run is queued or running.

```bash
pnpm --filter @zerodot/worker run load:webhook --url https://zerodot.example.com/hooks/TOKEN \
  --rps 200 --seconds 30 --api https://zerodot.example.com --key API_KEY
```

One token accepts 6000 requests in a minute by default (`ZERODOT_WEBHOOK_RATE_LIMIT_PER_MINUTE`). Set it to 0 for the test. The test measures a webhook that answers at once. A webhook that waits for the run also has the limit `ZERODOT_MAX_HELD_WEBHOOKS` (default 500). Test an instance that you can fill with runs.

### Measured results

Code at commit `2a35265`. Apple M3 Pro (12 cores, 18 GB). Postgres 17 and Valkey 8 in a Docker VM (12 CPUs, 9.4 GB). One API process and the workers ran from the build with `NODE_ENV=production`, on the same machine as the load generator. Workflow: webhook, then one Set node. 20 runs at once in each worker. Webhook rate limit off. 30 seconds for each run. All requests got status 202, all runs succeeded, and the logs had no errors.

| Workers | PgBouncer | Requests/s | Runs finished/s | p50 ms | p95 ms | p99 ms |
| ------- | --------- | ---------- | --------------- | ------ | ------ | ------ |
| 1       | no        | 100        | 100             | 4      | 10     | 189    |
| 1       | no        | 200        | 200             | 6      | 2599   | 2965   |
| 1       | no        | 200        | 200             | 4      | 41     | 469    |
| 1       | no        | 400        | 374             | 5      | 16     | 55     |
| 1       | no        | 400        | 380             | 5      | 14     | 55     |
| 3       | no        | 100        | 100             | 4      | 22     | 117    |
| 3       | no        | 200        | 196             | 4      | 13     | 66     |
| 3       | no        | 400        | 295             | 9      | 221    | 999    |
| 3       | no        | 400        | 351             | 8      | 17     | 131    |
| 3       | 40        | 200        | 200             | 4      | 14     | 46     |
| 3       | 40        | 400        | 361             | 16     | 69     | 290    |

"Runs finished/s" is the number of requests divided by the time until the last run ended. The PgBouncer value is the pool size.

- The tail latency changed much between equal runs. Do not read one run as a limit.
- Three workers were not faster than one here. All processes shared one machine, and this workflow does almost no work. More workers help when runs wait on slow nodes or use much CPU on their own machines.
- These numbers are not a capacity promise. Measure your workflows on your hardware.
