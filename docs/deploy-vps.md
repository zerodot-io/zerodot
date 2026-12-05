# Deploy on a VPS

You need:

- A Linux server with 2 GB RAM or more and systemd: Ubuntu 22.04+, Debian 12+, Fedora 40+, RHEL, Rocky or Alma 9+, or Arch.
- A domain name.

## Quick install

1. Add a DNS record: `A  zerodot.example.com  <VPS IP>`.
   If you use Cloudflare, set the SSL mode to **Full**. The mode "Flexible" causes redirect loops.
2. Run the script on the VPS as root:

   ```sh
   curl -fsSL https://zerodot.io/install.sh -o install.sh
   bash install.sh zerodot.example.com
   ```

   The script asks one question: **Recommended** (give the address, the script picks the rest) or **Advanced** (choose each setting). See [Customize the install](#customize-the-install).

   In Docker mode the script pulls the prebuilt image from GHCR (`ghcr.io/zerodot-io/zerodot`). The web, api, worker and sandbox services all use this one image. It does not build on the server. If the pull fails, it builds the image on the server instead. That takes about 10 minutes and needs 4 GB of RAM or more.

3. Open `https://zerodot.example.com` and sign up. The first user is the instance admin.
   Then open **System > Instance** and turn **Public signup** off.

Save a copy of `ZERODOT_SECRET_KEY` from `.env` in the install folder. If you lose it, nobody can open the saved credentials.

## What the script checks

Before it changes anything, the script looks at the server and prints a list with ✔ (good), ! (warning) and ✘ (problem):

- Operating system, package manager (apt, dnf or pacman), CPU type, systemd and SELinux.
- Access to github.com and ghcr.io. Neither has IPv6. An IPv6-only server needs NAT64.
- RAM, swap and free disk space. It adds swap when RAM is low.
- Who uses ports 80 and 443. If Caddy or nginx has them, the script adds a site to it. If another program has them (for example a proxy in Docker), the script recommends `--proxy none` or `--proxy cloudflared`.
- Docker and Docker Compose (2.24 or newer).
- **Postgres on the server.** Version 13 or newer can be shared. The script makes a separate database and user for Zerodot and does not touch the others.
- **Valkey or Redis on the server.** It checks the version and the `maxmemory-policy` (the job queue needs `noeviction`).
- Caddy, the firewall, and the DNS record of your domain.

At the end it prints tips, for example which mode fits this server.
To only look, and change nothing, run:

```sh
bash install.sh --check
```

## Docker or without Docker

|                    | Docker (default)                                 | Native (`--native`)                                                                                                                                     |
| ------------------ | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What runs          | Containers for Zerodot, Postgres 17 and Valkey 8 | systemd services: web, api, worker, sandbox                                                                                                             |
| Database and queue | Own containers                                   | Uses Postgres and Valkey on the server if found. Installs them if not.                                                                                  |
| Node and pnpm      | Inside the image                                 | Node 22 and the exact pnpm version of the repository. A private copy goes to `/opt` when the server has none that fits. The system Node is not changed. |
| Best for           | Most servers. Easy to move.                      | Small servers (less RAM), servers that already run Postgres, container VPS where Docker fails                                                           |

Without a flag, the script recommends Docker. It recommends native only on a container VPS (OpenVZ, LXC) without Docker.

On a terminal the questions are dialog screens (menus and input boxes). Add `--no-tui` for plain questions, or `--yes` to accept all defaults without asking.

```sh
bash install.sh zerodot.example.com --docker
bash install.sh zerodot.example.com --native
```

Native mode can use your own database and queue. Set these before you run the script:

```sh
DATABASE_URL=postgres://user:pass@host:5432/zerodot VALKEY_URL=redis://host:6379/1 \
  bash install.sh zerodot.example.com --native
```

Native mode runs the API, worker and sandbox on `127.0.0.1` only (`ZERODOT_BIND_HOST`). The sandbox runs user code, so it must never be reachable from the internet.

## What the script does not change

The script must not break other apps on the server. These rules apply:

- It installs only missing packages. It does not upgrade installed packages, and it never upgrades the system. On Arch it never runs `pacman -Sy`. If the package lists are old, it stops and tells you to run `pacman -Syu`.
- It does not remove packages. On RHEL, if Docker CE conflicts with Podman, the script stops.
- It does not start a stopped Postgres, Valkey or Docker. They can be stopped on purpose.
- It does not turn a firewall on or off. It only adds rules: to ufw or firewalld.
- It does not touch a swap file that exists.
- Before it edits a file, it makes a copy with the time in the name, for example `pg_hba.conf.bak-zerodot-20260101120000`.
- It does not add to a Caddyfile or an nginx config that has an error already.
- It does not change a site that exists for your domain.
- An update without `.env` stops. A new `.env` has new keys, and the saved credentials cannot be opened with them.
- One run at a time (`/run/zerodot-install.lock`).

Every change goes to `/var/log/zerodot-install.log`. If the script stops, it prints the changes that it made. Run it again to continue.

Some changes touch services that other apps can share: Postgres and Valkey settings, SELinux, `nginx.conf`, a new package repository on RHEL. For these the script asks first. With `--yes` it does not ask, and it stops before such a change. To allow them with `--yes`, add `--allow-host-changes`.

## Proxy: Caddy, nginx or Cloudflare Tunnel

The script asks which proxy serves HTTPS. Or give `--proxy`:

| `--proxy`     | What the script does                                                                                                                                                 |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `caddy`       | Default. Installs Caddy if missing and adds a site. Caddy gets the certificate.                                                                                      |
| `nginx`       | Installs nginx if missing and adds `/etc/nginx/sites-available/NAME.conf`. Then it asks to get a certificate with certbot. Set `CERTBOT_EMAIL` to get expiry emails. |
| `cloudflared` | Cloudflare Tunnel. Opens no ports. Asks for the tunnel token (or set `ZERODOT_TUNNEL_TOKEN`).                                                                        |
| `none`        | Changes no proxy. Prints the upstream address and an example. Same as `--no-proxy`.                                                                                  |

Without `--proxy`, the default is the proxy that already has ports 80 and 443. If both ports are free, the default is Caddy. The script stops if you ask for Caddy or nginx and another program has the ports.

If nginx already has a site for the domain, the script does not change it. It prints the settings that the site needs: `proxy_buffering off` (for live event streams), a long `proxy_read_timeout`, and the `Host` and `X-Forwarded-*` headers.

### Cloudflare Tunnel

1. In the Cloudflare dashboard, open **Zero Trust > Networks > Tunnels** and create a tunnel of the type **cloudflared**. Copy the token from the install command (the text after `--token`).
2. Run the script:

   ```sh
   ZERODOT_TUNNEL_TOKEN=<token> bash install.sh zerodot.example.com --proxy cloudflared
   ```

3. In the tunnel, add a **Public hostname** for your domain. The script prints the service address:
   - Docker mode: `http://proxy:3000`. The tunnel runs in a `cloudflared` container of this install.
   - Native mode: `http://127.0.0.1:<web port>`. The script installs the `cloudflared` service.
   - cloudflared already runs on the server: the script does not install a second one. Add the hostname to that tunnel, with the service `http://127.0.0.1:<port>`.

Cloudflare stops requests after 100 seconds and uploads over 100 MB.

In native mode the web app also sends the API paths to the API app (`ZERODOT_API_PORT` on the web service). Thus a tunnel or a proxy with one upstream needs only the web port.

## Docker mode with Postgres or Valkey on the server

Docker mode starts its own Postgres and Valkey containers. To use the ones that already run on the server:

```sh
bash install.sh zerodot.example.com --docker --postgres host --valkey host
```

The script asks this question when it finds Postgres 13+ or Valkey/Redis on the server. For Postgres it makes a new database and user. For Valkey it uses a free database number. The containers reach the server as `host.docker.internal`.

Postgres and Valkey usually listen on `localhost` only, and the containers come from the Docker network. Before it changes anything, the script shows the list of changes and asks:

- Postgres: add the Docker bridge address (usually `172.17.0.1`) to `listen_addresses` with `ALTER SYSTEM`, and add one `host` line for the Docker network of this install to `pg_hba.conf` (a copy goes to `pg_hba.conf.bak-zerodot-<time>`). A change to `listen_addresses` restarts Postgres.
- Valkey/Redis: add the bridge address to `bind` (no restart). It saves it with `CONFIG REWRITE`. Redis 6 cannot change `bind` while it runs. The script then tells you to change it by hand.
- Valkey/Redis eviction: the queue needs `maxmemory-policy noeviction`. If the server evicts keys, other apps can use it as a cache. The script asks before it changes the policy. If you say no, use the Valkey container.
- ufw or firewalld: allow the Docker network to the database port.
- systemd: start Postgres and Valkey after Docker at boot, because the bridge address exists only then.

The bridge address is not on the internet. If you say no, the script prints the changes and stops. With `--yes`, it stops unless you add `--allow-host-changes`.

Before the start, the script tests the connection from a container.

A database on another server: set `DATABASE_URL` and `VALKEY_URL`. Docker mode uses them as they are, and does not start the containers:

```sh
DATABASE_URL='postgres://user:pass@db.example.com:5432/zerodot?sslmode=require' \
VALKEY_URL='redis://:pass@cache.example.com:6379/0' \
  bash install.sh zerodot.example.com --docker
```

- Encode special characters in the password (`@` is `%40`, `:` is `%3A`, `/` is `%2F`, `#` is `%23`).
- Hosted Postgres (RDS, Neon, Supabase) usually needs `?sslmode=require`. Do not use a pooler in transaction mode (Supabase port 6543).
- The queue needs `maxmemory-policy noeviction`. Serverless Redis (Upstash) is a poor fit.

The script writes these choices to `docker-compose.override.yml` and `.zerodot-install`. An update keeps them. It does not move data between a container and the server. To move the database, see [Move the database](#move-the-database).

## Update, or another instance

Run the script again. If it finds a Zerodot install, it asks:

- **Update** an install that exists. It checks out the newest release tag, pulls the images, and restarts. It keeps `.env` and secrets.
- **Set up another instance.** Each instance has its own name, folder, domain, ports, database and services. Example:

  ```sh
  bash install.sh staging.example.com --new --name zerodot-staging
  ```

- **Set up an install again.** It removes the install and its data, then asks **Recommended** or **Advanced** again. Use it to change the mode (for example native to Docker). It asks you to type the instance name first.

To skip the question: `--update` or `--new`. If you give the domain of an existing install, the script asks what to do with that one:

```sh
bash /var/www/zerodot/scripts/install.sh zerodot.example.com
```

## Manage with the zerodot command

The script adds the `zerodot` command to your server. Use it to manage an install. On Linux, it asks for `sudo` when it needs root.

NAME is the name, the domain or the folder of an install. You can leave it out when the server has only one install. With more than one install and no NAME, the command shows a list and asks which install to use.

```sh
zerodot list                    # all installs, with domain, mode and version
zerodot status [NAME]           # address, version and state of each service
zerodot version [NAME]          # installed version and newest release
zerodot update [NAME]           # update to the newest release (alias: zerodot upgrade)
zerodot restart [NAME] [SERVICE]  # restart all services, or one: web, api, worker, sandbox
zerodot logs [NAME] [SERVICE]   # follow the logs
zerodot backup [NAME]           # back up the database and .env now
zerodot restore [NAME] FILE [--yes] [--no-backup] [--force]  # replace the database with a backup (.sql.gz)
zerodot stop [NAME]             # stop the services (data stays)
zerodot start [NAME]            # start the services again
zerodot clear-logs [NAME|--all] # delete the logs of one install, or of all installs
zerodot doctor [NAME|--all]    # check the health of one install, or of all installs
zerodot workers [NAME] [set N | concurrency N | sandboxes N]  # show or change the workers
zerodot scale [NAME] [worker=N] [sandbox=N] [pgbouncer=on|off]  # change several scale settings at once
zerodot config [NAME] [list | get KEY | set KEY=VALUE | unset KEY]  # show or change .env
zerodot uninstall [NAME]        # remove the install
```

With no command, `zerodot` shows the list of installs. With more than one install and no NAME, a picker asks which install to use.

On Linux, every command uses `sudo`. The command asks for your password when it needs it.

`zerodot update` goes to the newest release. If you fixed the install with `--version`, it stays on that release. To follow new releases again, run `zerodot update --version latest`.

`zerodot update` and `zerodot uninstall` first download the `install.sh` of the newest release. If the download fails, they use the installer in the install folder. On Linux, they do this only when root owns that file. To use your own installer, set `ZERODOT_INSTALL_URL` to an `https://` address.

`zerodot doctor` checks the health of an install. It looks at disk space, memory, the version, the services, the health address, the proxy and the TLS certificate, the backups, the update timer and the `.env` file. Each line shows a check mark (ok), `!` (warning) or a cross (problem), with a short hint to fix it. The last line counts them. The command exits with code 1 when it finds a problem. Warnings do not change the exit code. It changes nothing.

`zerodot stop` stops the services. It keeps the containers, volumes and data. Docker mode runs `docker compose stop`. Native mode stops the four systemd units. Users cannot open the app until you run `zerodot start`. The command asks before it stops. Add `--yes` to not ask. If the auto-update timer is on, it starts the services again at the next update.

`zerodot start` starts the services again. Docker mode starts the existing containers, or makes them if none exist. Native mode starts the four units.

`zerodot restore` replaces the database with a backup made by `zerodot backup` or the backup timer. FILE is a `.sql.gz` or `.sql` file. The command works only when Zerodot runs the database: the Postgres container (Docker mode), or Postgres on the same server (native mode, Linux). For another Postgres, restore by hand with `psql`. The command checks the file before it stops anything. It then asks you to type the name of the install. Add `--yes` to not ask. Without a terminal, `--yes` is required. These steps follow:

1. It makes a safety backup of the current data and prints the path. Add `--no-backup` to skip this step.
2. It stops the app services. The database keeps running.
3. It deletes the database and makes an empty one.
4. It loads FILE.
5. It starts the services.

The command checks `ZERODOT_SECRET_KEY` first against the `.env` copy of the backup itself (FILE without `.sql.gz`, plus `.env`). If this copy does not exist, it uses `NAME.env` in the same folder. `NAME.env` is the newest copy, not the copy from an older backup. If the keys differ, it shows a warning. Saved credentials in the backup open only with the key in that file. The command never prints a key. With `--yes`, a key mismatch needs `--force` too. In native mode, the database and the user must have the name of the install (NAME with `-` as `_`). If the load fails, the services stay stopped. The command prints the safety backup path. To go back, run `zerodot restore NAME SAFETY_FILE`.

`zerodot clear-logs` asks before it deletes. Add `--yes` to not ask. In Docker mode, it empties the log files of the containers, removes the rotated log files and restarts the containers. The install is offline for a few seconds. Native mode writes the logs to journald. journald cannot delete the logs of one service, so the command does not change them. On macOS, Docker Desktop and OrbStack keep the container logs in their VM. The command clears only the update and backup logs there.

`zerodot workers` shows the number of workers, the runs for each worker, the sandboxes and the database connections. It shows the estimated use of connections as "N of M". To change a value, use `set N` (workers, Docker mode), `concurrency N` or `sandboxes N` (Docker mode). The command copies `.env` to the backup folder (`env/` subfolder, newest 20 kept), writes `.env` and applies the change. Before it writes, it checks the estimate against `max_connections`. If the estimate is more than 90% of the limit, the command stops. In Docker mode with the Postgres of the install, add `--raise-db` to raise the limit. Postgres then restarts, and the install is offline for a few seconds. With another Postgres, raise `max_connections` there. The command asks before it changes anything. Add `--yes` to not ask.

`zerodot scale` shows the same values. With settings, it changes them together: `worker=N`, `sandbox=N`, `concurrency=N`, `pgbouncer=on|off` and `pool-size=N` (the connections from PgBouncer to Postgres, default 40).

```bash
zerodot scale worker=3 sandbox=2
zerodot scale worker=8 pgbouncer=on
```

PgBouncer is only for the Postgres of a Docker install. The command writes `COMPOSE_FILE` in `.env`, so updates keep it. The estimate and the 90% check work as for `zerodot workers`. In native mode, only `concurrency=N` works. For separate worker pools, see [scaling](reference/scaling.md).

`zerodot config` shows and changes the settings in `.env`. `list` is the default. It hides secrets, passwords and the user part of URLs. `get KEY` hides a secret too. Add `--show` on a terminal to see it. `set KEY=VALUE` and `unset KEY` first copy `.env` to the backup folder (`env/` subfolder). The newest 20 copies stay. Then they apply the change: Docker mode runs `docker compose up -d`, and native mode restarts the four services. Add `--no-restart` to apply it later. `set` refuses values with `$ # ' " \ \`` or a line break. The command also refuses `ZERODOT_SECRET_KEY`and`ZERODOT_DB_PASSWORD`without`--force`, because a wrong change makes saved credentials or the database unreachable. Add `--force`only when you know the result.`zerodot update`can set`ZERODOT_BASE_URL`, `ZERODOT_TRUST_PROXY`and`ZERODOT_VERSION` again.

Other options go to the installer, for example `zerodot update --version 0.2.25` or `zerodot update --backup daily`.

## Image versions

Each release tag (`v0.1.0`) publishes four images to GHCR with the tags `latest`, `0.1.0` and `0.1`. Compose uses `latest`. To stay on one release, give it to the script:

```sh
bash install.sh zerodot.example.com --version 0.2.25
```

The script puts the code on the tag `v0.2.25` and sets `ZERODOT_VERSION=0.2.25` in `.env`. Updates stay on that release until you give another one. `--version latest` follows new releases again.

For an image mirror, give the image without the tag: `--image registry.example.com/zerodot`.

## Logs

Docker caps the logs at 10 MB x 3 files for each container. Old lines are deleted, so logs cannot fill the disk. To change the limits, set `ZERODOT_LOG_MAX_SIZE` (for example `50m`) and `ZERODOT_LOG_MAX_FILES` in `.env`. Then run `docker compose up -d`. Docker applies new limits when it makes the container again. These limits force the `json-file` log driver.

## Customize the install

Each option has a default. Give only the ones you need. On an update, options that you do not give again keep their value.

A new install starts with one question:

- **Recommended** (the default): you give the address. The script picks the rest: the mode for this server, the proxy, Postgres and Valkey, and the default port. You see the plan before anything changes.
- **Advanced**: the script asks about each choice: mode, name, proxy, database, queue, extras, then port, admin emails, signup, version, backups and automatic updates.

`--recommended` or `--advanced` skips the question. `--yes` uses Recommended. In both setups, the options that you give on the command line win.

### Port and network

```sh
bash install.sh zerodot.example.com --port 8080
```

- `--port N`: the port of the app on the server. Docker mode: the proxy container. Native mode: the web service. Default: the first free port from 3000. `ZERODOT_PORT` does the same.
- `--api-port`, `--worker-port`, `--sandbox-port`: native mode only.
- `--bind ADDR`: the address the port listens on. Default `127.0.0.1`: only a proxy on the server can reach it. `0.0.0.0` opens it to all networks, for example a LAN without a proxy. That is plain HTTP.

When an update changes the port, the script also changes the upstream in the Caddy or nginx site that it made. A Cloudflare Tunnel on the server or your own proxy: the script tells you the new upstream.

### Users and signup

```sh
bash install.sh zerodot.example.com --admin-email me@example.com --disable-signup
```

- `--admin-email LIST`: the instance admins, comma separated (`ZERODOT_ADMIN_EMAILS`).
- `--disable-signup`: no public signup (`ZERODOT_SIGNUP_DISABLED=true`). The admin emails and invited people can still sign up, so the server is never open to strangers. A new install needs `--admin-email` with it.
- `--enable-signup`: public signup on again.
- `--trusted-origins LIST`: more origins that may sign in.

### Resources and data

A new install at a terminal asks one question, "Configure scaling? [y/N]". With Yes, it asks for the workers, the runs per worker, the code sandboxes and PgBouncer. With `--yes` or without a terminal, it asks nothing. Give the options below, or set `WORKER_REPLICAS`, `SANDBOX_REPLICAS`, `ZERODOT_WORKER_CONCURRENCY` or `ZERODOT_PGBOUNCER` in the environment. Only a new install reads these variables. Later, use `zerodot scale`.

| Option                    | Setting                        | Default |
| ------------------------- | ------------------------------ | ------- |
| `--concurrency N`         | `ZERODOT_WORKER_CONCURRENCY`   | 20      |
| `--workers N` (Docker)    | `WORKER_REPLICAS`              | 1       |
| `--pgbouncer on` (Docker) | `COMPOSE_FILE`                 | off     |
| `--sandboxes N` (Docker)  | `SANDBOX_REPLICAS`             | 1       |
| `--run-retention DAYS`    | `ZERODOT_RUN_RETENTION_DAYS`   | 30      |
| `--stats-retention DAYS`  | `ZERODOT_STATS_RETENTION_DAYS` | 365     |

`--data-dir PATH` keeps files and installed node packages in `PATH/blobs` and `PATH/nodes`, for example on a mounted disk. Docker mode uses these folders in place of the volumes. Only for a new install: the script does not move data. Native mode cannot use a folder in `/home` or `/root`.

### Features

- `--no-update-check`, `--no-feedback-widget`, `--no-admin-ui`
- `--community-nodes`: allow node packages from community registries.
- `--npm-registry URL`: an npm mirror for node packages.
- `--enable-execute-command`: workflows can run shell commands. Only when you trust every user.

### Any other setting

```sh
bash install.sh zerodot.example.com --set ZERODOT_TABLE_MAX_ROWS=500000 --env-file my-settings.env
```

`--set KEY=VALUE` writes one key to `.env`. Give it again for more keys. `--env-file FILE` writes each `KEY=VALUE` line of a file. See `.env.example` for the keys. The keys that the script manages (secrets, `ZERODOT_BASE_URL`, `DATABASE_URL`, passwords) cannot be set this way.

### Backups and automatic updates

```sh
bash install.sh zerodot.example.com --backup daily --auto-update weekly
```

- `--backup daily|weekly|off`: back up the database (`pg_dump`, gzip) and a copy of `.env` at about 03:00. Default folder: `/var/backups/NAME` (macOS: `~/NAME-backups`). Change it with `--backup-dir PATH`. `--backup-keep N` keeps the newest N (default 14).
- `--auto-update daily|weekly|off`: run `zerodot update --yes` at about 04:00. It goes to the newest release. A fixed `--version` stays.

Linux uses systemd timers (`systemctl list-timers 'NAME-*'`). macOS uses launchd (logs in `~/Library/Logs`). Run a backup now: `sudo /usr/local/sbin/NAME-backup` (macOS: `~/.zerodot/NAME-backup.sh`).

### Uninstall

Run the script and pick **Uninstall an install**, or give the option:

```sh
bash install.sh zerodot.example.com --uninstall
```

With more than one install on the server, the script lists them and you pick one. With `--yes`, give the domain of the install. Only that instance is removed: its containers, volumes, database, timers and nginx site have its name. The other instances do not change.

The script asks what to remove, and then asks you to type the name of the instance:

- **The services only** (the default): it stops and removes the services (containers) and the timers. The folder, `.env`, the database, the files and the proxy site stay, so you can install again later. It prints the commands to remove the rest.
- **Everything** (`--purge`): also the Docker volumes, the Postgres database and user that the script made on the server, `/var/lib/NAME`, the system user, `--data-dir`, the nginx site that the script wrote, and the folder. This cannot be undone. A copy of `.env` stays in your home folder.

These always stay: a database that you gave with `DATABASE_URL`, the keys in a Valkey outside Docker, the Caddy block (remove it by hand), the Cloudflare hostname and the backups.

### Windows

`install.ps1` has the same options for Docker mode: `-Port`, `-Bind`, `-Version`, `-Image`, `-AdminEmail`, `-DisableSignup`, `-EnableSignup`, `-TrustedOrigins`, `-Workers`, `-Sandboxes`, `-Concurrency`, `-PgBouncer on|off`, `-Set`, `-EnvFile`, `-Uninstall` and `-Purge`.

## All options

Run `bash install.sh --help`. The main ones: `--docker`, `--native`, `--proxy`, `--postgres`, `--valkey`, `--update`, `--new`, `--name`, `--dir`, `--check`, `--yes`, `--allow-host-changes`, `--no-tui`, and the options in [Customize the install](#customize-the-install).

## Fedora, RHEL and Arch

- Fedora and RHEL: the script uses dnf and firewalld. With SELinux enforcing, nginx (and a confined Caddy) need the boolean `httpd_can_network_connect`. The script asks before it sets it. In Docker mode the mounted Caddyfile gets the `z` label.
- Fedora and RHEL use `ident` for 127.0.0.1 in `pg_hba.conf`. The script adds password lines for the Zerodot user and database only, before the other rules.
- RHEL, Rocky, Alma: Caddy is not in the repositories. The script asks to turn on the Caddy COPR repository. certbot is in EPEL. The script does not turn on EPEL.
- Arch: `nginx.conf` does not load `/etc/nginx/conf.d`. The script asks to add the include line. Arch has no certbot timer. The script adds `zerodot-certbot-renew.timer`.
- A new Postgres data folder (Fedora, RHEL, Arch) uses `peer` for local and `scram-sha-256` for TCP logins.

## Manual steps

These are the Docker steps, done by hand.

## 1. DNS

Add this record:

```
A  zerodot.example.com  <VPS IP>
```

If you use Cloudflare, set the SSL mode to **Full** or **Full (strict)**. The mode "Flexible" causes redirect loops. Error 525 means Caddy has no certificate yet.

## 2. Prepare the server

```sh
ssh root@<VPS IP>
apt update && apt install -y git ufw
curl -fsSL https://get.docker.com | sh
```

Open only SSH, HTTP and HTTPS:

```sh
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw --force enable
```

If the VPS has less than 4 GB RAM, add swap:

```sh
fallocate -l 3G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

## 3. Get the code

```sh
mkdir -p /var/www && cd /var/www
git clone https://github.com/zerodot-io/zerodot.git zerodot && cd zerodot
```

## 4. Settings

```sh
cp .env.example .env
sed -i "s|^ZERODOT_SECRET_KEY=.*|ZERODOT_SECRET_KEY=$(openssl rand -base64 32)|" .env
sed -i "s|^BETTER_AUTH_SECRET=.*|BETTER_AUTH_SECRET=$(openssl rand -base64 32)|" .env
sed -i "s|^ZERODOT_BASE_URL=.*|ZERODOT_BASE_URL=https://zerodot.example.com|" .env
sed -i "s|^ZERODOT_TRUST_PROXY=.*|ZERODOT_TRUST_PROXY=true|" .env
sed -i "s|^ZERODOT_BLOB_DIR=.*|ZERODOT_BLOB_DIR=/blobs|" .env
sed -i "s|^ZERODOT_DB_PASSWORD=.*|ZERODOT_DB_PASSWORD=$(openssl rand -hex 24)|" .env
sed -i "s|^ZERODOT_VALKEY_PASSWORD=.*|ZERODOT_VALKEY_PASSWORD=$(openssl rand -hex 24)|" .env
chmod 600 .env
```

Save a copy of `ZERODOT_SECRET_KEY` in a safe place. If you lose it, nobody can open the saved credentials.

`ZERODOT_DB_PASSWORD` and `ZERODOT_VALKEY_PASSWORD` protect the database and Valkey inside the Docker network. Postgres reads its password only at the first start. Set it before the first `docker compose up`.

### Change the database password of an older install

An install from before `ZERODOT_DB_PASSWORD` has the password `zerodot`. To change it:

```sh
NEW=$(openssl rand -hex 24)
docker compose exec postgres psql -U zerodot -c "alter user zerodot with password '$NEW'"
sed -i "s|^ZERODOT_DB_PASSWORD=.*|ZERODOT_DB_PASSWORD=$NEW|" .env
grep -q '^ZERODOT_DB_PASSWORD=' .env || echo "ZERODOT_DB_PASSWORD=$NEW" >> .env
docker compose up -d
```

To give Valkey a password, set `ZERODOT_VALKEY_PASSWORD` in `.env` and run `docker compose up -d`.

## 5. Bind the proxy to localhost

The compose file publishes port 3000. Docker skips `ufw` for published ports, so port 3000 would be open to the internet over plain HTTP. Bind it to localhost:

```sh
cat > docker-compose.override.yml <<'CONF'
services:
  proxy:
    ports: !override
      - "127.0.0.1:3000:3000"
CONF
```

If port 3000 is in use on the host, change the left side (for example `127.0.0.1:3100:3000`) and use the same port in step 7.

## 6. Pull and start

```sh
docker compose pull
docker compose up -d
docker compose ps
curl -sI http://127.0.0.1:3000/
```

The images come from GHCR. The first pull takes about 1 minute. To build on the server instead, run `docker compose up -d --build`. The first build takes about 10 minutes and needs 4 GB of RAM or more. All services must show `Up`. The `curl` command must answer `307` with `Location: /sign-in`.

## 7. Caddy

No Caddy on the host yet:

```sh
apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
apt update && apt install -y caddy
```

Put this in `/etc/caddy/Caddyfile`:

```caddy
zerodot.example.com {
	encode gzip
	reverse_proxy 127.0.0.1:3000 {
		flush_interval -1
	}
}
```

Caddy already runs on the host: add the same block to the end of its Caddyfile. If you use a `log` directive with a file, create the file and run `chown caddy:caddy` on it first. Without this, the reload fails.

`flush_interval -1` is for live event streams. Keep it.

Then load the new configuration:

```sh
caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy
```

## 8. First sign-in

1. Open `https://zerodot.example.com` and sign up. The first user is the instance admin.
2. Open **System > Instance** and turn **Public signup** off. Invited people can still join.

You can also set `ZERODOT_SIGNUP_DISABLED=true` in `.env`. Then signup stays off and the switch is locked. The emails in `ZERODOT_ADMIN_EMAILS` can still sign up, so you can start a server with signup off.

## Update

```sh
cd /var/www/zerodot && git fetch --tags && git checkout vX.Y.Z && docker compose pull && docker compose up -d
```

Replace `vX.Y.Z` with the release tag. The code is on a release tag, not on a branch, so `git pull` does not work. To update without these steps, run `zerodot update`.

### Fix blob permissions on an older install

An install from before the fix has a `blob-data` volume that is owned by root. A node that writes a file then fails with `EACCES: permission denied, mkdir '/blobs/<run id>'`. Change the owner one time, then restart:

```sh
docker compose run --rm --user root web chown -R node:node /blobs
docker compose up -d
```

If you mount a host folder for `/blobs` instead of the `blob-data` volume, Docker does not set its owner. Run `chown -R 1000:1000 <host folder>` on the host.

A new install does not need this. At start, web and worker log `blobs.not_writable` when `ZERODOT_BLOB_DIR` is not writable.

## Back up

```sh
docker compose exec -T postgres pg_dump -U zerodot zerodot | gzip > zerodot-$(date +%F).sql.gz
```

Also keep `.env`. To restore on a new server, use the same `ZERODOT_SECRET_KEY` and `BETTER_AUTH_SECRET`.

With Postgres outside Docker, run `pg_dump "$DATABASE_URL"` instead.

The script can do this on a timer: `--backup daily` (see [Backups and automatic updates](#backups-and-automatic-updates)).

## Move the database

From the Postgres container to Postgres on the server:

```sh
cd /var/www/zerodot
docker compose exec -T postgres pg_dump --no-owner --no-acl -U zerodot zerodot > zerodot.sql
docker compose stop web api worker
sudo -u postgres createuser -P zerodot_app && sudo -u postgres createdb -O zerodot_app zerodot_app
psql -h 127.0.0.1 -U zerodot_app zerodot_app < zerodot.sql
```

Then, in `.zerodot-install`, change `PG_MODE=docker` to `PG_MODE=host`. Run the script with the new database:

```sh
DATABASE_URL='postgres://zerodot_app:<password>@127.0.0.1:5432/zerodot_app' bash scripts/install.sh --update
```

## Notes

- Postgres and Valkey have no published ports.
- Keep `ZERODOT_ENABLE_EXECUTE_COMMAND=false` unless you trust everyone who can edit workflows.
- Run more code sandboxes with `SANDBOX_REPLICAS` in `.env`.
- Run more workers with `WORKER_REPLICAS` in `.env`, or more runs in each worker with `ZERODOT_WORKER_CONCURRENCY`.
