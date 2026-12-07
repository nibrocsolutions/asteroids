from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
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
