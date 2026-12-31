# Install on Windows

OpenLinker on a Windows computer, in Docker Desktop. Every command below is typed
into PowerShell, in this order.

Use this to try OpenLinker out or to run it on one office computer. Docker Desktop
starts only after somebody signs in to Windows, so for an installation that must
work day and night use a [Linux server](./production-deployment-guide.md).

## 1. Before you start

- Windows 10 or 11, 64-bit, with about 8 GB of memory or more.
- [Docker Desktop](https://www.docker.com/products/docker-desktop/), installed with
  the default settings and running. Larger companies need a paid Docker plan.
- [Git for Windows](https://git-scm.com/download/win), with the default settings.

Check that both answer:

```powershell
docker compose version
git --version
```

## 2. Download and set up

```powershell
cd $HOME
git clone https://github.com/openlinker-project/openlinker.git
cd openlinker
git checkout vX.Y.Z
docker run --rm -v "${PWD}:/w" -w /w alpine:3.24 sh scripts/init-env.sh local
```

Replace `vX.Y.Z` with the newest version from the
[Releases page](https://github.com/openlinker-project/openlinker/releases).

The last command creates the settings file `.env`, generates every password and
prints the one for the `admin` user. Write it down.

> **Keep a copy of `.env` somewhere else, for example in a password manager.** If
> it is lost, nobody can read the shop access data in your backups.

## 3. Start

```powershell
docker compose up -d
```

If the version has ready-made images, Docker downloads them. If it has none,
Docker prints that the pull was denied and builds them here, which takes several
minutes. Then check:

```powershell
docker compose ps -a
```

`postgres`, `redis`, `api`, `worker` and `web` say `healthy`, `backup` says `Up`
and `migrate` says `Exited (0)`. Open <http://localhost:8090> and log in as
`admin` with the password from step 2.

This works in a browser on the same computer only. To reach the panel from other
computers you need a domain and HTTPS, as in the
[Linux guide](./production-deployment-guide.md#1-before-you-start).

## 4. Daily use

Open PowerShell in the folder first: `cd $HOME\openlinker`.

| I want to | Command |
|---|---|
| see what is running | `docker compose ps -a` |
| read the logs | `docker compose logs -f api worker` |
| stop everything, keep the data | `docker compose down` |
| start again | `docker compose up -d` |
| make a backup now | `docker compose exec backup bash /scripts/pg-backup-once.sh` |
| copy the backups to a folder | `docker compose cp backup:/backups .\openlinker-backups` |

After a restart of the computer OpenLinker starts together with Docker Desktop. In
Docker Desktop turn on **Settings > General > Start Docker Desktop when you sign
in**.

> **`docker compose down -v` deletes the database and all backups.**

[Restoring a backup](./production-deployment-guide.md#8-restore) and
[upgrading](./production-deployment-guide.md#9-upgrade) work as on Linux, with the
same commands.

## 5. When something is wrong

| What you see | Why, and what to do |
|---|---|
| `error during connect` or `cannot find the file specified` | Docker Desktop is not running. Start it and wait until it says it is running. |
| `no configuration file provided` | You are in another folder. Run `cd $HOME\openlinker` first. |
| `ports are not available` or `port is already allocated` | Another program uses the port. Set `WEB_HOST_PORT` or `API_HOST_PORT` in `.env`, and the same port in `WEB_URL` or `API_URL`. |
| `web` or `backup` keeps restarting, the log says `not found` or `\r` | The scripts have Windows line endings. Clone the newest version into a new folder. You need to do this only once. |
| Login shows a network error | Open the panel at exactly the address in `WEB_URL`. |
| The build stops or the computer freezes | Not enough memory. Close other programs and run `docker compose up -d` again. |
