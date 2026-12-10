"""GODAVARI SURAKSHA backend: one file, PostgreSQL, logins with 4 roles, no API keys, no external services.

Settings come from the single root file  .env  (see .env.example). The main one:
    DATA_MODE=demo   fake data is created and kept moving automatically   (Postgres schema "demo")
    DATA_MODE=real   starts empty; data comes from the Admin screens and POST /api/crowd/ingest (schema "real")
Both modes live in the same database but in separate schemas, so switching never mixes or deletes anything.
Run with Docker:  docker compose up --build      (see README.md)
"""
import base64
import hashlib
import hmac
import json
import math
import os
import random
import re
import secrets
import threading
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from difflib import SequenceMatcher
from pathlib import Path
from typing import Any

import psycopg
from fastapi import APIRouter, Body, Depends, FastAPI, File, Form, Header, HTTPException, Response, UploadFile
from fastapi.responses import FileResponse
from psycopg.types.json import Jsonb

HERE = Path(__file__).parent
import sys
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
from elder_brain import (
    ElderBrain, PLACE_COLS, SUGG_COLS,
    SAMPLE_PLACES_CSV, SAMPLE_SUGGESTIONS_CSV, parse_csv_rows,
)

# ------------------------------------------------------------------ settings
_env = HERE.parent / ".env"
if _env.exists():
    for _line in _env.read_text(encoding="utf-8").splitlines():
        if "=" in _line and not _line.lstrip().startswith("#"):
            _k, _v = _line.split("=", 1)
            os.environ.setdefault(_k.strip(), _v.split(" #")[0].strip())

MODE = os.getenv("DATA_MODE", "demo").strip().lower()
if MODE not in ("demo", "real"):
    raise SystemExit("DATA_MODE must be 'demo' or 'real' (see .env)")
DEMO = MODE == "demo"
DATABASE_URL = (
    os.getenv("POSTGRES_URL_NON_POOLING")
    or os.getenv("DATABASE_URL")
    or os.getenv("POSTGRES_URL")
    or "postgresql://gs:{}@localhost:{}/godavari".format(
        os.getenv("POSTGRES_PASSWORD", "gs_pass"), os.getenv("DB_PORT", "54329")
    )
)
SECRET = os.getenv("SECRET_KEY") or secrets.token_hex(32)  # signs login tokens (set it so logins survive restarts)
INGEST_KEY = os.getenv("INGEST_KEY", "")                    # optional key for CCTV/sensor processors
SHOW_SAMPLE_LOGINS = os.getenv("SHOW_SAMPLE_LOGINS", "true").lower() == "true"

# ------------------------------------------------------------------ database
COLLECTIONS = [
    "ghats", "hospitals", "facilities", "ambulances", "help_centres", "cameras", "parking_blocks", "emergency_incidents",
    "notifications", "traffic_reports", "missing_persons", "found_persons",
    "reunification_records", "wristbands",
]
NAME_KEY = {"ghats": "name", "hospitals": "name", "facilities": "name", "help_centres": "name", "cameras": "name", "parking_blocks": "name", "ambulances": "call_sign"}
NEWEST = {  # collection -> (sort field, max rows)
    "emergency_incidents": ("reported_at", 200), "notifications": ("created_at", 100), "traffic_reports": ("created_at", 300),
    "missing_persons": ("created_at", 500), "found_persons": ("created_at", 500),
    "reunification_records": ("created_at", 500), "wristbands": ("issued_at", 200),
}


def connect():
    tries = 6 if (os.getenv("VERCEL") or os.getenv("PORT") == "80") else 60
    for _ in range(tries):  # Postgres may still be starting
        try:
            c = psycopg.connect(DATABASE_URL, autocommit=True, connect_timeout=5)
            c.execute(f"create schema if not exists {MODE}")
            c.execute(f"set search_path to {MODE}")
            return c
        except psycopg.OperationalError as e:
            print("waiting for the database...", str(e).strip()[:80])
            time.sleep(2)
    raise SystemExit("Cannot reach PostgreSQL. Set DATABASE_URL (e.g. Neon/Supabase) in environment variables.")


db = connect()
LOCK = threading.RLock()


def sql(q, args=()):
    """Run one query; returns all rows (or []). Reconnects once if the connection dropped."""
    global db
    with LOCK:
        for attempt in (0, 1):
            try:
                cur = db.execute(q, args)
                return cur.fetchall() if cur.description else []
            except psycopg.OperationalError:
                if attempt:
                    raise
                db = connect()


for _c in COLLECTIONS:  # every collection is just: id + JSON document
    sql(f"create table if not exists {_c} (id text primary key, data jsonb not null)")
sql("create table if not exists readings (ghat_id text, ts text, people int, density double precision, level int, entry_flow int, exit_flow int, source text)")
sql("create index if not exists ix_readings on readings (ghat_id, ts)")
sql("create table if not exists settings (key text primary key, value text)")
sql("create table if not exists photos (id text primary key, jpg bytea)")
sql("create table if not exists users (username text primary key, name text, role text not null, pw text not null)")


def uid():
    return uuid.uuid4().hex[:12]


def iso(dt):
    return dt.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def now():
    return iso(datetime.now(timezone.utc))


def ago(**kw):
    return iso(datetime.now(timezone.utc) - timedelta(**kw))


def secs(a, b):
    return (datetime.fromisoformat(b.replace("Z", "+00:00")) - datetime.fromisoformat(a.replace("Z", "+00:00"))).total_seconds()


def rows(c):
    return [r[0] for r in sql(f"select data from {c}")]


def find(c, id_):
    r = sql(f"select data from {c} where id=%s", (id_,))
    return r[0][0] if r else None


def save(c, doc):
    sql(f"insert into {c} (id, data) values (%s, %s) on conflict (id) do update set data = excluded.data", (doc["id"], Jsonb(doc)))
    return doc


def listing(c):
    d = rows(c)
    if c in NAME_KEY:
        return sorted(d, key=lambda x: str(x.get(NAME_KEY[c], "")).lower())
    if c in NEWEST:
        k, n = NEWEST[c]
        return sorted(d, key=lambda x: x.get(k) or "", reverse=True)[:n]
    return d


# ------------------------------------------------------------------ settings in DB
DEFAULT_TH = {"moderate": 1.5, "high": 3, "critical": 5}  # people per m²


def thresholds():
    r = sql("select value from settings where key='thresholds'")
    return json.loads(r[0][0]) if r else DEFAULT_TH


def level_for(d, th):
    return 4 if d >= th["critical"] else 3 if d >= th["high"] else 2 if d >= th["moderate"] else 1


# ------------------------------------------------------------------ core logic
def notify(type_, level, title, body, created_at=None, acknowledged=False, **extra):
    ts = created_at or now()
    save("notifications", {"id": uid(), "type": type_, "level": level, "title": title, "body": body, "created_at": ts,
                           "acknowledged_at": ts if acknowledged else None, "is_demo": DEMO, **extra})


def record_reading(ghat_id, people, entry=0, exit_=0, source="sensor", ts=None):
    """Store one crowd count; density = people / ghat area (m²); update the ghat; raise an alert if the level worsens."""
    with LOCK:
        g = find("ghats", ghat_id)
        if not g:
            raise HTTPException(404, f"Unknown ghat_id {ghat_id}")
        ts = ts or now()
        d = round(people / g["area_sqm"], 3)
        lvl = level_for(d, thresholds())
        sql("insert into readings values (%s,%s,%s,%s,%s,%s,%s,%s)", (ghat_id, ts, people, d, lvl, entry, exit_, source))
        if not g.get("last_reading_at") or ts >= g["last_reading_at"]:
            if lvl >= 3 and lvl > g["current_level"]:
                recent = ts > ago(minutes=5)
                notify("crowd_alert", lvl, f"{'CRITICAL' if lvl == 4 else 'HIGH'} crowd density – {g['name']}",
                       f"{people} people, {d} per m² (area {g['area_sqm']} m²)", created_at=ts, acknowledged=not recent, ghat_id=g["id"])
            g.update(current_people=people, current_density=d, current_level=lvl, entry_flow=entry, exit_flow=exit_, last_reading_at=ts)
            save("ghats", g)
    return d, lvl


def num(doc, key, required=True):
    if doc.get(key) in (None, ""):
        if required:
            raise HTTPException(422, f"{key} is required")
        return
    try:
        doc[key] = float(doc[key])
    except (TypeError, ValueError):
        raise HTTPException(422, f"{key} must be a number")


def validate(c, doc):
    doc = dict(doc)
    if c in ("ghats", "hospitals", "facilities", "help_centres", "traffic_reports", "ambulances"):
        num(doc, "lat"); num(doc, "lon")
        if not (-90 <= doc["lat"] <= 90 and -180 <= doc["lon"] <= 180):
            raise HTTPException(422, "lat/lon out of range")
    if c == "ghats":
        if not doc.get("name"):
            raise HTTPException(422, "name is required")
        num(doc, "area_sqm"); num(doc, "capacity")
        if doc["area_sqm"] <= 0 or doc["capacity"] <= 0:
            raise HTTPException(422, "area_sqm and capacity must be > 0 (do not guess them)")
        doc["capacity"] = int(doc["capacity"])
    if c in ("ghats", "hospitals", "facilities"):
        doc["verified"] = bool(doc.get("verified") and doc.get("source_ref"))  # "verified" needs a cited source
    return doc


def prepare(c, doc):
    doc = {**doc}
    doc.setdefault("id", uid())
    doc.setdefault("created_at", now())
    doc.setdefault("is_demo", DEMO)  # in demo mode the whole database is demo data
    if c == "ghats":
        for k, v in dict(current_people=0, current_density=0, current_level=1, entry_flow=0, exit_flow=0, last_reading_at=None).items():
            doc.setdefault(k, v)
    elif c in ("missing_persons", "found_persons"):
        pre = "MP" if c == "missing_persons" else "FP"
        n = max([int(re.sub(r"\D", "", d.get("case_ref", "0")) or 0) for d in rows(c)] or [0]) + 1
        doc["case_ref"] = f"{pre}-{n:04d}"
        doc.setdefault("status", "reported")
    elif c == "emergency_incidents":
        n = max([int(re.sub(r"\D", "", d.get("incident_ref", "0")) or 0) for d in rows(c)] or [0]) + 1
        doc["incident_ref"] = f"INC-{n:04d}"
        doc.setdefault("status", "reported")
        doc.setdefault("reported_at", now())
    elif c == "wristbands":
        doc.setdefault("status", "issued")
        doc.setdefault("issued_at", now())
    elif c == "ambulances":
        doc.setdefault("status", "available")
    elif c == "reunification_records":
        doc.setdefault("status", "pending")
    return doc


def insert(c, doc, notify_=True):
    doc = prepare(c, doc)
    photo = doc.pop("photo", None)
    if photo and doc.get("photo_consent") and photo.startswith("data:image"):
        sql("insert into photos values (%s,%s) on conflict (id) do update set jpg = excluded.jpg", (doc["id"], base64.b64decode(photo.split(",", 1)[1])))
        doc["has_photo"] = True
    save(c, doc)
    if c == "emergency_incidents" and notify_:
        notify("incident", min(4, int(doc.get("severity", 2)) + 1), f"Emergency {doc['incident_ref']} ({doc.get('type', '')})",
               doc.get("description", ""), incident_id=doc["id"])
    if c in ("missing_persons", "found_persons") and doc.get("wristband_id"):  # link the wristband to the case
        wb = next((w for w in rows("wristbands") if w["code"] == doc["wristband_id"]), None) \
            or prepare("wristbands", {"code": doc["wristband_id"]})
        wb.update(status="linked", linked_kind="missing" if c == "missing_persons" else "found", linked_id=doc["id"],
                  help_centre_id=doc.get("help_centre_id"))
        save("wristbands", wb)
    return doc


# ------------------------------------------------------------------ users, login, roles
ROLES = ("admin", "police", "medical", "volunteer", "user")
SAMPLE_USERS = [("admin", "Admin User", "admin", "admin123"), ("police", "Police Officer", "police", "police123"),
                ("medical", "Medical Officer", "medical", "medical123"), ("volunteer", "Volunteer", "volunteer", "volunteer123"),
                ("user", "Basic User", "user", "user123")]


def hash_pw(pw, salt=None):
    salt = salt or secrets.token_hex(8)
    return salt + "$" + hashlib.pbkdf2_hmac("sha256", pw.encode(), salt.encode(), 100_000).hex()


def check_pw(pw, stored):
    return hmac.compare_digest(hash_pw(pw, stored.split("$", 1)[0]), stored)


def sign(body):
    return hmac.new(SECRET.encode(), body.encode(), "sha256").hexdigest()


def current_user(authorization: str = Header(default="")):
    tok = authorization.removeprefix("Bearer ").strip()
    try:
        body, sig = tok.rsplit(".", 1)
        p = json.loads(base64.urlsafe_b64decode(body))
        assert hmac.compare_digest(sig, sign(body)) and p["exp"] > time.time()
    except Exception:
        raise HTTPException(401, "Please sign in")
    r = sql("select username, name, role from users where username=%s", (p["u"],))
    if not r:
        raise HTTPException(401, "Account no longer exists")
    return {"username": r[0][0], "name": r[0][1], "role": r[0][2]}


def need(user, *roles):
    if user["role"] not in roles:
        raise HTTPException(403, f"Your role ({user['role']}) is not allowed to do this")


# who may create/edit each collection (admin may do everything, incl. delete; nobody else may delete)
WRITE = {
    "ghats": set(), "facilities": set(), "help_centres": set(),
    "hospitals": {"medical"}, "ambulances": {"medical"},
    "emergency_incidents": {"police", "medical", "volunteer"}, "notifications": {"police", "medical"},
    "traffic_reports": {"police"}, "missing_persons": {"police", "volunteer"}, "found_persons": {"police", "volunteer"},
    "wristbands": {"police", "volunteer"}, "reunification_records": {"police"},
}


def can_write(user, c, method):
    if user["role"] == "admin":
        return True
    if method == "DELETE" or user["role"] not in WRITE.get(c, set()):
        return False
    return not (user["role"] == "volunteer" and c == "emergency_incidents" and method != "POST")  # volunteers may report, not dispatch


def seed_users():
    if not sql("select 1 from users limit 1"):
        for u, n, r, p in SAMPLE_USERS:
            sql("insert into users values (%s,%s,%s,%s) on conflict (username) do nothing", (u, n, r, hash_pw(p)))
    elif SHOW_SAMPLE_LOGINS:
        sql("insert into users values (%s,%s,%s,%s) on conflict (username) do nothing", ("user", "Basic User", "user", hash_pw("user123")))


public = APIRouter(prefix="/api")  # no login needed
router = APIRouter(prefix="/api", dependencies=[Depends(current_user)])


@public.get("/config")
def config():
    return {"mode": MODE, "demo": DEMO,
            "sample_logins": [{"username": u, "password": p, "role": r} for u, _, r, p in SAMPLE_USERS] if SHOW_SAMPLE_LOGINS else []}


@public.post("/register")
def register_user(body: dict = Body(...)):
    u = str(body.get("username", "")).strip().lower()
    pw = str(body.get("password", ""))
    name = str(body.get("name", "")).strip() or u
    if not re.fullmatch(r"[a-z0-9_.-]{3,30}", u) or len(pw) < 6:
        raise HTTPException(422, "username: 3-30 letters/digits; password: min 6 characters")
    if sql("select 1 from users where username=%s", (u,)):
        raise HTTPException(422, "That username already exists")
    sql("insert into users values (%s,%s,%s,%s)", (u, name, "user", hash_pw(pw)))
    payload = base64.urlsafe_b64encode(json.dumps({"u": u, "exp": int(time.time()) + 12 * 3600}).encode()).decode()
    return {"token": payload + "." + sign(payload), "user": {"username": u, "name": name, "role": "user"}}


@public.post("/login")
def login(body: dict = Body(...)):
    r = sql("select username, name, role, pw from users where username=%s", (str(body.get("username", "")).strip().lower(),))
    if not r or not check_pw(str(body.get("password", "")), r[0][3]):
        raise HTTPException(401, "Wrong username or password")
    payload = base64.urlsafe_b64encode(json.dumps({"u": r[0][0], "exp": int(time.time()) + 12 * 3600}).encode()).decode()
    return {"token": payload + "." + sign(payload), "user": {"username": r[0][0], "name": r[0][1], "role": r[0][2]}}


@router.get("/me")
def me(user=Depends(current_user)):
    return user


@router.get("/users")
def users_list(user=Depends(current_user)):
    need(user, "admin")
    return [{"username": u, "name": n, "role": r} for u, n, r in sql("select username, name, role from users order by role, username")]


@router.post("/users")
def users_add(body: dict = Body(...), user=Depends(current_user)):
    need(user, "admin")
    u, pw = str(body.get("username", "")).strip().lower(), str(body.get("password", ""))
    if not re.fullmatch(r"[a-z0-9_.-]{3,30}", u) or len(pw) < 6 or body.get("role") not in ROLES:
        raise HTTPException(422, "username: 3-30 letters/digits; password: min 6 characters; role: " + ", ".join(ROLES))
    if sql("select 1 from users where username=%s", (u,)):
        raise HTTPException(422, "That username already exists")
    sql("insert into users values (%s,%s,%s,%s)", (u, body.get("name") or u, body["role"], hash_pw(pw)))
    return {"username": u}


@router.patch("/users/{username}")
def users_edit(username: str, body: dict = Body(...), user=Depends(current_user)):
    need(user, "admin")
    if body.get("role") and (body["role"] not in ROLES or (username == user["username"] and body["role"] != "admin")):
        raise HTTPException(422, "Invalid role (you cannot remove your own admin role)")
    if body.get("password"):
        if len(body["password"]) < 6:
            raise HTTPException(422, "Password: min 6 characters")
        sql("update users set pw=%s where username=%s", (hash_pw(body["password"]), username))
    if body.get("role"):
        sql("update users set role=%s where username=%s", (body["role"], username))
    if body.get("name"):
        sql("update users set name=%s where username=%s", (body["name"], username))
    return {"ok": True}


@router.delete("/users/{username}")
def users_del(username: str, user=Depends(current_user)):
    need(user, "admin")
    if username == user["username"]:
        raise HTTPException(422, "You cannot delete your own account")
    sql("delete from users where username=%s", (username,))
    return {"deleted": True}


@router.get("/state")
def state(user=Depends(current_user)):
    out = {c: ([] if c == "cameras" and user["role"] == "user" else listing(c)) for c in COLLECTIONS if c != "wristbands"}
    out["thresholds"] = thresholds()
    return out


# ------------------------------------------------------------------ crowd
@public.post("/crowd/ingest")
def ingest(readings: list = Body(...), x_ingest_key: str = Header(default=""), authorization: str = Header(default="")):
    """CCTV / YOLO / drone / sensor processors POST counts here: [{"ghat_id": "...", "estimated_people": 1234}].
    Counts only: no faces, no images. Ghat ids come from GET /api/state.
    Auth: header X-Ingest-Key (= INGEST_KEY in .env) or an admin login token."""
    if not (INGEST_KEY and hmac.compare_digest(x_ingest_key, INGEST_KEY)):
        need(current_user(authorization), "admin")
    for r in readings:
        if not isinstance(r, dict) or "ghat_id" not in r or not isinstance(r.get("estimated_people"), int) or r["estimated_people"] < 0:
            raise HTTPException(422, "each reading needs ghat_id and estimated_people (integer >= 0)")
    for r in readings:
        record_reading(r["ghat_id"], r["estimated_people"], int(r.get("entry_flow", 0)), int(r.get("exit_flow", 0)), r.get("source", "sensor"))
    return {"accepted": len(readings)}


@router.get("/crowd/{ghat_id}/history")
def history(ghat_id: str, hours: int = 24):
    r = sql("select ts, density, people from readings where ghat_id=%s and ts>=%s order by ts limit 1000", (ghat_id, ago(hours=hours)))
    return [{"recorded_at": a, "density": b, "estimated_people": c} for a, b, c in r]


@router.put("/thresholds")
def set_thresholds(body: dict = Body(...), user=Depends(current_user)):
    need(user, "admin")
    try:
        th = {k: float(body[k]) for k in ("moderate", "high", "critical")}
    except (KeyError, TypeError, ValueError):
        raise HTTPException(422, "moderate, high and critical must be numbers")
    if not th["moderate"] < th["high"] < th["critical"]:
        raise HTTPException(422, "Thresholds must satisfy moderate < high < critical")
    sql("insert into settings values ('thresholds', %s) on conflict (key) do update set value = excluded.value", (json.dumps(th),))
    return th


# ------------------------------------------------------------------ generic create / update / delete
def check(c):
    if c not in COLLECTIONS:
        raise HTTPException(404, "Unknown collection")


@router.get("/data/{c}")
def list_(c: str, user=Depends(current_user)):
    check(c)
    if c == "cameras" and user["role"] == "user":
        raise HTTPException(403, "Your role (user) is not allowed to view cameras")
    return listing(c)


MAP_SYNC_COLS = ("ghats", "hospitals", "facilities", "help_centres", "parking_blocks")


@router.post("/data/{c}")
def create(c: str, body: Any = Body(...), user=Depends(current_user)):
    check(c)
    need(user, *[r for r in ROLES if can_write({"role": r}, c, "POST")])
    items = body if isinstance(body, list) else [body]
    out = [insert(c, validate(c, x)) for x in items]
    if c in MAP_SYNC_COLS:
        brain.sync_map_into_md()
    return out if isinstance(body, list) else out[0]


@router.patch("/data/{c}/{id_}")
def patch(c: str, id_: str, body: dict = Body(...), user=Depends(current_user)):
    check(c)
    need(user, *[r for r in ROLES if can_write({"role": r}, c, "PATCH")])
    doc = find(c, id_)
    if not doc:
        raise HTTPException(404, "Not found")
    if c in ("missing_persons", "found_persons") and body.get("status") == "reunited" and doc.get("status") != "reunited":
        raise HTTPException(403, "'Reunited' can only be set through the verified confirmation step")
    body.pop("id", None)
    doc.update(body)
    saved = save(c, validate(c, doc))
    if c in MAP_SYNC_COLS:
        brain.sync_map_into_md()
    return saved


@router.delete("/data/{c}/{id_}")
def delete(c: str, id_: str, user=Depends(current_user)):
    check(c)
    need(user, "admin")
    sql(f"delete from {c} where id=%s", (id_,))
    if c == "ghats":
        sql("delete from readings where ghat_id=%s", (id_,))
    if c in MAP_SYNC_COLS:
        brain.sync_map_into_md()
    return {"deleted": True}


@router.get("/photo/{id_}")
def photo(id_: str):
    r = sql("select jpg from photos where id=%s", (id_,))
    if not r:
        raise HTTPException(404, "No photo")
    return Response(bytes(r[0][0]), media_type="image/jpeg")


# ------------------------------------------------------------------ missing / found matching + human-verified reunification
def sim(a, b):
    return SequenceMatcher(None, a.lower(), b.lower()).ratio() if a and b else 0


def score(m, f):
    s, why = 0, []
    if m.get("wristband_id") and m["wristband_id"] == f.get("wristband_id"):
        s += 100; why.append("wristband")
    ma, fa = m.get("age"), f.get("age")
    if ma is not None and fa is not None and abs(ma - fa) <= 5:
        s += 20 if abs(ma - fa) <= 2 else 10; why.append("age")
    ns, cs = sim(m.get("full_name"), f.get("full_name")), sim(m.get("clothing"), f.get("clothing"))
    s += round(30 * ns) + round(20 * cs)
    if ns > 0.3: why.append("name")
    if cs > 0.2: why.append("clothing")
    if m.get("gender") and m.get("gender") == f.get("gender"):
        s += 5
    return s, why


@router.get("/matches/{kind}/{id_}")
def matches(kind: str, id_: str):
    me_ = find("missing_persons" if kind == "missing" else "found_persons", id_)
    if not me_:
        raise HTTPException(404, "Not found")
    others = rows("found_persons" if kind == "missing" else "missing_persons")
    centres = {h["id"]: h["name"] for h in rows("help_centres")}
    out = []
    for o in others:
        if o.get("status") in ("reunited", "closed"):
            continue
        s, why = score(me_, o) if kind == "missing" else score(o, me_)
        if s >= 25:
            out.append({"other_id": o["id"], "other_ref": o["case_ref"], "score": s, "reasons": why, "other_age": o.get("age"),
                        "other_status": o.get("status"), "other_centre": centres.get(o.get("help_centre_id"))})
    return sorted(out, key=lambda x: -x["score"])[:10]


def set_status(c, id_, status):
    d = find(c, id_)
    if d and d.get("status") != "reunited":
        d["status"] = status
        save(c, d)


@router.post("/reunify/propose")
def propose(body: dict = Body(...), user=Depends(current_user)):
    need(user, "admin", "police", "volunteer")
    rec = insert("reunification_records", {"missing_id": body["missing_id"], "found_id": body["found_id"], "match_basis": body.get("basis", "")})
    set_status("missing_persons", body["missing_id"], "verification_pending")
    set_status("found_persons", body["found_id"], "verification_pending")
    return rec


def pending(rid):
    r = find("reunification_records", rid)
    if not r or r["status"] != "pending":
        raise HTTPException(404, "No pending record")
    return r


@router.post("/reunify/{rid}/confirm")
def confirm(rid: str, body: dict = Body(...), user=Depends(current_user)):
    need(user, "admin", "police")
    if not body.get("guardian_checked"):
        raise HTTPException(422, "Guardian identity must be verified in person first")
    r = pending(rid)
    r.update(status="confirmed", guardian_id_checked=True, verified_at=now(), verified_by=user["username"], notes=body.get("notes", ""))
    save("reunification_records", r)
    for c, k in (("missing_persons", "missing_id"), ("found_persons", "found_id")):
        d = find(c, r[k])
        if d:
            d["status"] = "reunited"
            save(c, d)
    return r


@router.post("/reunify/{rid}/reject")
def reject(rid: str, body: dict = Body(default={}), user=Depends(current_user)):
    need(user, "admin", "police")
    r = pending(rid)
    r.update(status="rejected", verified_at=now(), notes=body.get("notes", ""))
    save("reunification_records", r)
    set_status("missing_persons", r["missing_id"], "searching")
    set_status("found_persons", r["found_id"], "searching")
    return r


# ------------------------------------------------------------------ analytics (computed on request)
@router.get("/analytics")
def analytics(user=Depends(current_user)):
    need(user, "admin", "police", "medical")
    tr = sql("select ghat_id, substr(ts,1,13), avg(density), max(people) from readings where ts>=%s group by 1,2", (ago(hours=72),))
    avg = lambda v: round(sum(v) / len(v), 1) if v else 0
    trend = [{"ghat_id": g, "hour": h + ":00:00Z", "avg_density": round(float(d), 3), "peak_people": p} for g, h, d, p in tr]

    al = {}
    for n in rows("notifications"):
        if n["type"] == "crowd_alert" and n["level"] >= 3:
            k = (n["created_at"][:10], n["level"]); al[k] = al.get(k, 0) + 1
    alerts = [{"day": d, "level": l, "alerts": c} for (d, l), c in sorted(al.items())]

    inc, by, busy = rows("emergency_incidents"), {}, {}
    for i in inc:
        if i.get("dispatched_at"):
            b = by.setdefault(i["reported_at"][:10], {"d": [], "a": []})
            b["d"].append(secs(i["reported_at"], i["dispatched_at"]))
            if i.get("arrived_at"):
                b["a"].append(secs(i["reported_at"], i["arrived_at"]))
            if i.get("ambulance_id"):
                m = busy.setdefault(i["ambulance_id"], [0, 0.0])
                m[0] += 1; m[1] += secs(i["dispatched_at"], i.get("completed_at") or now()) / 60
    resp = [{"day": d, "avg_dispatch_s": avg(b["d"]), "avg_arrival_s": avg(b["a"])} for d, b in sorted(by.items())]
    util = [{"call_sign": a["call_sign"], "dispatches": busy.get(a["id"], [0, 0])[0], "busy_minutes": round(busy.get(a["id"], [0, 0])[1])}
            for a in listing("ambulances")]

    mp, days = rows("missing_persons"), {}
    for m in mp:
        days[m["created_at"][:10]] = days.get(m["created_at"][:10], 0) + 1
    daily = [{"day": d, "reports": n} for d, n in sorted(days.items())]
    reun = {"total_missing": len(mp), "reunited": sum(m["status"] == "reunited" for m in mp),
            "active": sum(m["status"] not in ("reunited", "closed") for m in mp)}
    return {"trend": trend, "alerts": alerts, "resp": resp, "util": util, "daily": daily, "reun": reun}


# ------------------------------------------------------------------ DEMO MODE: seed data + live simulation
def seed_cameras_if_empty():
    if rows("cameras"):
        return
    for n, lat, lon, url, ft, st in [
        ("DEMO CCTV Ghat 1 North", 17.0072, 81.7713, "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8", "hls", "online"),
        ("DEMO CCTV Ghat 2 Main", 17.0032, 81.7743, "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8", "hls", "online"),
        ("DEMO CCTV Ghat 3 Gate", 16.9992, 81.7763, "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8", "hls", "online"),
        ("DEMO CCTV Ghat 4 South", 16.9952, 81.7793, "", "hls", "offline"),
    ]:
        insert("cameras", {"name": n, "lat": lat, "lon": lon, "stream_url": url, "feed_type": ft, "status": st, "source": "demo"})


def seed_parking_if_empty():
    if rows("parking_blocks"):
        return
    for n, area, total, occ, lat, lon in [
        ("Block A (2-Wheeler)", "DEMO Parking 1", 60, 22, 17.0061, 81.7831),
        ("Block B (Cars)", "DEMO Parking 1", 40, 35, 17.0059, 81.7833),
        ("Block C (Buses)", "DEMO Parking 1", 20, 20, 17.0062, 81.7828),
        ("Block A (Cars)", "DEMO Parking 2", 50, 14, 16.9941, 81.7891),
        ("Block B (2-Wheeler)", "DEMO Parking 2", 80, 45, 16.9939, 81.7889),
    ]:
        insert("parking_blocks", {"name": n, "parking_area": area, "total_slots": total, "occupied_slots": occ, "lat": lat, "lon": lon, "source": "demo"})


def seed_if_empty():
    seed_cameras_if_empty()
    seed_parking_if_empty()
    existing_ghats = rows("ghats")
    if existing_ghats:
        # Move old inland demo ghats to the Godavari river bank if still at placeholder coords
        bank = [(17.0072, 81.7682), (17.0038, 81.7695), (16.9998, 81.7708), (16.9962, 81.7722),
                (17.0108, 81.7670), (16.9928, 81.7738), (17.0142, 81.7658), (16.9895, 81.7755)]
        for g in existing_ghats:
            if g.get("source") == "demo" and g.get("name", "").startswith("DEMO Ghat 1") and abs(g.get("lon", 0) - 81.7710) < 0.0002:
                for idx, (nlat, nlon) in enumerate(bank, 1):
                    for gg in existing_ghats:
                        if gg.get("name", "").startswith(f"DEMO Ghat {idx} "):
                            sql("update ghats set data = data || %s::jsonb where id = %s", (json.dumps({"lat": nlat, "lon": nlon}), gg["id"]))
                break
        return
    # NOTE: coordinates are approximate placeholders near Rajamahendravaram, NOT official locations.
    for n, te, lat, lon in [("DEMO Help Centre 1", "డెమో సహాయ కేంద్రం 1", 17.0040, 81.7800), ("DEMO Help Centre 2", "డెమో సహాయ కేంద్రం 2", 16.9980, 81.7850),
                            ("DEMO Help Centre 3", "డెమో సహాయ కేంద్రం 3", 17.0110, 81.7720), ("DEMO Help Centre 4 (remote)", "డెమో సహాయ కేంద్రం 4", 16.9900, 81.7900)]:
        insert("help_centres", {"name": n, "name_te": te, "lat": lat, "lon": lon, "source": "demo"})
    hc = {h["name"]: h["id"] for h in rows("help_centres")}
    ghats = [(17.0072, 81.7682, 6000, 24000), (17.0038, 81.7695, 4500, 18000), (16.9998, 81.7708, 9000, 36000), (16.9962, 81.7722, 3000, 12000),
             (17.0108, 81.7670, 2500, 9000), (16.9928, 81.7738, 7500, 30000), (17.0142, 81.7658, 12000, 48000), (16.9895, 81.7755, 3500, 14000)]
    for i, (lat, lon, area, cap) in enumerate(ghats, 1):
        insert("ghats", {"name": f"DEMO Ghat {i} (unverified)", "name_te": f"డెమో ఘాట్ {i}", "lat": lat, "lon": lon, "area_sqm": area, "capacity": cap,
                         "verified": False, "source": "demo"})
    for n, k, lat, lon, beds in [("DEMO Hospital A", "hospital", 17.0005, 81.7900, 40), ("DEMO Hospital B", "hospital", 16.9960, 81.7990, 25),
                                 ("DEMO Medical Camp 1", "medical_camp", 17.0040, 81.7770, 10), ("DEMO Medical Camp 2", "medical_camp", 16.9930, 81.7800, 8)]:
        insert("hospitals", {"name": n, "kind": k, "lat": lat, "lon": lon, "beds_available": beds, "source": "demo", "verified": False})
    fac = {}
    for n, k, lat, lon in [("DEMO Ambulance Station 1", "ambulance_station", 17.0020, 81.7880), ("DEMO Ambulance Station 2", "ambulance_station", 16.9970, 81.7860),
                           ("DEMO Parking 1", "parking", 17.0060, 81.7830), ("DEMO Parking 2", "parking", 16.9940, 81.7890),
                           ("DEMO Ambulance Access Point 1", "ambulance_access", 17.0060, 81.7740), ("DEMO Ambulance Access Point 2", "ambulance_access", 16.9985, 81.7790),
                           ("DEMO Ambulance Access Point 3", "ambulance_access", 16.9920, 81.7850), ("DEMO Bike Ambulance Point 1", "bike_ambulance", 17.0045, 81.7760),
                           ("DEMO Bike Ambulance Point 2", "bike_ambulance", 16.9955, 81.7810), ("DEMO Stretcher Relay 1", "stretcher_relay", 17.0050, 81.7730),
                           ("DEMO Stretcher Relay 2", "stretcher_relay", 16.9975, 81.7775), ("DEMO Stretcher Relay 3", "stretcher_relay", 16.9930, 81.7820),
                           ("DEMO Emergency Access 1", "emergency_access", 17.0090, 81.7700), ("DEMO Emergency Access 2", "emergency_access", 16.9890, 81.7860)]:
        fac[n] = insert("facilities", {"name": n, "kind": k, "lat": lat, "lon": lon, "source": "demo", "verified": False})
    for cs, k, st in [("DEMO-AMB-1", "ALS", 1), ("DEMO-AMB-2", "BLS", 1), ("DEMO-AMB-3", "ALS", 2), ("DEMO-AMB-4", "BLS", 2), ("DEMO-BIKE-1", "bike", 1), ("DEMO-BIKE-2", "bike", 2)]:
        s = fac[f"DEMO Ambulance Station {st}"]
        insert("ambulances", {"call_sign": cs, "kind": k, "lat": s["lat"], "lon": s["lon"], "crew": "DEMO crew"})
    for lat, lon, lvl in [(17.0000, 81.7820, "heavy"), (16.9985, 81.7870, "severe"), (17.0030, 81.7850, "moderate"), (16.9950, 81.7920, "clear"), (17.0070, 81.7790, "closed")]:
        insert("traffic_reports", {"lat": lat, "lon": lon, "level": lvl, "source": "simulation", "expires_at": ago(hours=-24)})
    gs = rows("ghats")
    for h in range(47, -1, -1):  # 48h of crowd history, oldest first
        for i, g in enumerate(gs):
            people = max(0, round(g["capacity"] * min(1.05, 0.12 + 0.55 * abs(math.sin(h / 7.0 + i)) + random.random() * 0.08)))
            record_reading(g["id"], people, random.randint(20, 220), random.randint(20, 220), "simulation", ts=ago(hours=h))
    amb, hosp = rows("ambulances"), [h for h in rows("hospitals") if h["kind"] == "hospital"]
    for n in range(1, 11):  # finished incidents for the analytics page
        t0 = datetime.now(timezone.utc) - timedelta(hours=3 * n)
        insert("emergency_incidents", {"type": "medical", "severity": 2, "description": "DEMO incident", "lat": 17.0 + random.random() * 0.01, "lon": 81.775 + random.random() * 0.01,
                                       "status": "completed", "ambulance_id": random.choice(amb)["id"], "hospital_id": random.choice(hosp)["id"], "reported_at": iso(t0),
                                       "dispatched_at": iso(t0 + timedelta(seconds=40)), "arrived_at": iso(t0 + timedelta(seconds=random.randint(240, 660))),
                                       "completed_at": iso(t0 + timedelta(minutes=35)), "route_distance_m": random.randint(1500, 4500), "eta_s": random.randint(300, 600)}, notify_=False)
    for i in range(1, 7):
        insert("wristbands", {"code": f"GS-DEMO000{i}", "help_centre_id": hc["DEMO Help Centre 1"]})
    for n, a, g, l, c, w, s in [("Demo Child One", 7, "male", "Near DEMO Ghat 2", "red shirt, blue shorts", "GS-DEMO0001", "searching"),
                                ("Demo Child Two", 9, "female", "Near DEMO Ghat 3", "yellow frock", "GS-DEMO0002", "reported"),
                                ("Demo Elder Three", 68, "male", "Parking 1", "white dhoti, saffron towel", "GS-DEMO0003", "searching"),
                                ("Demo Child Four", 5, "female", "Near DEMO Ghat 6", "green dress", None, "reported")]:
        insert("missing_persons", {"full_name": n, "age": a, "gender": g, "last_seen_text": l, "clothing": c, "guardian_name": "DEMO Guardian", "guardian_phone": "0000000000",
                                   "wristband_id": w, "help_centre_id": hc["DEMO Help Centre 1"], "status": s})
    insert("found_persons", {"full_name": "Demo Child 1", "age": 7, "gender": "male", "found_text": "Near DEMO Ghat 3", "clothing": "red shirt, blue shorts", "finder_name": "DEMO Volunteer",
                             "wristband_id": "GS-DEMO0001", "help_centre_id": hc["DEMO Help Centre 2"]})
    insert("found_persons", {"age": 5, "gender": "female", "found_text": "Near DEMO Ghat 7", "clothing": "green dress", "finder_name": "DEMO Volunteer", "help_centre_id": hc["DEMO Help Centre 2"]})


def simulate():
    """DEMO MODE only: every 8 s move the crowd numbers, now and then add traffic and a new emergency."""
    state, tick = {}, 0
    while True:
        try:
            tick += 1
            ghats = rows("ghats")
            for i, g in enumerate(ghats):
                prev = state.get(g["id"], g.get("current_people") or 0)
                target = g["capacity"] * (0.2 + 1.1 * abs(math.sin(tick / 25 + i * 1.3)))
                nxt = max(0, round(prev + (target - prev) * 0.2 + (random.random() - 0.5) * g["capacity"] * 0.03))
                state[g["id"]] = nxt
                record_reading(g["id"], nxt, round(40 + random.random() * 120 + max(0, nxt - prev)), round(40 + random.random() * 120 + max(0, prev - nxt)), "simulation")
            if ghats and tick % 3 == 0:
                g = random.choice(ghats)
                for _ in range(3):
                    insert("traffic_reports", {"lat": g["lat"] + (random.random() - 0.5) * 0.008, "lon": g["lon"] + (random.random() - 0.5) * 0.008,
                                               "level": random.choice(["clear", "clear", "moderate", "moderate", "heavy", "severe"]), "source": "simulation", "expires_at": ago(minutes=-10)})
            active = [i for i in rows("emergency_incidents") if i["status"] in ("reported", "dispatched", "on_scene", "transporting")]
            if ghats and tick % 15 == 0 and len(active) < 4 and random.random() < 0.5:
                g = random.choice(ghats)
                insert("emergency_incidents", {"type": random.choice(["medical", "drowning", "accident"]), "severity": random.randint(1, 3), "description": "DEMO simulated incident",
                                               "lat": g["lat"] + (random.random() - 0.5) * 0.003, "lon": g["lon"] + (random.random() - 0.5) * 0.003, "ghat_id": g["id"]})
            if tick % 50 == 0:  # housekeeping
                sql("delete from readings where ts < %s", (ago(hours=72),))
                sql("delete from traffic_reports where data->>'expires_at' < %s", (ago(hours=1),))
        except Exception as e:  # never let the simulator die
            print("simulation error:", e)
        time.sleep(8)


# ------------------------------------------------------------------ app
def get_setting(key: str):
    r = sql("select value from settings where key=%s", (key,))
    return r[0][0] if r else None


def set_setting(key: str, value: str):
    sql("insert into settings values (%s, %s) on conflict (key) do update set value = excluded.value", (key, value))


brain = ElderBrain(MODE, get_setting, set_setting, listing)


@public.get("/elder/status")
def elder_status():
    cfg = brain.get_config()
    return {
        "sarvam_configured": bool(cfg["sarvam_api_key"]),
        "qwen_configured": bool(cfg["qwen_api_url"]) or cfg["llm_mode"] == "local_hf",
        "qwen_model": cfg["qwen_model"],
        "tts_enabled": cfg["tts_enabled"],
    }


@public.post("/elder/ask")
async def elder_ask(
    audio: UploadFile | None = File(default=None),
    text: str | None = Form(default=None),
    lang: str = Form(default="auto"),
    lat: float | None = Form(default=None),
    lon: float | None = Form(default=None),
    speak: bool = Form(default=True),
):
    audio_bytes = await audio.read() if audio is not None else None
    user_loc = (lat, lon) if (lat is not None and lon is not None) else None
    try:
        return brain.run_pipeline(
            audio_bytes=audio_bytes,
            audio_filename=audio.filename if audio else "voice.webm",
            text=text,
            lang_pref=lang,
            user_loc=user_loc,
            speak=speak,
        )
    except RuntimeError as e:
        raise HTTPException(400, str(e))
    except Exception as e:
        raise HTTPException(500, f"Voice assistant error: {e}")


@public.post("/elder/tts")
def elder_tts(body: dict = Body(...)):
    cfg = brain.get_config()
    audio_b64 = brain.sarvam_tts(str(body.get("text", "")), str(body.get("lang", "en-IN")), cfg["sarvam_api_key"], cfg["tts_speaker"])
    return {"audio_base64": audio_b64}


@router.get("/elder/admin")
def elder_admin_get(user=Depends(current_user)):
    need(user, "admin")
    md = brain.get_md()
    places_csv = brain.get_places_csv()
    sugg_csv = brain.get_suggestions_csv()
    return {
        "md": md,
        "places_csv": places_csv,
        "suggestions_csv": sugg_csv,
        "places": parse_csv_rows(places_csv, PLACE_COLS),
        "suggestions": parse_csv_rows(sugg_csv, SUGG_COLS),
        "config": brain.public_config(brain.get_config()),
        "sample_places_csv": SAMPLE_PLACES_CSV,
        "sample_suggestions_csv": SAMPLE_SUGGESTIONS_CSV,
    }


@router.put("/elder/admin/md")
def elder_admin_md(body: dict = Body(...), user=Depends(current_user)):
    need(user, "admin")
    md = brain.set_md(str(body.get("md", "")))
    brain.refresh_index(force=True)
    return {"ok": True, "md": md}


@router.post("/elder/admin/upload-md")
async def elder_admin_upload_md(
    file: UploadFile = File(...),
    mode: str = Form(default="replace"),
    user=Depends(current_user),
):
    need(user, "admin")
    raw = (await file.read()).decode("utf-8", errors="replace")
    if mode == "append":
        cur = brain.get_md().rstrip()
        raw = (cur + "\n\n" + raw.lstrip()) if cur else raw
    md = brain.set_md(raw)
    brain.refresh_index(force=True)
    return {"ok": True, "md": md}


@router.post("/elder/admin/sync-map")
def elder_admin_sync_map(user=Depends(current_user)):
    need(user, "admin")
    md = brain.sync_map_into_md()
    brain.refresh_index(force=True)
    return {"ok": True, "md": md}


@router.post("/elder/admin/upload-csv")
async def elder_admin_upload_csv(
    file: UploadFile = File(...),
    kind: str = Form(default="places"),
    user=Depends(current_user),
):
    need(user, "admin")
    raw = (await file.read()).decode("utf-8-sig", errors="replace")
    if kind == "suggestions":
        rows_ = brain.set_suggestions_csv(raw, sync_md=True)
    else:
        rows_ = brain.set_places_csv(raw, sync_md=True)
    brain.refresh_index(force=True)
    return {"ok": True, "count": len(rows_), "rows": rows_, "md": brain.get_md()}


@router.put("/elder/admin/csv")
def elder_admin_put_csv(body: dict = Body(...), user=Depends(current_user)):
    need(user, "admin")
    kind = body.get("kind", "places")
    raw = str(body.get("csv", ""))
    rows_ = brain.set_suggestions_csv(raw, sync_md=True) if kind == "suggestions" else brain.set_places_csv(raw, sync_md=True)
    brain.refresh_index(force=True)
    return {"ok": True, "count": len(rows_), "rows": rows_, "md": brain.get_md()}


@router.post("/elder/admin/suggestion")
def elder_admin_add_suggestion(body: dict = Body(...), user=Depends(current_user)):
    need(user, "admin")
    rows_ = brain.add_suggestion(str(body.get("text", "")), str(body.get("place_id", "")), str(body.get("status", "approved")))
    brain.refresh_index(force=True)
    return {"ok": True, "rows": rows_, "md": brain.get_md()}


@router.patch("/elder/admin/suggestion/{idx}")
def elder_admin_update_suggestion(idx: int, body: dict = Body(...), user=Depends(current_user)):
    need(user, "admin")
    status = str(body.get("status", "approved")).strip().lower()
    if status not in ("pending", "approved", "rejected"):
        raise HTTPException(422, "status must be pending, approved, or rejected")
    try:
        rows_ = brain.update_suggestion_status(idx, status)
    except IndexError:
        raise HTTPException(404, "Suggestion not found")
    brain.refresh_index(force=True)
    return {"ok": True, "rows": rows_, "md": brain.get_md()}


@router.delete("/elder/admin/suggestion/{idx}")
def elder_admin_delete_suggestion(idx: int, user=Depends(current_user)):
    need(user, "admin")
    try:
        rows_ = brain.delete_suggestion(idx)
    except IndexError:
        raise HTTPException(404, "Suggestion not found")
    brain.refresh_index(force=True)
    return {"ok": True, "rows": rows_, "md": brain.get_md()}


@router.get("/suggestions")
def user_suggestions_list():
    places = [{"id": p["id"], "name": p["name"], "category": p["category"]} for p in parse_csv_rows(brain.get_places_csv(), PLACE_COLS)]
    suggs = [{"idx": i, **s} for i, s in enumerate(parse_csv_rows(brain.get_suggestions_csv(), SUGG_COLS))]
    return {"places": places, "suggestions": list(reversed(suggs))}


@router.post("/suggestions")
def user_suggestions_submit(body: dict = Body(...), user=Depends(current_user)):
    text = str(body.get("text", "")).strip()
    if len(text) < 3:
        raise HTTPException(422, "Please write a suggestion (at least 3 characters)")
    place_id = str(body.get("place_id", "")).strip()
    status = "approved" if user["role"] == "admin" else "pending"
    rows_ = brain.add_suggestion(text, place_id, status=status)
    brain.refresh_index(force=True)
    return {"ok": True, "status": status, "count": len(rows_)}


@router.put("/elder/admin/config")
def elder_admin_config(body: dict = Body(...), user=Depends(current_user)):
    need(user, "admin")
    return {"ok": True, "config": brain.save_config(body)}


@asynccontextmanager
async def lifespan(_):
    seed_users()
    if DEMO:
        seed_if_empty()
        threading.Thread(target=simulate, daemon=True).start()
    brain.ensure_initialized()
    brain.refresh_index()
    print(f"\n  GODAVARI SURAKSHA  |  DATA_MODE={MODE}  |  http://localhost:8000\n")
    yield


app = FastAPI(title="Godavari Suraksha", lifespan=lifespan)


app.include_router(public)
app.include_router(router)

DIST = HERE.parent / "frontend" / "dist"  # if you ran `npm run build`, this server also serves the website
if DIST.exists():
    @app.get("/{path:path}")
    def website(path: str):
        if path.startswith("api/"):
            raise HTTPException(404)
        f = (DIST / path).resolve()
        return FileResponse(f if f.is_file() and DIST.resolve() in f.parents else DIST / "index.html")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host=os.getenv("HOST", "127.0.0.1"), port=int(os.getenv("PORT", "8000")))
