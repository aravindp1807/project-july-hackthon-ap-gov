# GODAVARI SURAKSHA

Crowd density · ambulance routing · missing-person reunification (Godavari Pushkaralu).
React + OpenStreetMap website · one Python file (`backend/main.py`) · PostgreSQL in a Docker container. No paid services, no API keys.

## Run everything (needs only Docker)

    docker compose up --build

First time takes ~2 minutes. Open **http://localhost:8088** and sign in.
Background: `docker compose up --build -d` · Stop: `docker compose down` (data is kept).

## Sample logins (change them in Admin -> users)

| Role | Username | Password | Can do |
|---|---|---|---|
| Admin | admin | admin123 | everything, manage users, add ghats/ambulances/facilities |
| Police | police | police123 | dispatch, missing/found, confirm reunification, traffic, analytics |
| Medical | medical | medical123 | dispatch, ambulances, hospitals, analytics |
| Volunteer | volunteer | volunteer123 | map, register missing/found persons, propose a match |

Permissions are enforced by the server, not just hidden in the menu.

## The ONE setting: `.env` (next to docker-compose.yml)

    DATA_MODE=demo    # fake ghats/ambulances, crowd moves by itself
    DATA_MODE=real    # empty; only data you add

Edit it, then `docker compose up -d`. Both modes use separate schemas (`demo` / `real`) in the same database, so nothing is lost when switching.
Other lines: `DB_PORT=54329` (Postgres on your PC), `APP_PORT=8088` (website), `POSTGRES_PASSWORD`, `SECRET_KEY` (change it),
`SHOW_SAMPLE_LOGINS` (false for real use), `INGEST_KEY` (optional, for CCTV/sensor software).

## Database

Container `gs-db` (Postgres 16), data in Docker volume `gs_pgdata`, reachable at `localhost:54329` (user `gs`, db `godavari`).
Backup: `docker exec gs-db pg_dump -U gs godavari > backup.sql` · Wipe everything: `docker compose down -v`

## Going real
1. `DATA_MODE=real`, `docker compose up -d`, sign in as admin, change all four passwords, set `SHOW_SAMPLE_LOGINS=false`.
2. Admin -> ghats / facilities / ambulances: add surveyed data (or import CSV / GeoJSON / OSM).
3. Crowd counts: `POST /api/crowd/ingest`, header `X-Ingest-Key: <INGEST_KEY>`, body `[{"ghat_id":"...","estimated_people":1234}]` (ids from `GET /api/state`). Counts only, no images.
4. Use HTTPS if public: missing-person records are sensitive.

## Developing without rebuilding
`docker compose up -d db` -> `pip install -r backend/requirements.txt && python backend/main.py` -> `cd frontend && npm install && npm run dev` (http://localhost:5173).
Map tiles, routing (OSRM) and OSM import use free public OpenStreetMap services and need internet; self-host OSRM for the real event.
