import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def client():
    from app.database import Base, engine
    from app.main import app

    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    with TestClient(app) as test_client:
        yield test_client


def test_health(client):
    assert client.get("/api/health").json() == {"ok": True}


def test_the_same_name_comes_back(client):
    first = client.post("/api/pilots", json={"name": "Ada"})
    assert first.status_code == 201
    assert first.json()["name"] == "Ada"
    again = client.post("/api/pilots", json={"name": " ada "})
    assert again.status_code == 200
    assert again.json()["id"] == first.json()["id"]
    assert again.json()["name"] == "Ada"


def test_a_blank_name_is_refused(client):
    refused = client.post("/api/pilots", json={"name": "   "})
    assert refused.status_code == 422
    long = client.post("/api/pilots", json={"name": "x" * 17})
    assert long.status_code == 422


def test_scores_rank_and_keep_the_best(client):
    ada = client.post("/api/pilots", json={"name": "Ada"}).json()["id"]
    bea = client.post("/api/pilots", json={"name": "Bea"}).json()["id"]
    low = client.post("/api/scores", json={"pilot_id": ada, "score": 1500, "wave": 2})
    assert low.status_code == 200
    assert low.json()["place"] == 1
    high = client.post("/api/scores", json={"pilot_id": bea, "score": 12000, "wave": 4})
    assert high.json()["place"] == 1
    tied = client.post("/api/scores", json={"pilot_id": ada, "score": 12000, "wave": 5})
    assert tied.json()["place"] == 1
    assert tied.json()["best"] == 12000
    home = client.get("/api/home", params={"pilot_id": ada}).json()
    assert home["pilot"]["games"] == 2
    assert home["pilot"]["best"] == 12000
    assert [row["name"] for row in home["board"][:2]] == ["Bea", "Ada"]
    assert home["board"][0]["place"] == 1
    assert home["board"][1]["place"] == 1
    assert home["board"][2]["place"] == 3
    assert home["board"][2]["score"] == 1500
    missing = client.get("/api/home", params={"pilot_id": 999})
    assert missing.status_code == 404
    refused = client.post("/api/scores", json={"pilot_id": ada, "score": -1, "wave": 1})
    assert refused.status_code == 422
    huge = client.post("/api/scores", json={"pilot_id": ada, "score": 1_000_000, "wave": 1})
    assert huge.status_code == 422
    assert client.post("/api/scores", json={"pilot_id": 999, "score": 10, "wave": 1}).status_code == 404


def test_admin_lists_pilots_and_can_remove_them(client):
    ada = client.post("/api/pilots", json={"name": "Ada"}).json()["id"]
    bea = client.post("/api/pilots", json={"name": "Bea"}).json()["id"]
    client.post("/api/scores", json={"pilot_id": ada, "score": 1500, "wave": 2})
    kept = client.post("/api/scores", json={"pilot_id": ada, "score": 9000, "wave": 4}).json()
    client.post("/api/scores", json={"pilot_id": bea, "score": 400, "wave": 1})
    roster = client.get("/api/admin/players")
    assert roster.status_code == 200
    body = roster.json()
    assert body["summary"] == {"pilots": 2, "games": 3, "record": 9000}
    assert [row["name"] for row in body["pilots"]] == ["Ada", "Bea"]
    ada_row = body["pilots"][0]
    assert ada_row["games"] == 2
    assert ada_row["best"] == 9000
    assert ada_row["last_score"] == 9000
    assert ada_row["last_wave"] == 4
    scores = client.get(f"/api/admin/pilots/{ada}/scores").json()
    assert [row["score"] for row in scores["scores"]] == [9000, 1500]
    removed = client.delete(f"/api/admin/scores/{kept['id']}")
    assert removed.status_code == 200
    assert removed.json()["pilot"]["best"] == 1500
    assert removed.json()["pilot"]["games"] == 1
    assert client.delete("/api/admin/scores/999").status_code == 404
    gone = client.delete(f"/api/admin/pilots/{bea}")
    assert gone.status_code == 200
    left = client.get("/api/admin/players").json()
    assert [row["name"] for row in left["pilots"]] == ["Ada"]
    assert left["summary"]["games"] == 1
    assert client.delete("/api/admin/pilots/999").status_code == 404
    assert client.get("/api/admin/pilots/999/scores").status_code == 404


def test_admin_export_roundtrips_and_rejects_another_game(client):
    ada = client.post("/api/pilots", json={"name": "Ada"}).json()["id"]
    client.post("/api/scores", json={"pilot_id": ada, "score": 2200, "wave": 3})
    exported = client.get("/api/admin/export")
    assert exported.status_code == 200
    assert "asteroids-backup.json" in exported.headers["content-disposition"]
    payload = exported.json()
    assert payload["app"] == "asteroids"
    assert payload["pilots"][0]["name"] == "Ada"
    assert payload["scores"][0]["score"] == 2200
    client.post("/api/pilots", json={"name": "Bea"})
    restored = client.post("/api/admin/import", json=payload)
    assert restored.status_code == 200
    assert restored.json() == {"ok": True, "pilots": 1, "scores": 1}
    roster = client.get("/api/admin/players").json()
    assert [row["name"] for row in roster["pilots"]] == ["Ada"]
    assert roster["pilots"][0]["id"] == payload["pilots"][0]["id"]
    assert roster["pilots"][0]["best"] == 2200
    fresh = client.post("/api/pilots", json={"name": "Bea"})
    assert fresh.status_code == 201
    assert fresh.json()["id"] != roster["pilots"][0]["id"]
    refused = client.post("/api/admin/import", json={"app": "chainline", "players": [], "rounds": []})
    assert refused.status_code == 400
    orphan = client.post("/api/admin/import", json={
        "app": "asteroids",
        "pilots": [{"id": 1, "name": "Ada"}],
        "scores": [{"id": 1, "pilot_id": 9, "score": 10, "wave": 1}],
    })
    assert orphan.status_code == 400
    assert client.get("/api/admin/players").json()["summary"]["pilots"] == 2


def test_the_admin_page_lists_pilots(client):
    page = client.get("/admin")
    assert page.status_code == 200
    assert "Asteroids admin" in page.text
    assert "/static/js/admin.js" in page.text
    script = client.get("/static/js/admin.js").text
    assert "/api/admin/players" in script
    assert "data-pilot" in script
    assert 'href="/admin">Admin' in client.get("/static/js/app.js").text


def test_the_page_has_the_stick_and_the_fire_button(client):
    page = client.get("/").text
    script = client.get("/static/js/app.js").text
    sound = client.get("/static/js/sound.js").text
    assert "Asteroids" in page
    assert "/static/js/app.js" in page
    assert 'id="aim"' in script
    assert 'id="fire"' in script
    assert ">Fire<" in script
    assert "ArrowLeft" in script
    assert "KeyJ" in script
    assert "Space" in script
    assert "820" in sound
    assert "82" in sound
    assert "3000" in sound
    assert "5.75" in sound


def test_the_cabinet_rules_and_the_sound_board():
    root = Path(__file__).resolve().parents[1]
    completed = subprocess.run(
        ["node", "--test", str(root / "tests" / "game.test.mjs")],
        cwd=root,
        check=False,
        capture_output=True,
        text=True,
    )
    assert completed.returncode == 0, completed.stdout + completed.stderr
