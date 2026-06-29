This project contains the web client (<https://loved.sh>), API server (<https://loved.sh/api>), and related tools for osu!'s [Project Loved](https://osu.ppy.sh/wiki/Project_Loved). See [Hiviexd/loved-script](https://github.com/Hiviexd/loved-script) for more management tools.

## Development with Docker

The provided Docker Compose configuration sets up a development environment with the client, API, MySQL, and Nginx. By default, Nginx is exposed to the host on port 8080, and MySQL on port 3306 (see [§ Environment variables](#environment-variables)).

### Environment variables

Two sets of environment variables are available at `.env` and `server/.env`. The former can be used to configure the Docker Compose environment, and the latter can be used to configure the API server.

During the containers' startup, each file will be created with a default configuration if it doesn't already exist. API server variables under "API server options" and "MySQL connection options" are overridden by the container.

### omc-api (compliance)

Compliance checks call [omc-api](https://github.com/hburn7/omc-api), a **git submodule** at `omc-api/`. It starts with the rest of the Docker stack.

After cloning project-loved, initialize the submodule:

```
npm run submodules
```

Or clone with submodules in one step:

```
git clone --recurse-submodules <this-repo-url>
```

The Docker `setup` service also runs `git submodule update --init omc-api` when `.git` is available.

Configure omc in `server/.env` only (the omc-api container also reads this file):

| Variable | Purpose |
|----------|---------|
| `OMC_API_URL=http://omc-api:8080` | Loved → omc on the Docker network (port **8080 inside**, not 8082) |
| `OMC_API_KEY` | Loved sends this as `X-Api-Key` |
| `API_KEY_SECRET` | Same value as `OMC_API_KEY`; omc-api validates against this |
| `OSU_CLIENT_ID`, `OSU_CLIENT_SECRET` | Shared with Loved for osu! API access |

Host port **8082** (`DOCKER_EXTERNAL_OMC_PORT` in root `.env`) is only for curl/debug from your machine — not for `OMC_API_URL`.

Start the stack:

```
docker compose up --build
```

App: http://localhost:8080 — omc-api (debug): http://localhost:8082

**Updating omc-api** to a newer upstream revision:

```
git submodule update --remote omc-api
docker compose build omc-api
docker compose restart omc-api api
```

Commit the updated submodule pointer in project-loved when you want the team to use that revision:

```
git add omc-api && git commit -m "Bump omc-api submodule"
```

### Live data

Regular database exports are posted to <https://archive.loved.sh>. They can be imported with the following command. **This will drop and re-create all tables!**

```
docker compose run --rm database import [<export URL>]
```

This will be run automatically to get the latest live data on the first run of the database container.

### Creating an admin user

```
docker compose run --rm api build/bin/create-admin.js <osu! username>
```

### Translations

Translations need to be extracted from the app and recompiled whenever English strings change.

```
docker compose run --rm assets sh -c 'npm run extract-translations && npm run compile-translations'
```

### Database migrations

`server/migrations` contains SQL to create the `project_loved` database schema. There are no backward migrations. Normally, running all migrations is not necessary, because the live data import on first run will create an up-to-date schema.

### Bridge package

The `bridge` directory contains a package required by both the client and server. You will need to rebuild it yourself if changes are made:

```
docker compose run --rm assets sh -c 'cd /app/bridge && npm install && npm run build-no-lint'
```

...and reinstall it in `client` and `server`, if its dependencies change:

```
docker compose run --rm assets npm install
docker compose run --rm api npm install
```

## Deployment

The `build.sh` script's `publish` target can be used to help automate deployments. Please read the script for more details.

### Dependencies

- [Node.js](https://nodejs.org/en/download/) 18
- [MySQL](https://dev.mysql.com/downloads/mysql/) 8

### Client

- `./build.sh client`

The built webpage will be in `client/build`; it's an SPA.

### Server

- `./build.sh server`
- Copy `.env.example` to `.env` and fill in the options, or export the environment variables separately
- Run the server: `NODE_ENV=production server/build/bin/server.js`

Request paths under `/api` should proxy to the server, paths exactly matching files should serve the files, and everything else should serve the client's `index.html`. See `docker/nginx.conf` for additional recommended configuration (but keep in mind that it's set up for a development environment).

Also note that the `loved-bridge` package is installed from `../bridge`, so it will need to be deployed either at that path or at the target of a symbolic link from that path.
