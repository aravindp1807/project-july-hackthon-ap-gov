"""Elder Mode Parental Brain: Sarvam STT/Translate/TTS + Hybrid MD/CSV RAG + Qwen 4B/7B.

Implements the Colab notebook (main_file_hackthon_.ipynb) pipeline inside the FastAPI backend:
  voice/text (Telugu/Hindi/English)
    -> Sarvam speech-to-text (saaras:v4, ffmpeg 16kHz wav + >29s chunking)
    -> Sarvam translate to English (mayura:v1 / sarvam-translate:v1)
    -> Hybrid RAG over the Admin-editable Markdown document (.md) + uploaded CSV + live map data
    -> Qwen 4B / 7B model (OpenAI-compatible / Ollama / Colab tunnel / local HuggingFace, with grounded fallback)
    -> Sarvam translate back into the user's language (Telugu / Hindi / English)
    -> Sarvam TTS (bulbul:v2) audio output for Elder Mode speaker playback
"""
from __future__ import annotations

import base64
import csv
import glob
import hashlib
import io
import json
import math
import os
import re
import subprocess
import tempfile
import threading
import time
from collections import Counter
from pathlib import Path
from typing import Any, Callable

import numpy as np
import requests
from rank_bm25 import BM25Okapi

def _resolve_data_dir() -> Path:
    candidates = [Path(tempfile.gettempdir()) / "godavari_data"] if os.getenv("VERCEL") else [
        Path(__file__).parent / "data",
        Path(tempfile.gettempdir()) / "godavari_data",
    ]
    for path in candidates:
        try:
            path.mkdir(parents=True, exist_ok=True)
            return path
        except OSError:
            continue
    return Path(tempfile.gettempdir())


DATA_DIR = _resolve_data_dir()

STT_URL = "https://api.sarvam.ai/speech-to-text"
TR_URL = "https://api.sarvam.ai/translate"
TTS_URL = "https://api.sarvam.ai/text-to-speech"
MAYURA = {"bn-IN", "en-IN", "gu-IN", "hi-IN", "kn-IN", "ml-IN", "mr-IN", "od-IN", "pa-IN", "ta-IN", "te-IN"}

QUERY_PREFIX = "Represent this sentence for searching relevant passages: "

PLACE_COLS = ["id", "category", "name", "address", "lat", "lon", "phone", "hours", "notes"]
SUGG_COLS = ["place_id", "text", "submitted_at", "status"]

SYNC_START = "<!-- AUTO_SYNCED_PLACES_START -->"
SYNC_END = "<!-- AUTO_SYNCED_PLACES_END -->"

SYSTEM_PROMPT = """You are a helpful, calm assistant for elderly pilgrims at the Godavari Pushkaralu festival.
Answer ONLY using the CONTEXT provided. Never invent places, phone numbers, timings or directions.
Cite the place IDs you used in square brackets when available, like [P001].
If the context does not contain the answer, say you do not have that information and suggest asking at the nearest information center or Admin Block.
For any emergency (medical, crime, lost child), tell the person to call 112 first.
Entries marked "Community tips" are suggestions from other visitors, not official facts: mention them as tips.
When DEVICE LOCATION & NEAREST SERVICES BY SEGMENT is in the CONTEXT, tell the user exact distances (in meters or km) and walking time to each requested or relevant service (such as hospitals, medical camps, parking, ghats, help centres, admin block) along with live availability/phone details. Keep the answer warm, clear, and concise so it sounds natural when spoken aloud. Write phone numbers as digits."""

NO_INFO_EN = (
    "Sorry, I don't have information about that. "
    "Please ask at the nearest information center or Admin Block, or call 112 in an emergency."
)

SAMPLE_PLACES_CSV = """id,category,name,address,lat,lon,phone,hours,notes
P001,admin_block,Main Admin Block & Control Room,Near Pushkar Ghat Main Gate (Gate 1),17.0040,81.7745,112,24 hours,Central coordination office, lost and found desk, elder wheelchair passes, and help desk supervision
P002,medical,Medical Camp - Main Ghat,Near Main Ghat Gate 1,17.0038,81.7695,108,24 hours,First aid, doctors on duty, ORS packets, oxygen, ambulance on standby
P003,medical,Area Government Hospital,Station Road Rajamahendravaram,17.0005,81.7900,108,24 hours,Emergency ward, X-ray, blood bank, 40 beds
P004,parking,Riverbank Parking Lot 1 - Block A (2-Wheelers),Opposite Main Ghat North Entrance,17.0061,81.7831,,24 hours,60 two-wheeler parking slots, shaded walkway to Gate 1
P005,parking,Riverbank Parking Lot 1 - Block B (Cars),Opposite Main Ghat East Road,17.0059,81.7833,,24 hours,40 car parking slots, battery shuttle drop point for senior citizens
P006,parking,Riverbank Parking Lot 1 - Block C (Buses),Main Approach Road Parking Zone,17.0062,81.7828,,24 hours,20 pilgrim bus bays, direct pedestrian path to help centre
P007,parking,South Ghat Parking Lot 2,Near South Ghat Entrance,16.9941,81.7891,,24 hours,50 car slots and 80 two-wheeler slots, wheelchair shuttle available
P008,elder_center,Senior Citizens Rest & Priority Area,Next to Gate 2 Main Ghat,17.0008,81.7745,,5 AM - 9 PM,Shaded seating, wheelchairs, drinking water, clean toilets, volunteers to assist elders
P009,police_booth,Police Help Booth 1,Gate 1 Main Ghat,17.0040,81.7800,100,24 hours,Lost and found, missing person reports, crowd guidance
P010,info_center,Pilgrim Information Center,Opposite Main Ghat Parking Lot 1,17.0042,81.7825,,5 AM - 10 PM,Ghat timings, volunteer help desk, announcement counter
P011,travel,Central Bus Stand Shuttle Hub,Central Bus Stand,17.0050,81.7960,,24 hours,Free shuttle to Main Ghat and Elder Drop-off Point every 15 minutes
"""

SAMPLE_SUGGESTIONS_CSV = """place_id,text,submitted_at,status
P002,Queue at the Main Ghat medical camp is shortest before 8 AM.,2026-12-01,approved
P008,Wheelchair volunteers are available right at Gate 2 if you ask at the desk.,2026-12-02,approved
,Ghat steps get slippery in the early morning; elders should use the handrail ramp at Gate 2.,2026-12-02,approved
P003,Night pharmacy counter is open at the back entrance of Area Hospital.,2026-12-03,pending
"""

DEFAULT_MD_TEMPLATE = """# Godavari Pushkaralu — Elder Voice Assistant Knowledge Base

> **Admin Instructions:** This Markdown (`.md`) document communicates directly with the Qwen model for Elder Mode voice answers. Edit any section below and save to immediately update what elders hear in Telugu, Hindi, or English.

## Main Admin Block & Important Contacts
- **[ADMIN-01] Main Admin Block & Command Centre**: Located at Gate 1 Plaza near Main Pushkar Ghat. Open 24 hours. Handles VIP/elderly battery-cart passes, announcements, lost-and-found escalations, and officer coordination. Emergency helpline: 112.
- **Emergency Numbers**: Police `100`, Ambulance `108`, Unified Festival Emergency `112`.
- **Elder Priority Bathing & Rest**: Senior citizens and differently-abled pilgrims can enter through **Gate 2 Priority Ramp** without standing in the general queue. Free battery buggies run between Parking Lot 1 and Gate 2 every 10 minutes.

## Important Announcements & Guidance
- Drinking water kiosks and clean restrooms are placed every 100 meters along the Main Ghat corridor and inside every Help Centre.
- If someone gets separated from their family, stay at the nearest Help Centre or Police Booth — volunteers will register a missing-person wristband check immediately.

"""


_STOP = {
    "a", "an", "and", "are", "as", "at", "be", "by", "can", "do", "does", "for", "from", "get",
    "how", "i", "in", "is", "it", "me", "my", "near", "nearest", "of", "on", "or", "please",
    "show", "tell", "that", "the", "there", "these", "this", "to", "what", "where", "which", "who",
}


def _tok(s: str) -> list[str]:
    words = re.findall(r"[a-z0-9]+", (s or "").lower())
    filtered = [w for w in words if w not in _STOP]
    return filtered or words


def _to_float(val: Any) -> float | None:
    if val in (None, ""):
        return None
    try:
        v = float(val)
        return None if math.isnan(v) else v
    except (TypeError, ValueError):
        return None


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def normalize_lang(code: str | None) -> str:
    if not code:
        return "en-IN"
    c = code.strip()
    low = c.lower()
    if low in ("auto", "unknown"):
        return "auto"
    short = {
        "te": "te-IN", "telugu": "te-IN", "te-in": "te-IN",
        "hi": "hi-IN", "hindi": "hi-IN", "hi-in": "hi-IN",
        "en": "en-IN", "english": "en-IN", "en-in": "en-IN", "en-us": "en-IN",
        "ta": "ta-IN", "kn": "kn-IN", "ml": "ml-IN", "mr": "mr-IN", "bn": "bn-IN",
        "gu": "gu-IN", "pa": "pa-IN", "od": "od-IN",
    }
    return short.get(low, c)


def _char_ngrams(text: str, n_min: int = 3, n_max: int = 4) -> Counter:
    clean = re.sub(r"\s+", " ", (text or "").lower()).strip()
    padded = f" {clean} "
    counts: Counter = Counter()
    for n in range(n_min, n_max + 1):
        for i in range(max(0, len(padded) - n + 1)):
            counts[padded[i:i + n]] += 1
    return counts


def parse_csv_rows(csv_text: str, default_cols: list[str]) -> list[dict[str, str]]:
    if not (csv_text or "").strip():
        return []
    reader = csv.DictReader(io.StringIO(csv_text.strip()))
    out = []
    for i, row in enumerate(reader, 1):
        clean = {str(k).strip().lower(): (str(v).strip() if v is not None else "") for k, v in row.items() if k is not None}
        # Flexible normalization for parking / facility CSVs
        if default_cols == PLACE_COLS:
            norm = {
                "id": clean.get("id") or clean.get("place_id") or f"CSV-{i:03d}",
                "category": clean.get("category") or clean.get("type") or clean.get("kind") or ("parking" if clean.get("parking_area") or clean.get("total_slots") else "place"),
                "name": clean.get("name") or clean.get("place_name") or (
                    f"{clean.get('parking_area', '')} - {clean.get('block', '')}".strip(" -") if clean.get("parking_area") else f"Place {i}"
                ),
                "address": clean.get("address") or clean.get("location") or clean.get("parking_area") or "",
                "lat": clean.get("lat") or clean.get("latitude") or "",
                "lon": clean.get("lon") or clean.get("lng") or clean.get("longitude") or "",
                "phone": clean.get("phone") or clean.get("contact") or "",
                "hours": clean.get("hours") or clean.get("timings") or "24 hours",
                "notes": clean.get("notes") or clean.get("description") or "",
            }
            if clean.get("total_slots") or clean.get("occupied_slots"):
                tot = int(float(clean.get("total_slots") or 0))
                occ = int(float(clean.get("occupied_slots") or 0))
                free = max(0, tot - occ)
                slot_note = f"Parking slots: {free} free out of {tot} total ({occ} occupied)"
                norm["notes"] = f"{slot_note}. {norm['notes']}".strip(". ")
            out.append(norm)
        else:
            out.append({c: clean.get(c, "") for c in default_cols})
    return out


def rows_to_csv(rows: list[dict[str, Any]], cols: list[str]) -> str:
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=cols)
    w.writeheader()
    for r in rows:
        w.writerow({c: r.get(c, "") for c in cols})
    return buf.getvalue()


class ElderBrain:
    """Manages Elder Mode knowledge (.md + CSV + live DB map sync), RAG search, Sarvam & Qwen."""

    def __init__(self, mode: str, get_setting: Callable[[str], str | None], set_setting: Callable[[str, str], None], list_collection: Callable[[str], list[dict]]):
        self.mode = mode
        self.get_setting = get_setting
        self.set_setting = set_setting
        self.list_collection = list_collection
        self.md_path = DATA_DIR / f"elder_knowledge_{mode}.md"
        self._lock = threading.RLock()
        self._initialized = False
        self._sig: str | None = None
        self._docs: list[dict[str, Any]] = []
        self._bm25: BM25Okapi | None = None
        self._dense_emb: np.ndarray | None = None
        self._embedder = None
        self._embedder_checked = False
        self._tfidf_vocab: dict[str, int] = {}
        self._tfidf_mat: np.ndarray | None = None
        self._tfidf_idf: np.ndarray | None = None
        self._hf_tok = None
        self._hf_model = None

    # ------------------------------------------------------------------ config
    def get_config(self) -> dict[str, Any]:
        raw = self.get_setting("elder_brain_cfg")
        saved = json.loads(raw) if raw else {}
        return {
            "sarvam_api_key": saved.get("sarvam_api_key") or os.getenv("SARVAM_API_KEY", "").strip(),
            "qwen_api_url": saved.get("qwen_api_url") or os.getenv("QWEN_API_URL", "").strip(),
            "qwen_model": saved.get("qwen_model") or os.getenv("QWEN_MODEL", "Qwen/Qwen3-4B-Instruct-2507").strip(),
            "qwen_api_key": saved.get("qwen_api_key") or os.getenv("QWEN_API_KEY", "").strip(),
            "llm_mode": saved.get("llm_mode") or os.getenv("LLM_MODE", "auto").strip(),
            "translate_style": saved.get("translate_style") or "modern-colloquial",
            "min_score": float(saved.get("min_score", 0.14)),
            "top_k": int(saved.get("top_k", 6)),
            "tts_enabled": bool(saved.get("tts_enabled", True)),
            "tts_speaker": saved.get("tts_speaker") if saved.get("tts_speaker") in self.V3_SPEAKERS else "ritu",
        }

    def save_config(self, patch: dict[str, Any]) -> dict[str, Any]:
        cur = self.get_config()
        for k in ("sarvam_api_key", "qwen_api_url", "qwen_model", "qwen_api_key", "llm_mode", "translate_style", "tts_speaker"):
            if k in patch and patch[k] is not None:
                # Avoid overwriting real key with masked placeholder
                if k in ("sarvam_api_key", "qwen_api_key") and str(patch[k]).startswith("••"):
                    continue
                cur[k] = str(patch[k]).strip()
        if "min_score" in patch and patch["min_score"] is not None:
            cur["min_score"] = float(patch["min_score"])
        if "top_k" in patch and patch["top_k"] is not None:
            cur["top_k"] = max(1, min(15, int(patch["top_k"])))
        if "tts_enabled" in patch:
            cur["tts_enabled"] = bool(patch["tts_enabled"])
        self.set_setting("elder_brain_cfg", json.dumps(cur))
        return self.public_config(cur)

    @staticmethod
    def public_config(cfg: dict[str, Any]) -> dict[str, Any]:
        def mask(s: str) -> str:
            return ("••••" + s[-4:]) if len(s) > 6 else ("••••" if s else "")
        return {
            **cfg,
            "sarvam_configured": bool(cfg.get("sarvam_api_key")),
            "qwen_configured": bool(cfg.get("qwen_api_url")) or cfg.get("llm_mode") == "local_hf",
            "sarvam_api_key": mask(cfg.get("sarvam_api_key", "")),
            "qwen_api_key": mask(cfg.get("qwen_api_key", "")),
        }

    # ------------------------------------------------------------------ knowledge (.md + csv + live map)
    def ensure_initialized(self):
        if self._initialized:
            return
        with self._lock:
            if self._initialized:
                return
            self._initialized = True
            if self.get_setting("elder_places_csv") is None:
                self.set_setting("elder_places_csv", SAMPLE_PLACES_CSV if self.mode == "demo" else rows_to_csv([], PLACE_COLS))
            if self.get_setting("elder_suggestions_csv") is None:
                self.set_setting("elder_suggestions_csv", SAMPLE_SUGGESTIONS_CSV if self.mode == "demo" else rows_to_csv([], SUGG_COLS))
            if self.get_setting("elder_md") is None:
                self.sync_map_into_md(base_md=DEFAULT_MD_TEMPLATE)
            else:
                self._mirror_md(self.get_setting("elder_md") or "")

    def _mirror_md(self, md_text: str):
        try:
            self.md_path.write_text(md_text, encoding="utf-8")
        except Exception:
            pass

    def get_md(self) -> str:
        self.ensure_initialized()
        return self.get_setting("elder_md") or ""

    def set_md(self, md_text: str) -> str:
        self.ensure_initialized()
        self.set_setting("elder_md", md_text)
        self._mirror_md(md_text)
        self._sig = None
        return md_text

    def get_places_csv(self) -> str:
        self.ensure_initialized()
        return self.get_setting("elder_places_csv") or ""

    def set_places_csv(self, csv_text: str, sync_md: bool = True) -> list[dict[str, str]]:
        rows = parse_csv_rows(csv_text, PLACE_COLS)
        canonical = rows_to_csv(rows, PLACE_COLS)
        self.set_setting("elder_places_csv", canonical)
        if sync_md:
            self.sync_map_into_md()
        self._sig = None
        return rows

    def get_suggestions_csv(self) -> str:
        self.ensure_initialized()
        return self.get_setting("elder_suggestions_csv") or ""

    def set_suggestions_csv(self, csv_text: str, sync_md: bool = True) -> list[dict[str, str]]:
        rows = parse_csv_rows(csv_text, SUGG_COLS)
        canonical = rows_to_csv(rows, SUGG_COLS)
        self.set_setting("elder_suggestions_csv", canonical)
        if sync_md:
            self.sync_map_into_md()
        self._sig = None
        return rows

    def add_suggestion(self, text: str, place_id: str = "", status: str = "approved") -> list[dict[str, str]]:
        rows = parse_csv_rows(self.get_suggestions_csv(), SUGG_COLS)
        rows.append({
            "place_id": place_id.strip(),
            "text": text.strip(),
            "submitted_at": time.strftime("%Y-%m-%d"),
            "status": status.strip().lower() or "pending",
        })
        return self.set_suggestions_csv(rows_to_csv(rows, SUGG_COLS), sync_md=True)

    def update_suggestion_status(self, index: int, status: str) -> list[dict[str, str]]:
        rows = parse_csv_rows(self.get_suggestions_csv(), SUGG_COLS)
        if not (0 <= index < len(rows)):
            raise IndexError("Suggestion index out of range")
        rows[index]["status"] = status.strip().lower()
        return self.set_suggestions_csv(rows_to_csv(rows, SUGG_COLS), sync_md=True)

    def delete_suggestion(self, index: int) -> list[dict[str, str]]:
        rows = parse_csv_rows(self.get_suggestions_csv(), SUGG_COLS)
        if not (0 <= index < len(rows)):
            raise IndexError("Suggestion index out of range")
        rows.pop(index)
        return self.set_suggestions_csv(rows_to_csv(rows, SUGG_COLS), sync_md=True)

    def _collect_live_entries(self) -> list[dict[str, Any]]:
        """Collects CSV places + approved tips + all live map entities (parking slots, medical, ghats, help centres)."""
        places = parse_csv_rows(self.get_setting("elder_places_csv") or "", PLACE_COLS)
        suggs = parse_csv_rows(self.get_setting("elder_suggestions_csv") or "", SUGG_COLS)
        approved = [s for s in suggs if s.get("status", "").strip().lower() == "approved"]
        tips_by_place: dict[str, list[str]] = {}
        general_tips: list[str] = []
        for s in approved:
            pid = s.get("place_id", "").strip()
            if pid:
                tips_by_place.setdefault(pid, []).append(s["text"])
            elif s.get("text"):
                general_tips.append(s["text"])

        entries: list[dict[str, Any]] = []
        for p in places:
            lat = _to_float(p.get("lat"))
            lon = _to_float(p.get("lon"))
            cat = p["category"].replace("_", " ")
            txt = (
                f"[{p['id']}] {p['name']} ({cat}). "
                f"Address: {p['address'] or 'not listed'}. "
                f"Phone: {p['phone'] or 'not listed'}. "
                f"Hours: {p['hours'] or 'not listed'}. "
                f"Notes: {p['notes'] or 'none'}."
            )
            if p["id"] in tips_by_place:
                txt += " Community tips: " + " | ".join(tips_by_place[p["id"]])
            entries.append({"id": p["id"], "category": p["category"], "text": txt, "lat": lat, "lon": lon, "source": "csv"})

        for idx, tip in enumerate(general_tips, 1):
            gid = f"G{idx:03d}"
            entries.append({"id": gid, "category": "tip", "text": f"[{gid}] Community tip: {tip}", "lat": None, "lon": None, "source": "csv"})

        # Live Parking Blocks from Map/Admin
        for i, b in enumerate(self.list_collection("parking_blocks"), 1):
            tot = int(b.get("total_slots") or 0)
            occ = int(b.get("occupied_slots") or 0)
            free = max(0, tot - occ)
            pid = f"PARK-{i:02d}"
            area = b.get("parking_area") or "Parking Area"
            status_word = "FULL" if free == 0 else f"{free} free slots out of {tot}"
            txt = f"[{pid}] {area} - {b.get('name', 'Block')} (parking slot block). Live status: {status_word} ({occ} occupied). Located near {area}."
            entries.append({"id": pid, "category": "parking", "text": txt, "lat": _to_float(b.get("lat")), "lon": _to_float(b.get("lon")), "source": "live_map"})

        # Live Hospitals & Medical Camps from Map/Admin
        for i, h in enumerate(self.list_collection("hospitals"), 1):
            pid = f"MED-{i:02d}"
            kind = (h.get("kind") or "hospital").replace("_", " ")
            beds = h.get("beds_available")
            beds_txt = f" Beds available: {beds}." if beds is not None else ""
            txt = f"[{pid}] {h.get('name', 'Medical facility')} ({kind}). Phone: {h.get('phone') or '108'}. Hours: 24 hours.{beds_txt}"
            entries.append({"id": pid, "category": "medical", "text": txt, "lat": _to_float(h.get("lat")), "lon": _to_float(h.get("lon")), "source": "live_map"})

        # Live Facilities (parking lots, ambulance stations, bike ambulance, stretcher relay, emergency access)
        for i, f in enumerate(self.list_collection("facilities"), 1):
            pid = f"FAC-{i:02d}"
            kind = (f.get("kind") or "facility").replace("_", " ")
            note = f" Notes: {f['note']}." if f.get("note") else ""
            txt = f"[{pid}] {f.get('name', 'Facility')} ({kind}).{note}"
            entries.append({"id": pid, "category": f.get("kind") or "facility", "text": txt, "lat": _to_float(f.get("lat")), "lon": _to_float(f.get("lon")), "source": "live_map"})

        # Live Help Centres
        for i, hc in enumerate(self.list_collection("help_centres"), 1):
            pid = f"HELP-{i:02d}"
            te = f" (Telugu: {hc['name_te']})" if hc.get("name_te") else ""
            txt = f"[{pid}] {hc.get('name', 'Help Centre')}{te} (help centre / missing-person desk). Phone: {hc.get('phone') or 'not listed'}."
            entries.append({"id": pid, "category": "help_centre", "text": txt, "lat": _to_float(hc.get("lat")), "lon": _to_float(hc.get("lon")), "source": "live_map"})

        # Live Ghats & Crowd Level
        lvl_names = {1: "Low crowd", 2: "Moderate crowd", 3: "High crowd", 4: "CRITICAL crowd"}
        for i, g in enumerate(self.list_collection("ghats"), 1):
            pid = f"GHAT-{i:02d}"
            lvl = lvl_names.get(int(g.get("current_level") or 1), "Low crowd")
            ppl = int(g.get("current_people") or 0)
            cap = int(g.get("capacity") or 0)
            te = f" (Telugu: {g['name_te']})" if g.get("name_te") else ""
            txt = f"[{pid}] {g.get('name', 'Ghat')}{te} (bathing ghat). Current crowd status: {lvl} ({ppl} people / {cap} capacity)."
            entries.append({"id": pid, "category": "ghat", "text": txt, "lat": _to_float(g.get("lat")), "lon": _to_float(g.get("lon")), "source": "live_map"})

        return entries

    def sync_map_into_md(self, base_md: str | None = None) -> str:
        """Regenerates the auto-synced section of elder_md from CSV + live map entities while keeping custom Admin MD text."""
        cur = base_md if base_md is not None else (self.get_setting("elder_md") or DEFAULT_MD_TEMPLATE)
        entries = self._collect_live_entries()

        groups = {
            "admin_block": ("Admin Block & Information Centres", []),
            "parking": ("Parking Lots & Live Parking Slots", []),
            "medical": ("Medical Camps, Hospitals & Ambulance Points", []),
            "elder_center": ("Senior Citizen & Help Centres", []),
            "ghat": ("Bathing Ghats & Live Crowd Status", []),
            "other": ("Other Uploaded Places, Travel & Community Tips", []),
        }
        for e in entries:
            cat = e["category"]
            if cat in ("admin_block", "info_center", "police_booth"):
                groups["admin_block"][1].append(e)
            elif cat == "parking":
                groups["parking"][1].append(e)
            elif cat in ("medical", "ambulance_station", "ambulance_access", "bike_ambulance", "stretcher_relay", "emergency_access"):
                groups["medical"][1].append(e)
            elif cat in ("elder_center", "help_centre"):
                groups["elder_center"][1].append(e)
            elif cat == "ghat":
                groups["ghat"][1].append(e)
            else:
                groups["other"][1].append(e)

        lines = [
            SYNC_START,
            "## Map Locations, Parking Slots & Uploaded CSV Directory (Auto-Synced)",
            f"_Last synced: {time.strftime('%Y-%m-%d %H:%M:%S UTC', time.gmtime())}_",
            "",
        ]
        for _, (title, items) in groups.items():
            if not items:
                continue
            lines.append(f"### {title}")
            for it in items:
                coords = f" <!-- coords:{it['lat']:.5f},{it['lon']:.5f} -->" if (it["lat"] is not None and it["lon"] is not None) else ""
                lines.append(f"- {it['text']}{coords}")
            lines.append("")
        lines.append(SYNC_END)
        synced_block = "\n".join(lines)

        if SYNC_START in cur and SYNC_END in cur:
            before = cur.split(SYNC_START, 1)[0].rstrip()
            after = cur.split(SYNC_END, 1)[1].lstrip()
            updated = before + "\n\n" + synced_block + ("\n\n" + after if after else "\n")
        else:
            updated = cur.rstrip() + "\n\n" + synced_block + "\n"

        self.set_setting("elder_md", updated)
        self._mirror_md(updated)
        self._sig = None
        return updated

    # ------------------------------------------------------------------ RAG indexing & search
    def _parse_md_docs(self, md_text: str) -> list[dict[str, Any]]:
        """Parses every heading section and bullet in the .md file into searchable passages."""
        docs: list[dict[str, Any]] = []
        section = "General Guide"
        para_buf: list[str] = []

        def flush_para():
            if not para_buf:
                return
            joined = " ".join(para_buf).strip()
            para_buf.clear()
            if joined and not joined.startswith("> **Admin Instructions"):
                m_id = re.search(r"\[([A-Z0-9_-]+)\]", joined)
                docs.append({
                    "id": m_id.group(1) if m_id else f"MD-{len(docs)+1:03d}",
                    "text": f"[{section}] {joined}",
                    "lat": None,
                    "lon": None,
                })

        for raw_line in (md_text or "").splitlines():
            line = raw_line.strip()
            if not line or line in (SYNC_START, SYNC_END) or line.startswith("_Last synced:"):
                flush_para()
                continue
            if line.startswith("#"):
                flush_para()
                section = line.lstrip("#").strip()
                continue
            if line.startswith("- ") or line.startswith("* "):
                flush_para()
                item = line[2:].strip()
                lat, lon = None, None
                cm = re.search(r"<!--\s*coords:([-\d.]+),([-\d.]+)\s*-->", item)
                if cm:
                    lat, lon = float(cm.group(1)), float(cm.group(2))
                    item = re.sub(r"<!--\s*coords:[^>]+-->", "", item).strip()
                m_id = re.search(r"\[([A-Z0-9_-]+)\]", item)
                docs.append({
                    "id": m_id.group(1) if m_id else f"MD-{len(docs)+1:03d}",
                    "text": f"{section}: {item}",
                    "lat": lat,
                    "lon": lon,
                })
                continue
            para_buf.append(line)
        flush_para()
        return docs

    def _maybe_get_embedder(self):
        if not self._embedder_checked:
            self._embedder_checked = True
            try:
                from sentence_transformers import SentenceTransformer
                self._embedder = SentenceTransformer("BAAI/bge-small-en-v1.5")
            except Exception:
                self._embedder = None
        return self._embedder

    def refresh_index(self, force: bool = False):
        with self._lock:
            self.ensure_initialized()
            md_text = self.get_md()
            # Also include fresh live parking slot lines so slot changes are reflected immediately
            live_entries = self._collect_live_entries()
            live_park = [e for e in live_entries if e["source"] == "live_map" and e["category"] == "parking"]
            sig_src = md_text + "||" + json.dumps([e["text"] for e in live_park], sort_keys=True)
            sig = hashlib.md5(sig_src.encode("utf-8")).hexdigest()
            if sig == self._sig and not force:
                return

            docs = self._parse_md_docs(md_text)
            # Replace stale synced parking lines with live parking slot status if any
            existing_ids = {d["id"] for d in docs}
            for lp in live_park:
                if lp["id"] in existing_ids:
                    for d in docs:
                        if d["id"] == lp["id"]:
                            d["text"] = f"Live Parking Slot Status: {lp['text']}"
                            d["lat"] = lp["lat"]
                            d["lon"] = lp["lon"]
                else:
                    docs.append({"id": lp["id"], "text": f"Live Parking Slot Status: {lp['text']}", "lat": lp["lat"], "lon": lp["lon"]})

            if not docs:
                docs = [{"id": "INFO-01", "text": "Godavari Pushkaralu Elder Help Desk. Emergency number: 112.", "lat": None, "lon": None}]

            self._docs = docs
            texts = [d["text"] for d in docs]
            tokenized = [_tok(t) or ["empty"] for t in texts]
            self._bm25 = BM25Okapi(tokenized)

            emb_model = self._maybe_get_embedder()
            if emb_model is not None:
                self._dense_emb = emb_model.encode(texts, normalize_embeddings=True)
            else:
                self._dense_emb = None
                self._build_char_tfidf(texts)

            self._sig = sig

    def _build_char_tfidf(self, texts: list[str]):
        doc_grams = [_char_ngrams(t) for t in texts]
        df: Counter = Counter()
        for cg in doc_grams:
            for g in cg:
                df[g] += 1
        vocab = {g: i for i, (g, _) in enumerate(df.most_common(4000))}
        self._tfidf_vocab = vocab
        n_docs = len(texts)
        idf = np.zeros(len(vocab), dtype=np.float32)
        for g, idx in vocab.items():
            idf[idx] = math.log((1 + n_docs) / (1 + df[g])) + 1.0
        self._tfidf_idf = idf
        mat = np.zeros((n_docs, len(vocab)), dtype=np.float32)
        for r, cg in enumerate(doc_grams):
            for g, cnt in cg.items():
                idx = vocab.get(g)
                if idx is not None:
                    mat[r, idx] = (1.0 + math.log(cnt)) * idf[idx]
            norm = np.linalg.norm(mat[r])
            if norm > 0:
                mat[r] /= norm
        self._tfidf_mat = mat

    def _char_sim(self, query: str) -> np.ndarray:
        if self._tfidf_mat is None or not self._tfidf_vocab:
            return np.zeros(len(self._docs), dtype=np.float32)
        q_grams = _char_ngrams(query)
        qv = np.zeros(len(self._tfidf_vocab), dtype=np.float32)
        for g, cnt in q_grams.items():
            idx = self._tfidf_vocab.get(g)
            if idx is not None:
                qv[idx] = (1.0 + math.log(cnt)) * self._tfidf_idf[idx]
        norm = np.linalg.norm(qv)
        if norm > 0:
            qv /= norm
        return self._tfidf_mat @ qv

    def search(self, query: str, k: int = 6, user_loc: tuple[float, float] | None = None) -> list[dict[str, Any]]:
        self.refresh_index()
        bm = np.array(self._bm25.get_scores(_tok(query)), dtype=float)
        if bm.max() > 0:
            bm = bm / bm.max()

        if self._dense_emb is not None and self._embedder is not None:
            qv = self._embedder.encode(QUERY_PREFIX + query, normalize_embeddings=True)
            sem = self._dense_emb @ qv
            score = 0.7 * sem + 0.3 * bm
        else:
            sem = self._char_sim(query)
            score = 0.45 * sem + 0.55 * bm

        dist = np.full(len(self._docs), np.nan)
        if user_loc is not None:
            for i, d in enumerate(self._docs):
                if d["lat"] is not None and d["lon"] is not None:
                    dist[i] = haversine_km(user_loc[0], user_loc[1], d["lat"], d["lon"])
            score = score + 0.2 * np.where(np.isnan(dist), 0.0, 1.0 / (1.0 + np.nan_to_num(dist)))

        order = np.argsort(-score)[:k]
        return [
            {
                "id": self._docs[i]["id"],
                "text": self._docs[i]["text"],
                "relevance": float(max(sem[i], bm[i])),
                "score": float(score[i]),
                "dist": None if np.isnan(dist[i]) else round(float(dist[i]), 2),
            }
            for i in order
        ]

    # ------------------------------------------------------------------ Sarvam STT / Translate / TTS
    @staticmethod
    def _to_wav(src_path: str, out_path: str) -> str:
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-i", src_path, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", out_path],
            check=True,
        )
        return out_path

    @staticmethod
    def _duration(path: str) -> float:
        o = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", path],
            capture_output=True, text=True, check=True,
        )
        return float(o.stdout.strip())

    @staticmethod
    def _sarvam_stt_wav(wav_path: str, api_key: str, language_code: str = "unknown") -> tuple[str, str | None]:
        with open(wav_path, "rb") as f:
            r = requests.post(
                STT_URL,
                headers={"api-subscription-key": api_key},
                timeout=120,
                data={"model": "saaras:v4", "mode": "transcribe", "language_code": language_code or "unknown"},
                files={"file": ("audio.wav", f, "audio/wav")},
            )
        if r.status_code != 200:
            raise RuntimeError(f"Sarvam STT {r.status_code}: {r.text[:300]}")
        j = r.json()
        return j.get("transcript", "").strip(), j.get("language_code")

    def sarvam_stt(self, audio_bytes: bytes, filename: str, api_key: str, language_hint: str = "auto") -> tuple[str, str]:
        if not api_key:
            raise RuntimeError("SARVAM_API_KEY is not configured. Set it in .env or Admin -> Elder Brain.")
        ext = Path(filename or "voice.webm").suffix or ".webm"
        lang_param = "unknown" if language_hint in ("auto", "unknown", "") else normalize_lang(language_hint)
        with tempfile.TemporaryDirectory() as tmp:
            src = str(Path(tmp) / f"input{ext}")
            wav = str(Path(tmp) / "audio.wav")
            Path(src).write_bytes(audio_bytes)
            self._to_wav(src, wav)
            dur = self._duration(wav)
            if dur <= 29.0:
                txt, det = self._sarvam_stt_wav(wav, api_key, lang_param)
                return txt, normalize_lang(det or (lang_param if lang_param != "unknown" else "en-IN"))
            pat = str(Path(tmp) / "chunk_%03d.wav")
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", wav, "-f", "segment", "-segment_time", "25", "-c", "copy", pat], check=True)
            texts, langs = [], []
            for c in sorted(glob.glob(str(Path(tmp) / "chunk_*.wav"))):
                t, l = self._sarvam_stt_wav(c, api_key, lang_param)
                if t:
                    texts.append(t)
                if l:
                    langs.append(normalize_lang(l))
            det_lang = Counter(langs).most_common(1)[0][0] if langs else (lang_param if lang_param != "unknown" else "en-IN")
            return " ".join(texts).strip(), det_lang

    @staticmethod
    def _split_text(text: str, limit: int) -> list[str]:
        parts, cur = [], ""
        for line in text.split("\n"):
            while len(line) > limit:
                cut = line.rfind(". ", 0, limit)
                cut = cut + 1 if cut > 0 else limit
                if cur:
                    parts.append(cur)
                    cur = ""
                parts.append(line[:cut].strip())
                line = line[cut:].strip()
            if len(cur) + len(line) + 1 > limit:
                if cur:
                    parts.append(cur)
                cur = line
            else:
                cur = (cur + "\n" + line) if cur else line
        if cur:
            parts.append(cur)
        return parts

    def sarvam_translate(self, text: str, src: str, tgt: str, api_key: str, style: str = "modern-colloquial") -> tuple[str, str]:
        if not text.strip() or src == tgt:
            return text, ("en-IN" if src == "auto" else src)
        if not api_key:
            return text, ("en-IN" if src == "auto" else src)
        use_mayura = (src == "auto" or src in MAYURA) and tgt in MAYURA
        model = "mayura:v1" if use_mayura else "sarvam-translate:v1"
        limit = 900 if use_mayura else 1900
        out, detected = [], src
        for chunk in self._split_text(text, limit):
            payload = {
                "input": chunk,
                "source_language_code": src,
                "target_language_code": tgt,
                "model": model,
                "mode": style if use_mayura else "formal",
            }
            r = requests.post(
                TR_URL,
                headers={"api-subscription-key": api_key, "Content-Type": "application/json"},
                json=payload,
                timeout=60,
            )
            if r.status_code != 200:
                raise RuntimeError(f"Sarvam translate {r.status_code}: {r.text[:300]}")
            j = r.json()
            out.append(j["translated_text"])
            detected = j.get("source_language_code", detected)
        return "\n".join(out), normalize_lang(detected)

    V3_SPEAKERS = {"ritu", "shubh", "priya", "neha", "rahul", "pooja", "rohan", "kavya", "amit", "dev"}

    def sarvam_tts(self, text: str, lang: str, api_key: str, speaker: str = "ritu") -> str | None:
        if not text.strip() or not api_key:
            return None
        tgt = normalize_lang(lang)
        if tgt not in MAYURA:
            tgt = "en-IN"
        spk = speaker if speaker in self.V3_SPEAKERS else "ritu"
        chunk = text.strip()[:480]
        try:
            r = requests.post(
                TTS_URL,
                headers={"api-subscription-key": api_key, "Content-Type": "application/json"},
                json={"inputs": [chunk], "target_language_code": tgt, "model": "bulbul:v3", "speaker": spk},
                timeout=60,
            )
            if r.status_code != 200:
                return None
            audios = r.json().get("audios") or []
            if not audios:
                return None
            return "data:audio/wav;base64," + audios[0]
        except Exception:
            return None

    # ------------------------------------------------------------------ Qwen 4B / 7B LLM
    @staticmethod
    def _clean_qwen_output(text: str) -> str:
        # Remove optional <think>...</think> reasoning block emitted by Qwen3 models
        cleaned = re.sub(r"<think>.*?</think>", "", text or "", flags=re.DOTALL).strip()
        return cleaned or (text or "").strip()

    def _ask_local_hf(self, messages: list[dict[str, str]], model_path: str) -> str:
        import torch
        from transformers import AutoModelForCausalLM, AutoTokenizer

        if self._hf_model is None:
            native_bf16 = torch.cuda.is_available() and torch.cuda.get_device_capability()[0] >= 8
            dtype = torch.bfloat16 if native_bf16 else (torch.float16 if torch.cuda.is_available() else torch.float32)
            self._hf_tok = AutoTokenizer.from_pretrained(model_path)
            self._hf_model = AutoModelForCausalLM.from_pretrained(model_path, device_map="auto", torch_dtype=dtype)
            self._hf_model.eval()
        inputs = self._hf_tok.apply_chat_template(
            messages, add_generation_prompt=True, tokenize=True, return_dict=True, return_tensors="pt"
        ).to(self._hf_model.device)
        with torch.no_grad():
            out = self._hf_model.generate(**inputs, max_new_tokens=400, do_sample=False)
        raw = self._hf_tok.decode(out[0][inputs["input_ids"].shape[-1]:], skip_special_tokens=True)
        return self._clean_qwen_output(raw)

    def _ask_qwen_http(self, messages: list[dict[str, str]], cfg: dict[str, Any]) -> str:
        url = cfg["qwen_api_url"].rstrip("/")
        model = cfg["qwen_model"] or "Qwen/Qwen3-4B-Instruct-2507"
        headers = {"Content-Type": "application/json"}
        if cfg.get("qwen_api_key"):
            headers["Authorization"] = f"Bearer {cfg['qwen_api_key']}"

        # Support Ollama native /api/chat OR OpenAI-compatible /v1/chat/completions
        if url.endswith("/api/chat"):
            payload = {"model": model, "messages": messages, "stream": False, "options": {"temperature": 0.0, "num_predict": 400}}
            r = requests.post(url, headers=headers, json=payload, timeout=120)
            r.raise_for_status()
            return self._clean_qwen_output(r.json().get("message", {}).get("content", ""))

        if not url.endswith("/chat/completions"):
            url = url + ("/v1/chat/completions" if not url.endswith("/v1") else "/chat/completions")
        payload = {"model": model, "messages": messages, "temperature": 0.0, "max_tokens": 400}
        r = requests.post(url, headers=headers, json=payload, timeout=120)
        r.raise_for_status()
        choices = r.json().get("choices") or []
        return self._clean_qwen_output(choices[0]["message"]["content"] if choices else "")

    _LOC_WORDS = (
        "near", "nearest", "closest", "distance", "far", "around", "nearby", "location",
        "here", "my position", "segment", "hospital", "medical", "parking", "ghat", "service",
        "help", "admin", "shuttle", "bus", "ambulance", "toilet", "water",
    )

    @staticmethod
    def _fmt_dist(km: float) -> str:
        return f"{int(round(km * 1000))} m" if km < 1.0 else f"{km:.2f} km"

    def nearby_by_segment(self, user_loc: tuple[float, float], per_segment: int = 2) -> list[dict[str, Any]]:
        """Computes nearest live map + CSV services grouped by segment from the user's device coordinates."""
        lat0, lon0 = user_loc
        seg_defs = [
            ("Hospitals & Medical", ("medical", "ambulance_station", "ambulance_access", "bike_ambulance", "stretcher_relay", "emergency_access")),
            ("Parking", ("parking",)),
            ("Bathing Ghats", ("ghat",)),
            ("Help Centres & Elder Care", ("help_centre", "elder_center")),
            ("Admin, Police & Info", ("admin_block", "police_booth", "info_center")),
            ("Transport & Shuttles", ("travel",)),
        ]
        entries = self._collect_live_entries()
        out: list[dict[str, Any]] = []
        for seg_name, cats in seg_defs:
            cand = []
            seen_names: set[str] = set()
            for e in entries:
                if e.get("category") not in cats:
                    continue
                if e.get("lat") is None or e.get("lon") is None:
                    continue
                km = haversine_km(lat0, lon0, e["lat"], e["lon"])
                clean_txt = re.sub(r"^\[[^\]]+\]\s*", "", e["text"]).strip()
                name_key = clean_txt.split("(", 1)[0].strip().lower()
                if name_key in seen_names:
                    continue
                seen_names.add(name_key)
                cand.append({
                    "id": e["id"],
                    "segment": seg_name,
                    "category": e["category"],
                    "name": clean_txt.split("(", 1)[0].strip(),
                    "detail": clean_txt,
                    "dist_km": round(km, 3),
                    "dist_m": int(round(km * 1000)),
                    "dist_label": self._fmt_dist(km),
                    "walk_min": max(1, int(round((km / 4.5) * 60))),
                    "lat": e["lat"],
                    "lon": e["lon"],
                })
            cand.sort(key=lambda x: x["dist_km"])
            if cand:
                out.append({"segment": seg_name, "items": cand[:per_segment]})
        return out

    @staticmethod
    def _format_nearby_context(user_loc: tuple[float, float], nearby: list[dict[str, Any]]) -> str:
        if not nearby:
            return ""
        lines = [f"DEVICE LOCATION & NEAREST SERVICES BY SEGMENT (Device GPS: {user_loc[0]:.5f}, {user_loc[1]:.5f}):"]
        for grp in nearby:
            lines.append(f"[{grp['segment']}]")
            for it in grp["items"]:
                lines.append(f"  - [{it['id']}] {it['detail']} — Distance: {it['dist_label']} (~{it['walk_min']} min walk)")
        return "\n".join(lines)

    @classmethod
    def _rag_fallback_answer(
        cls,
        question: str,
        hits: list[dict[str, Any]],
        user_loc: tuple[float, float] | None = None,
        nearby: list[dict[str, Any]] | None = None,
    ) -> str:
        q_low = question.lower()
        lines = []
        if any(w in q_low for w in ("emergency", "ambulance", "accident", "drown", "lost", "missing", "doctor", "sick", "pain", "hurt")):
            lines.append("If this is an emergency, please call 112 immediately.")

        wants_overview = any(w in q_low for w in ("every", "all", "around", "nearby", "near me", "how far", "service", "services", "location", "closest", "nearest"))
        if user_loc is not None and nearby and wants_overview:
            lines.append("Nearest services from your device location:")
            for grp in nearby:
                top = grp["items"][0]
                lines.append(f"{grp['segment']}: [{top['id']}] {top['name']} — {top['dist_label']} (~{top['walk_min']} min walk). {top['detail']}")
            return "\n".join(lines)

        for h in hits[:3]:
            txt = h["text"]
            if h.get("dist") is not None:
                lbl = cls._fmt_dist(h["dist"])
                walk = max(1, int(round((h["dist"] / 4.5) * 60)))
                txt += f" ({lbl} away, ~{walk} min walk)"
            lines.append(txt)
        if not lines and user_loc is not None and nearby:
            for grp in nearby[:4]:
                top = grp["items"][0]
                lines.append(f"{grp['segment']}: {top['name']} — {top['dist_label']} (~{top['walk_min']} min walk)")
        return "\n".join(lines) if lines else NO_INFO_EN

    def ask_qwen(
        self,
        question_en: str,
        hits: list[dict[str, Any]],
        cfg: dict[str, Any],
        user_loc: tuple[float, float] | None = None,
        nearby: list[dict[str, Any]] | None = None,
    ) -> tuple[str, str]:
        hit_ctx = "\n".join(
            f"- {h['text']}" + (f" (Distance from user: {self._fmt_dist(h['dist'])})" if h["dist"] is not None else "")
            for h in hits
        )
        nearby_ctx = self._format_nearby_context(user_loc, nearby or []) if user_loc is not None else ""
        ctx = f"{nearby_ctx}\n\nRELEVANT KNOWLEDGE PASSAGES:\n{hit_ctx}" if nearby_ctx else hit_ctx
        messages = [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": f"CONTEXT:\n{ctx}\n\nQUESTION: {question_en}"},
        ]
        mode = cfg.get("llm_mode", "auto")
        if mode != "rag_only":
            if cfg.get("qwen_api_url"):
                try:
                    ans = self._ask_qwen_http(messages, cfg)
                    if ans:
                        return ans, f"qwen-api ({cfg.get('qwen_model')})"
                except Exception as e:
                    print("Qwen API error, falling back to RAG synthesis:", e)
            elif mode == "local_hf":
                try:
                    ans = self._ask_local_hf(messages, cfg.get("qwen_model") or "Qwen/Qwen3-4B-Instruct-2507")
                    if ans:
                        return ans, f"qwen-local ({cfg.get('qwen_model')})"
                except Exception as e:
                    print("Local Qwen HF error, falling back to RAG synthesis:", e)
        return self._rag_fallback_answer(question_en, hits, user_loc=user_loc, nearby=nearby), "rag-grounded (set QWEN_API_URL for live Qwen 4B/7B)"

    # ------------------------------------------------------------------ full voice / text pipeline
    def run_pipeline(
        self,
        *,
        audio_bytes: bytes | None = None,
        audio_filename: str = "voice.webm",
        text: str | None = None,
        lang_pref: str = "auto",
        user_loc: tuple[float, float] | None = None,
        speak: bool = True,
    ) -> dict[str, Any]:
        cfg = self.get_config()
        api_key = cfg["sarvam_api_key"]
        pref = normalize_lang(lang_pref)

        # 1. Input -> native text + detected language -> English query
        if audio_bytes is not None:
            native, det_lang = self.sarvam_stt(audio_bytes, audio_filename, api_key, language_hint=pref)
            if not native:
                raise RuntimeError("Could not hear speech clearly. Please tap the speaker button and speak again.")
            lang = det_lang if pref == "auto" else pref
            q_en = native if lang == "en-IN" else self.sarvam_translate(native, lang, "en-IN", api_key, cfg["translate_style"])[0]
        else:
            native = (text or "").strip()
            if not native:
                raise RuntimeError("Please speak or enter a question.")
            if pref == "en-IN":
                q_en, lang = native, "en-IN"
            elif api_key:
                q_en, det_lang = self.sarvam_translate(native, pref if pref != "auto" else "auto", "en-IN", api_key, cfg["translate_style"])
                lang = det_lang if pref == "auto" else pref
            else:
                # Without Sarvam key, infer script for Telugu / Devanagari (Hindi)
                if any("\u0c00" <= ch <= "\u0c7f" for ch in native):
                    lang = "te-IN"
                elif any("\u0900" <= ch <= "\u097f" for ch in native):
                    lang = "hi-IN"
                else:
                    lang = "en-IN" if pref == "auto" else pref
                q_en = native

        # 2. Retrieve from MD document + CSV + live map data (+ segment distances from device GPS)
        hits = self.search(q_en, k=cfg["top_k"], user_loc=user_loc)
        top_rel = max((h["relevance"] for h in hits), default=0.0)
        nearby = self.nearby_by_segment(user_loc) if user_loc is not None else []
        q_low = q_en.lower()
        is_loc_query = user_loc is not None and bool(nearby) and any(w in q_low for w in self._LOC_WORDS)

        # 3. Ask Qwen 4B/7B (or refuse when nothing relevant was found)
        if top_rel < cfg["min_score"] and not is_loc_query:
            ans_en, llm_used = NO_INFO_EN, "threshold-guard"
        else:
            ans_en, llm_used = self.ask_qwen(q_en, hits, cfg, user_loc=user_loc, nearby=nearby)

        # 4. Translate answer back to user's language (Telugu / Hindi / English)
        if lang == "en-IN" or not api_key:
            ans_native = ans_en
            translation_note = None if (lang == "en-IN" or api_key) else "Configure SARVAM_API_KEY to enable Telugu/Hindi translation & voice."
        else:
            try:
                ans_native = self.sarvam_translate(ans_en, "en-IN", lang, api_key, cfg["translate_style"])[0]
                translation_note = None
            except Exception as e:
                ans_native = ans_en
                translation_note = f"Could not translate to {lang}: {e}"

        # 5. Sarvam TTS audio for Elder Mode speaker playback
        audio_b64 = None
        if speak and cfg["tts_enabled"] and api_key:
            audio_b64 = self.sarvam_tts(ans_native, lang, api_key, speaker=cfg["tts_speaker"])

        return {
            "lang": lang,
            "question_native": native,
            "question_en": q_en,
            "answer_en": ans_en,
            "answer_native": ans_native,
            "audio_base64": audio_b64,
            "llm_backend": llm_used,
            "translation_note": translation_note,
            "user_loc": {"lat": user_loc[0], "lon": user_loc[1]} if user_loc is not None else None,
            "nearby_segments": nearby,
            "sources": [{"id": h["id"], "dist_km": h["dist"], "relevance": round(h["relevance"], 3)} for h in hits[:3]],
        }
