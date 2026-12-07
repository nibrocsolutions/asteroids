import json
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field, ValidationError, field_validator
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Pilot, Score

router = APIRouter(prefix="/api")


class PilotIn(BaseModel):
    name: str

    @field_validator("name")
    @classmethod
    def clean(cls, value: str) -> str:
        cleaned = " ".join(value.split())
        if not cleaned or len(cleaned) > 16:
            raise ValueError("Use 1 to 16 characters.")
        return cleaned


class ScoreIn(BaseModel):
    pilot_id: int
    score: int = Field(ge=0, le=999999)
    wave: int = Field(ge=1, le=40)


def stamp(value: datetime) -> str:
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.isoformat()


def pilot_json(pilot: Pilot) -> dict:
    return {
        "id": pilot.id,
        "name": pilot.name,
        "best": pilot.best_score or 0,
        "games": pilot.games or 0,
    }


def board_rows(db: Session, limit: int = 10) -> list[dict]:
    rows = db.execute(
        select(Score, Pilot)
        .join(Pilot, Score.pilot_id == Pilot.id)
        .order_by(Score.points.desc(), Score.created_at.asc())
        .limit(limit)
    ).all()
    ranked = []
    place = 0
    seen = 0
    last = None
    for score, pilot in rows:
        seen += 1
        if score.points != last:
            place = seen
            last = score.points
        ranked.append({
            "place": place,
            "pilot_id": pilot.id,
            "name": pilot.name,
            "score": score.points,
            "wave": score.wave,
            "when": stamp(score.created_at),
        })
    return ranked


def rank_of(db: Session, points: int) -> int:
    better = db.scalar(select(func.count()).select_from(Score).where(Score.points > points))
    return int(better or 0) + 1


@router.get("/health")
def health() -> dict:
    return {"ok": True}


@router.post("/pilots")
def save_pilot(body: PilotIn, db: Session = Depends(get_db)):
    key = body.name.casefold()
    found = db.scalar(select(Pilot).where(Pilot.name_key == key))
    if found:
        return JSONResponse(pilot_json(found), status_code=200)
    pilot = Pilot(name=body.name, name_key=key, best_score=0, games=0)
    db.add(pilot)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        found = db.scalar(select(Pilot).where(Pilot.name_key == key))
        if found:
            return JSONResponse(pilot_json(found), status_code=200)
        raise
    db.refresh(pilot)
    return JSONResponse(pilot_json(pilot), status_code=201)


@router.get("/home")
def home(pilot_id: int, db: Session = Depends(get_db)) -> dict:
    pilot = db.get(Pilot, pilot_id)
    if not pilot:
        raise HTTPException(status_code=404, detail="No pilot by that id.")
    return {"pilot": pilot_json(pilot), "board": board_rows(db)}


@router.get("/board")
def board(db: Session = Depends(get_db)) -> dict:
    return {"scores": board_rows(db)}


@router.post("/scores")
def save_score(body: ScoreIn, db: Session = Depends(get_db)) -> dict:
    pilot = db.get(Pilot, body.pilot_id)
    if not pilot:
        raise HTTPException(status_code=404, detail="No pilot by that id.")
    row = Score(pilot_id=pilot.id, points=body.score, wave=body.wave)
    pilot.games = (pilot.games or 0) + 1
    if body.score > (pilot.best_score or 0):
        pilot.best_score = body.score
    db.add(row)
    db.commit()
    db.refresh(row)
    db.refresh(pilot)
    return {
        "id": row.id,
        "place": rank_of(db, row.points),
        "best": pilot.best_score,
        "score": row.points,
        "wave": row.wave,
    }


def clean_name(value: object) -> str:
    if not isinstance(value, str):
        raise HTTPException(status_code=400, detail="Use 1 to 16 characters.")
    try:
        return PilotIn(name=value).name
    except ValidationError:
        raise HTTPException(status_code=400, detail="Use 1 to 16 characters.") from None


def as_int(value: object, label: str, minimum: int = 0, maximum: int | None = None) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise HTTPException(status_code=400, detail=f"{label} is missing.")
    if value < minimum or (maximum is not None and value > maximum):
        raise HTTPException(status_code=400, detail=f"{label} is missing.")
    return value


def parse_time(value: object, fallback: datetime) -> datetime:
    if value is None or value == "":
        return fallback
    if not isinstance(value, str):
        raise HTTPException(status_code=400, detail="A time in that file is not a time.")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise HTTPException(status_code=400, detail="A time in that file is not a time.") from None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed


def refresh_pilot(db: Session, pilot: Pilot) -> None:
    rows = db.scalars(select(Score).where(Score.pilot_id == pilot.id)).all()
    pilot.games = len(rows)
    pilot.best_score = max((row.points for row in rows), default=0)


def score_json(score: Score) -> dict:
    return {
        "id": score.id,
        "pilot_id": score.pilot_id,
        "score": score.points,
        "wave": score.wave,
        "when": stamp(score.created_at),
    }


def roster(db: Session) -> dict:
    pilots = db.scalars(select(Pilot).order_by(Pilot.name_key, Pilot.id)).all()
    scores = db.scalars(select(Score).order_by(Score.created_at.desc(), Score.id.desc())).all()
    latest: dict[int, Score] = {}
    for score in scores:
        latest.setdefault(score.pilot_id, score)
    record = db.scalar(select(func.max(Score.points)))
    rows = []
    for pilot in pilots:
        last = latest.get(pilot.id)
        rows.append({
            **pilot_json(pilot),
            "created_at": stamp(pilot.created_at),
            "last_score": last.points if last else None,
            "last_wave": last.wave if last else None,
            "last_at": stamp(last.created_at) if last else None,
        })
    return {
        "summary": {
            "pilots": len(pilots),
            "games": len(scores),
            "record": int(record) if record is not None else None,
        },
        "pilots": rows,
    }


def export_payload(db: Session) -> dict:
    pilots = db.scalars(select(Pilot).order_by(Pilot.id)).all()
    scores = db.scalars(select(Score).order_by(Score.id)).all()
    return {
        "app": "asteroids",
        "pilots": [
            {
                "id": pilot.id,
                "name": pilot.name,
                "best": pilot.best_score or 0,
                "games": pilot.games or 0,
                "created_at": stamp(pilot.created_at),
            }
            for pilot in pilots
        ],
        "scores": [
            {
                "id": score.id,
                "pilot_id": score.pilot_id,
                "score": score.points,
                "wave": score.wave,
                "created_at": stamp(score.created_at),
            }
            for score in scores
        ],
    }


def import_backup(db: Session, body: dict) -> dict:
    if body.get("app") not in (None, "asteroids"):
        raise HTTPException(status_code=400, detail="That file is not an Asteroids backup.")
    raw_pilots = body.get("pilots")
    raw_scores = body.get("scores")
    if not isinstance(raw_pilots, list) or not isinstance(raw_scores, list):
        raise HTTPException(status_code=400, detail="That file is not an Asteroids backup.")
    now = datetime.now(timezone.utc)
    pilots: list[dict] = []
    seen_ids: set[int] = set()
    seen_names: set[str] = set()
    for item in raw_pilots:
        if not isinstance(item, dict):
            raise HTTPException(status_code=400, detail="That file is not an Asteroids backup.")
        pilot_id = as_int(item.get("id"), "A pilot id", minimum=1)
        if pilot_id in seen_ids:
            raise HTTPException(status_code=400, detail="Those pilot ids match.")
        seen_ids.add(pilot_id)
        name = clean_name(item.get("name"))
        if name.casefold() in seen_names:
            raise HTTPException(status_code=400, detail="That name is already taken.")
        seen_names.add(name.casefold())
        pilots.append({
            "id": pilot_id,
            "name": name,
            "name_key": name.casefold(),
            "best_score": 0,
            "games": 0,
            "created_at": parse_time(item.get("created_at"), now),
        })
    pilot_ids = {pilot["id"] for pilot in pilots}
    scores: list[dict] = []
    seen_scores: set[int] = set()
    for item in raw_scores:
        if not isinstance(item, dict):
            raise HTTPException(status_code=400, detail="That file is not an Asteroids backup.")
        score_id = as_int(item.get("id"), "A score id", minimum=1)
        if score_id in seen_scores:
            raise HTTPException(status_code=400, detail="Those score ids match.")
        seen_scores.add(score_id)
        pilot_id = as_int(item.get("pilot_id"), "A pilot id", minimum=1)
        if pilot_id not in pilot_ids:
            raise HTTPException(status_code=400, detail="A score points at a pilot who is not in the file.")
        created = parse_time(item.get("created_at"), now)
        scores.append({
            "id": score_id,
            "pilot_id": pilot_id,
            "points": as_int(item.get("score"), "A score", maximum=999999),
            "wave": as_int(item.get("wave"), "A wave", minimum=1, maximum=40),
            "created_at": created,
        })
    db.execute(delete(Score))
    db.execute(delete(Pilot))
    stored = []
    for pilot in pilots:
        row = Pilot(**pilot)
        db.add(row)
        stored.append(row)
    db.flush()
    by_pilot: dict[int, list[int]] = {}
    for record in scores:
        db.add(Score(**record))
        by_pilot.setdefault(record["pilot_id"], []).append(record["points"])
    for pilot in stored:
        points = by_pilot.get(pilot.id, [])
        pilot.games = len(points)
        pilot.best_score = max(points) if points else 0
    db.commit()
    return {"ok": True, "pilots": len(pilots), "scores": len(scores)}


@router.get("/admin/players")
def admin_players(db: Session = Depends(get_db)) -> dict:
    return roster(db)


@router.get("/admin/pilots/{pilot_id}/scores")
def admin_pilot_scores(pilot_id: int, db: Session = Depends(get_db)) -> dict:
    pilot = db.get(Pilot, pilot_id)
    if not pilot:
        raise HTTPException(status_code=404, detail="No pilot by that id.")
    scores = db.scalars(
        select(Score)
        .where(Score.pilot_id == pilot.id)
        .order_by(Score.created_at.desc(), Score.id.desc())
    ).all()
    return {"pilot": pilot_json(pilot), "scores": [score_json(score) for score in scores]}


@router.delete("/admin/pilots/{pilot_id}")
def admin_delete_pilot(pilot_id: int, db: Session = Depends(get_db)) -> dict:
    pilot = db.get(Pilot, pilot_id)
    if not pilot:
        raise HTTPException(status_code=404, detail="No pilot by that id.")
    db.execute(delete(Score).where(Score.pilot_id == pilot.id))
    db.delete(pilot)
    db.commit()
    return {"ok": True}


@router.delete("/admin/scores/{score_id}")
def admin_delete_score(score_id: int, db: Session = Depends(get_db)) -> dict:
    score = db.get(Score, score_id)
    if not score:
        raise HTTPException(status_code=404, detail="No such score.")
    pilot = db.get(Pilot, score.pilot_id)
    db.delete(score)
    db.flush()
    if pilot:
        refresh_pilot(db, pilot)
    db.commit()
    if pilot:
        db.refresh(pilot)
    return {"ok": True, "pilot": pilot_json(pilot) if pilot else None}


@router.get("/admin/export")
def admin_export(db: Session = Depends(get_db)) -> Response:
    payload = json.dumps(export_payload(db), indent=2)
    return Response(
        content=payload,
        media_type="application/json",
        headers={"Content-Disposition": 'attachment; filename="asteroids-backup.json"'},
    )


@router.post("/admin/import")
async def admin_import(request: Request, db: Session = Depends(get_db)) -> dict:
    try:
        body = await request.json()
    except json.JSONDecodeError:
        raise HTTPException(status_code=400, detail="That file is not JSON.") from None
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="That file is not an Asteroids backup.")
    return import_backup(db, body)
