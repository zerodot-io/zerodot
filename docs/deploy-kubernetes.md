# Deploy on Kubernetes

The Helm chart in `deploy/helm/zerodot` runs web, API, workers, and the code sandbox. It does not install Postgres or Valkey. Use a managed service or your own install. For one server, Docker Compose is simpler. See [Deploy on a VPS](deploy-vps.md).

You need:

- Kubernetes 1.27 or later, and Helm 3
- Postgres 17 and Valkey 8 (or Redis 7) that the cluster can reach. Valkey must keep its data (AOF on).
- A network plugin that enforces NetworkPolicy
- The Zerodot image 0.2.42 or later. The chart uses `/readyz`.

## Install

```sh
helm install zerodot ./deploy/helm/zerodot -n zerodot --create-namespace -f my-values.yaml
```

A small `my-values.yaml`:

```yaml
baseUrl: https://flows.example.com
image:
  tag: "" # empty: the appVersion of the chart
secrets:
  secretKey: "..." # openssl rand -base64 32
  betterAuthSecret: "..." # openssl rand -hex 32
  databaseUrl: postgres://zerodot:password@postgres.example.internal:5432/zerodot
  valkeyUrl: redis://:password@valkey.example.internal:6379
ingress:
  enabled: true
  className: traefik
  tls:
    - hosts: [flows.example.com]
      secretName: zerodot-tls
```

To keep secrets out of the values file, make a Secret with the keys `ZERODOT_SECRET_KEY`, `BETTER_AUTH_SECRET`, `DATABASE_URL`, and `VALKEY_URL`, and set `secrets.existingSecret`. After you change that Secret, run `kubectl rollout restart deployment` in the namespace.

Keep a copy of `ZERODOT_SECRET_KEY`. Without it, the saved credentials cannot be opened.

## Ingress

The chart sends `/api/v1`, `/api/auth`, `/api/p`, `/hooks`, `/hooks-test`, `/resume`, `/mcp`, and `/oauth2` to the API, and the rest to web. Set these in your controller, with `ingress.annotations` or in the controller settings:

- No response buffering. Live run events use server-sent events.
- A read timeout of 1 hour or more.
- A request body of 5 MB or more (`ZERODOT_MAX_WEBHOOK_BODY_BYTES`).

The API reads the caller address from `X-Forwarded-For`. Only your ingress must be able to reach the API.

## Sandbox safety

The sandbox runs user code. The chart gives it no secrets, no service account token, a read-only root file system, and a NetworkPolicy with no traffic out. Check that your network plugin enforces it:

```sh
kubectl -n zerodot exec deploy/zerodot-sandbox -- \
  node -e "fetch('https://example.com',{signal:AbortSignal.timeout(5000)}).then(()=>process.exit(1),()=>process.exit(0))" \
  && echo blocked || echo "NOT BLOCKED"
```

Some plugins also block the probes of the kubelet. Then the sandbox pods do not become ready.

Kubernetes has no process limit for one pod. Set `podPidsLimit` on the kubelet.

## Storage

- Node packages: each pod installs its own copy at start, in an empty volume. A pod needs access to your package registry for that.
- Files and large outputs stay in Postgres by default. For S3, set `ZERODOT_BLOB_S3_BUCKET` and related variables in `env` and `secrets.extra`. A `blobs.existingClaim` must be ReadWriteMany if pods run on more than one node.
- The Read/Write Files node is not set up by the chart.

## Autoscale workers

Install [KEDA](https://keda.sh), then:

```yaml
worker:
  keda:
    enabled: true
    minReplicas: 1
    maxReplicas: 10
```

KEDA reads `GET /queue` of the workers: the runs that wait or run. It aims at `targetBacklog` runs for each worker (default: `worker.concurrency`). Delayed jobs do not count. CPU is a poor signal here, because most runs wait on the network.

A removed worker has `worker.shutdownGraceMs` to end its runs. A run that does not end in time goes back to the queue, and another worker resumes it from the last saved node. A node that was running starts again.

Keep an eye on Postgres connections: `maxReplicas` x (`worker.concurrency` + 10).

## Worker pools

`worker.pools` makes one Deployment for each pool and sets `ZERODOT_POOLS`. Read [Worker pools](reference/scaling.md#worker-pools) first.

```yaml
worker:
  pools:
    - name: reports
      replicas: 2
      workflows: ["<workflow id>"]
      keda: { enabled: true, maxReplicas: 5 }
```

Each pool also gets a Service, which its scaler asks for the backlog, and a PodDisruptionBudget when `podDisruptionBudget.enabled` is set.

Before you remove a pool, wait until its queue is empty.

## Upgrades

Upgrade the chart, or set `image.tag`, and run `helm upgrade`. During the rollout, old pods run against the new database schema for a short time. Back up the database first. Do not set `ZERODOT_APP_VERSION`.

## Scale

Set `web.replicas`, `api.replicas`, `worker.replicas`, and `sandbox.replicas`. Each worker pod opens about `worker.concurrency` + 10 Postgres connections, and each web and API pod 10. Check `max_connections`, or use [PgBouncer](reference/scaling.md#pgbouncer). See [Scale and high availability](reference/scaling.md).
