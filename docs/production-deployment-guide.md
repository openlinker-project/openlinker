# Production deployment guide

Install OpenLinker on your own server: one host, Docker, your own shop. For a
quick look with ready-made demo shops use the
[one-command demo](./one-command-demo-setup-guide.md) instead. On Windows follow
[Install on Windows](./windows-installation-guide.md).

Everything runs from one file, [`docker-compose.prod.yml`](../docker-compose.prod.yml):

| Service | What it does | Open to the network |
|---|---|---|
| `web` | the panel you open in the browser | `127.0.0.1:8090` only |
| `api` | the application itself | `127.0.0.1:3000` only |
| `worker` | syncs orders, stock and offers in the background | no |
| `migrate` | updates the database schema, then exits | no |
| `postgres`, `redis` | data and job queue | no |
| `backup` | copies the database every night | no |
| `caddy` (optional) | HTTPS for the panel and the API | ports 80 and 443 |

## 1. Before you start

- A Linux server with Docker and the Docker Compose plugin (2.24 or newer), and `git`.
  An amd64 server needs no other Docker plugin. An arm64 server also needs
  `buildx`, to build the images.
- Two host names on the **same domain** pointing at the server, for example
  `panel.example.com` and `api.example.com`.
- HTTPS. Browsers refuse the login cookies over plain HTTP everywhere except
  `localhost`. Use the built-in Caddy (step 4) or your own reverse proxy (step 5).

## 2. Settings

```bash
git clone https://github.com/openlinker-project/openlinker.git
cd openlinker
git checkout vX.Y.Z        # a version from the Releases page, not `main`
docker run --rm -v "${PWD}:/w" -w /w alpine:3.24 sh scripts/init-env.sh
```

The last command creates `.env` with all six secrets generated and prints the
password of the `admin` user. Open `.env` and set the three addresses. A missing
value stops the start, and the error names it.

> **Keep a copy of `.env` in a password manager, not only on this server.** The
> database backup does not contain it. Without
> `OPENLINKER_CREDENTIALS_ENCRYPTION_KEY` nobody can read the shop and account
> access data in a restored database, and it has to be entered again.

The line `COMPOSE_FILE=docker-compose.prod.yml` in `.env` makes every command
below use the production file. Without it Docker Compose picks up
`docker-compose.yml`, the development stack.

## 3. Try it on your own computer (optional)

No domain needed. Add `local` at the end of the command that creates `.env`, and
it fills in the addresses too. Then run `docker compose up -d` and open
<http://localhost:8090>.

## 4. First start, with the built-in HTTPS

Ports 80 and 443 must be free and reachable from the internet, otherwise Caddy
cannot get certificates.

```bash
docker compose --profile proxy up -d
```

If the version has ready-made images, Docker downloads them. If it has none,
Docker prints that the pull was denied and builds them on this server instead,
which takes several minutes and several GB of free memory.
Then check:

```bash
docker compose --profile proxy ps -a
```

`postgres`, `redis`, `api`, `worker` and `web` say `healthy`; `migrate` says
`Exited (0)`. Open your `WEB_URL` and log in as `admin` with
`OL_BOOTSTRAP_ADMIN_PASSWORD`.

To always include Caddy, add `COMPOSE_PROFILES=proxy` to `.env` and leave out
`--profile proxy` from the commands.

## 5. First start, with your own reverse proxy

```bash
docker compose up -d
```

Point your proxy at these two addresses. It must run on the same server, since
they listen on loopback only:

| Public address | Forward to |
|---|---|
| `WEB_URL` | `http://127.0.0.1:8090` |
| `API_URL` | `http://127.0.0.1:3000` |

If those ports are taken, change `WEB_HOST_PORT` and `API_HOST_PORT` in `.env`.

> Docker opens published ports past `ufw` and `firewalld`. Leave
> `OL_BIND_ADDRESS` at `127.0.0.1`.

## 6. Daily use

| I want to | Command |
|---|---|
| see what is running | `docker compose ps -a` |
| read the logs | `docker compose logs -f api worker` |
| apply a change in `.env` | `docker compose up -d` |
| stop everything, keep the data | `docker compose down` |

After a server restart everything starts again on its own, as long as Docker
starts with the system (`sudo systemctl enable docker`).

> **`docker compose down -v` deletes the database and all backups.**

Two values in `.env` are read only once. `OL_BOOTSTRAP_ADMIN_PASSWORD` counts
when the `admin` user is created; later change the password in the panel.
`POSTGRES_PASSWORD` counts when the database is created; to change it later, run
this first and then update `.env` and run `docker compose up -d`:

```bash
docker compose exec postgres psql -U postgres -c '\password postgres'
```

## 7. Backup

The `backup` service copies the database every night at 03:00 UTC and keeps 7
daily and 4 weekly copies. Times and counts can be changed in `.env`.

```bash
# make a copy right now
docker compose exec backup bash /scripts/pg-backup-once.sh
# list the copies
docker compose exec backup ls -lh /backups/daily /backups/weekly
# take them out of Docker
docker compose cp backup:/backups ./openlinker-backups
```

The copies are on the same server as the database, so a broken disk takes both.
Move them to another machine on a schedule, and keep `.env` separately from them.
What a backup does and does not contain:
[Backup and Restore](./operations/backup-and-restore.md).

## 8. Restore

The copy goes into a new database next to the current one, so you can go back if
something is wrong.

```bash
# 1. stop writing
docker compose stop api worker
# 2. create an empty database and load the chosen copy
docker compose exec postgres createdb -U postgres openlinker_restored
docker compose exec backup bash /scripts/pg-restore.sh /backups/daily/openlinker-YYYYMMDD-HHMMSS.dump openlinker_restored
```

3. Add `DB_DATABASE=openlinker_restored` to `.env`.
4. Run `docker compose up -d`. `migrate` brings the restored database up to the
   installed version, then `api` and `worker` start on it.
5. Log in and check your orders and connections. To go back, remove the
   `DB_DATABASE` line and run `docker compose up -d` again.

**On a new server:** do step 2 of this guide with the **old** `.env`, then load
the copy before the first full start:

```bash
docker compose up -d postgres backup
docker compose cp ./openlinker-YYYYMMDD-HHMMSS.dump backup:/tmp/restore.dump
docker compose exec backup bash /scripts/pg-restore.sh /tmp/restore.dump
docker compose up -d
```

## 9. Upgrade

Check first that `.env` has the line `COMPOSE_FILE=docker-compose.prod.yml`, and
add it if it is missing. Without it the last command below starts the development
stack instead of upgrading yours.

```bash
docker compose exec backup bash /scripts/pg-backup-once.sh
git fetch --tags
git checkout vX.Y.Z
docker compose up -d
```

Read the release notes first and compare `.env.prod.example` with your `.env`
for new settings. `migrate` runs before the new version starts; if it fails,
`api` and `worker` do not start and `docker compose logs migrate` says why.

There is no downgrade of the database. To go back, check out the previous
version and restore the copy made in the first line.

## 10. Build it yourself, or check what you downloaded

`docker compose up -d --build` builds both images from the files you checked out
instead of using the published ones. How to verify the signature of a published
image: [RELEASING.md](../RELEASING.md#published-images).

## 11. When something is wrong

| What you see | Why, and what to do |
|---|---|
| `required variable X is missing a value` | Fill in `X` in `.env`. |
| Login shows a network error | `WEB_URL` or `API_URL` differs from the real address. Correct it and run `docker compose up -d`. |
| Logged out after refreshing the page | `OL_COOKIE_DOMAIN` is not the shared part of both addresses, or the site is not on HTTPS. |
| `migrate` ends with `password authentication failed` | `POSTGRES_PASSWORD` changed after the first start, see section 6. |
| Caddy gets no certificate | The names do not point at this server yet, or port 80 or 443 is closed. See `docker compose logs caddy`. |
| `address already in use` | Another program uses the port. Change `WEB_HOST_PORT` / `API_HOST_PORT`, or use your own proxy instead of Caddy. |
