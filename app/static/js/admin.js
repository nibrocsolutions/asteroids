const totals = document.querySelector("#totals");
const rows = document.querySelector("#rows");
const err = document.querySelector("#err");
const ok = document.querySelector("#ok");

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

function when(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function points(value) {
  if (value == null) return "—";
  return Number(value).toLocaleString("en-US");
}

function trashButton(attrs, label) {
  return `<button class="trash" type="button" ${attrs} aria-label="${esc(label)}"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M9 3h6l1 2h5v2H3V5h5l1-2zm-1 6h2v10H8V9zm4 0h2v10h-2V9zm4 0h2v10h-2V9zM6 9h12l-1 12H7L6 9z"/></svg></button>`;
}

function lastLine(pilot) {
  if (pilot.last_score == null) return "—";
  return `${points(pilot.last_score)} · wave ${pilot.last_wave}`;
}

async function load() {
  showRoster();
  const response = await fetch("/api/admin/players");
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    err.textContent = typeof body.detail === "string" ? body.detail : "The cabinet did not answer.";
    return;
  }
  const summary = body.summary;
  totals.innerHTML = `
    <div><strong>${summary.pilots}</strong><span>Pilots</span></div>
    <div><strong>${summary.games}</strong><span>Games</span></div>
    <div><strong>${points(summary.record)}</strong><span>Record</span></div>`;
  if (!body.pilots.length) {
    rows.innerHTML = `<tr><td colspan="6">No pilots yet.</td></tr>`;
    return;
  }
  rows.innerHTML = body.pilots.map((pilot) => `
    <tr>
      <td class="name">${esc(pilot.name)}</td>
      <td class="num"><button class="count-link" type="button" data-pilot="${pilot.id}" data-name="${esc(pilot.name)}">${pilot.games}</button></td>
      <td class="num">${points(pilot.best)}</td>
      <td>${esc(lastLine(pilot))}</td>
      <td class="when-col">${esc(when(pilot.last_at))}</td>
      <td class="trash-cell">${trashButton(`data-remove-pilot="${pilot.id}" data-what="${esc(pilot.name)}"`, `Remove ${pilot.name}`)}</td>
    </tr>`).join("");
}

const roster = document.querySelector("#roster");
const detail = document.querySelector("#detail");

function scoresTable(list) {
  if (!list.length) return `<p>No games yet.</p>`;
  const body = list.map((score) => `
    <tr>
      <td>${esc(when(score.when))}</td>
      <td class="num">${points(score.score)}</td>
      <td class="num">${score.wave}</td>
      <td class="trash-cell">${trashButton(`data-delete="${score.id}" data-when="${esc(when(score.when))}" data-score="${points(score.score)}"`, "Remove this score")}</td>
    </tr>`).join("");
  return `
    <div class="table-scroll">
      <table class="card-table">
        <thead><tr><th>When</th><th class="num">Score</th><th class="num">Wave</th><th></th></tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>`;
}

function showRoster() {
  detail.classList.add("hidden");
  detail.innerHTML = "";
  roster.classList.remove("hidden");
}

async function showPilotScores(pilotId, name) {
  err.textContent = "";
  ok.textContent = "";
  const response = await fetch(`/api/admin/pilots/${pilotId}/scores`);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    err.textContent = typeof body.detail === "string" ? body.detail : "The cabinet did not answer.";
    return;
  }
  roster.classList.add("hidden");
  detail.classList.remove("hidden");
  detail.innerHTML = `
    <h2>${esc(name)}</h2>
    ${scoresTable(body.scores || [])}
    <button class="quiet" id="scores-back" type="button">Pilots</button>`;
  detail.querySelector("#scores-back").addEventListener("click", () => {
    load().catch(() => {
      err.textContent = "The cabinet did not answer.";
    });
  });
  detail.querySelectorAll("[data-delete]").forEach((trash) => {
    trash.addEventListener("click", () => {
      const whenText = trash.dataset.when || "this";
      const score = trash.dataset.score || "score";
      if (!window.confirm(`Are you sure you want to remove ${name}'s ${score} from ${whenText}?`)) return;
      removeScore(pilotId, Number(trash.dataset.delete), name).catch(() => {
        err.textContent = "The cabinet did not answer.";
      });
    });
  });
}

async function removeScore(pilotId, scoreId, name) {
  err.textContent = "";
  const response = await fetch(`/api/admin/scores/${scoreId}`, { method: "DELETE" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    err.textContent = typeof body.detail === "string" ? body.detail : "The cabinet did not answer.";
    return;
  }
  await showPilotScores(pilotId, name);
}

async function removePilot(pilotId) {
  err.textContent = "";
  ok.textContent = "";
  const response = await fetch(`/api/admin/pilots/${pilotId}`, { method: "DELETE" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    err.textContent = typeof body.detail === "string" ? body.detail : "The cabinet did not answer.";
    return;
  }
  await load();
}

rows.addEventListener("click", (event) => {
  const remove = event.target.closest("[data-remove-pilot]");
  if (remove) {
    const who = remove.dataset.what || "this pilot";
    if (!window.confirm(`Are you sure you want to remove ${who}?`)) return;
    removePilot(Number(remove.dataset.removePilot)).catch(() => {
      err.textContent = "The cabinet did not answer.";
    });
    return;
  }
  const button = event.target.closest("[data-pilot]");
  if (!button) return;
  showPilotScores(Number(button.dataset.pilot), button.dataset.name).catch(() => {
    err.textContent = "The cabinet did not answer.";
  });
});

document.querySelector("#import-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  err.textContent = "";
  ok.textContent = "";
  const input = document.querySelector("#file");
  const file = input.files[0];
  if (!file) {
    err.textContent = "Choose an Asteroids file.";
    return;
  }
  let payload;
  try {
    payload = JSON.parse(await file.text());
  } catch (_error) {
    err.textContent = "That file is not JSON.";
    return;
  }
  if (!window.confirm("Import replaces every pilot and every score with this file.")) return;
  try {
    const response = await fetch("/api/admin/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      err.textContent = typeof body.detail === "string" ? body.detail : "The cabinet did not answer.";
      return;
    }
    const pilots = `${body.pilots} ${body.pilots === 1 ? "pilot" : "pilots"}`;
    const scores = `${body.scores} ${body.scores === 1 ? "score" : "scores"}`;
    ok.textContent = `Imported ${pilots} and ${scores}.`;
    input.value = "";
    await load();
  } catch (_error) {
    err.textContent = "The cabinet did not answer.";
  }
});

load().catch(() => {
  err.textContent = "The cabinet did not answer.";
});
