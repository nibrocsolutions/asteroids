# Asteroids

A fan-made copy of the 1979 arcade game. You aim, you thrust, you fire. Large rocks split into medium ones, medium into small, and a saucer comes through when the wave has gone on long enough. It is not affiliated with Atari.

Built the same way as [Chainline](https://github.com/nibrocsolutions/dolfgame): one Python container, SQLite on a Docker volume, and a page served by that same container. The phone is the aim stick, the thrust button, and the fire button. The rocks fly in the browser.

Asteroids listens on **port 8099**, so it can sit next to Chainline on 8098.

## Quick start

```bash
git clone https://github.com/nibrocsolutions/asteroids.git
cd asteroids
docker compose up -d --build
```

On the phone, join the same Wi-Fi as the machine and open `http://<host-ip>:8099`. After you pull, rebuild this same container and reload the tab:

```bash
git pull && docker compose up -d --build
```

Safari on an iPhone plays the cabinet from that page. The first tap clicks. The ring/silent switch has to be off, or the page stays quiet.

Add it to the home screen (Safari: Share → Add to Home Screen, Chrome: menu → Add to Home screen) and it opens like an app.

### Useful commands

```bash
docker compose logs -f
git pull && docker compose up -d --build
docker compose down
```

`docker compose down` keeps the `asteroids-data` volume. Add `-v` only when you mean to erase the high scores.

## What you can do

- Sign a name. The phone remembers it. Each name keeps its best score and its games.
- Open `/admin` to see every pilot, open a name's games, and remove a score or a pilot. Export downloads the cabinet. Import replaces every pilot and every score with that file.
- Clear a wave. The next one brings more rocks, up to eleven.
- A saucer crosses the field. The big one is worth 200 and shoots wild. The small one is worth 1,000 and aims. Past 40,000 the saucer is always the small one.
- Every 10,000 points earns another ship.
- Hyper jumps you somewhere else. Some jumps explode on the way out, and a jump into a rock does too. A crowded sky is safer than an empty one.

## Controls

- The stick aims the ship, the same way Chainline's stick aims a throw. Up the stick points up. Aiming does not move the ship.
- Thrust is its own button. Hold it and the Power bar fills. Let go and the ship keeps its drift.
- Fire shoots the way the ship is pointing. Four shots can be out at once. Hold Fire and it keeps shooting.
- Hyper jumps.
- Keyboard: arrows aim, J or Space fires, A and D turn, W thrusts, H jumps, P pauses.

## Sounds

Nothing is loaded from the internet. The page builds the cabinet's noises as it runs, from the circuits on the 1979 board: the heartbeat that speeds up as the wave goes on, the shot that sweeps down, the saucer's warble, the thrust roar, the three sizes of blast, and the extra-ship beep.

## Local development

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
mkdir -p data
DATA_DIR=./data uvicorn app.main:app --reload --host 0.0.0.0 --port 8099
```

Tests:

```bash
pytest
```

## API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Health check |
| POST | `/api/pilots` | Find a pilot by name, or add one |
| GET | `/api/home?pilot_id=` | That pilot, and the high scores |
| GET | `/api/board` | Top ten scores |
| POST | `/api/scores` | Save a finished game |
| GET | `/admin` | Every pilot, and a file of the cabinet |
| GET | `/api/admin/players` | Pilots, with games, best, and last score |
| GET | `/api/admin/pilots/{id}/scores` | That pilot's scores |
| DELETE | `/api/admin/pilots/{id}` | Remove a pilot and that pilot's scores |
| DELETE | `/api/admin/scores/{id}` | Remove one score |
| GET | `/api/admin/export` | Download every pilot and every score |
| POST | `/api/admin/import` | Replace the cabinet with an Asteroids file |

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATA_DIR` | `./data` locally, `/data` in Docker | SQLite directory |
| `PORT` | `8099` | HTTP port |
| `DATABASE_URL` | `sqlite:///{DATA_DIR}/asteroids.db` | Override the database |
| `TZ` | `America/New_York` in Docker | Clock inside the container |

## Notes

- Anyone who can open the address can play, and anyone who can open it can post a score under a name. `/admin` is open the same way. Keep it on your home network.
- The phone has to reach the machine. On the same Wi-Fi, use that machine's address.
- Scores live in SQLite. The phone only remembers the pilot id and whether sound is on.
- The image is the multi-arch `python:3.12-slim` image, so it runs on a 64-bit Raspberry Pi and on a normal PC.

## Project layout

```
├── Dockerfile
├── docker-compose.yml
├── app/
│   ├── main.py
│   ├── api/routes.py
│   └── static/
│       ├── js/sim.js
│       ├── js/sound.js
│       ├── js/app.js
│       └── js/admin.js
└── tests/
```
