#!/usr/bin/env python3
"""Murang'a Pre-Election Opinion Poll - web server.

Pure Python standard library + SQLite. No packages to install.
Run:  python3 server.py      then open http://localhost:8000
"""
import csv
import hashlib
import io
import json
import mimetypes
import os
import random
import secrets
import sqlite3
import time
import traceback
from contextlib import closing
from datetime import datetime, timedelta, timezone
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

BASE = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.environ.get("DB_PATH", os.path.join(BASE, "murangapoll.db"))
PUBLIC = os.path.join(BASE, "public")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "admin123")
PORT = int(os.environ.get("PORT", "8000"))
SALT = os.environ.get("POLL_SALT", "murangapoll-salt-change-me")
MAX_PER_IP_PER_DAY = int(os.environ.get("MAX_PER_IP_PER_DAY", "5"))

AGE_BRACKETS = ["18-24", "25-34", "35-44", "45-54", "55-64", "65+"]
GENDERS = ["Male", "Female", "Prefer not to say"]
POSITIONS = ["governor", "senator", "woman_rep", "mp", "mca"]
COUNTYWIDE = ["governor", "senator", "woman_rep"]
POS_LABEL = {"governor": "Governor", "senator": "Senator", "woman_rep": "Woman Rep",
             "mp": "Member of Parliament", "mca": "MCA"}
ISSUES = ["Cost of living", "Jobs for youth", "Roads & infrastructure", "Water",
          "Health services", "Education", "Farm prices (coffee, tea, dairy, macadamia)",
          "Security", "Corruption", "Land & title deeds"]
LIKELY = ["Definitely will vote", "Probably will vote", "Not sure", "Probably won't vote"]

# ---------------------------------------------------------------- geography
GEO = {
    "Kangema": ["Kanyenyaini", "Muguru", "Rwathia"],
    "Mathioya": ["Gitugi", "Kiru", "Kamacharia"],
    "Kiharu": ["Wangu", "Mugoiri", "Mbiri", "Township", "Murarandia", "Gaturi"],
    "Kigumo": ["Kahumbu", "Muthithi", "Kigumo", "Kangari", "Kinyona"],
    "Maragwa": ["Kimorori/Wempa", "Makuyu", "Kambiti", "Kamahuha", "Ichagaki", "Nginda"],
    "Kandara": ["Ng'araria", "Muruka", "Kagundu-Ini", "Gaichanjiru", "Ithiru", "Ruchu"],
    "Gatanga": ["Ithanga", "Kakuzi/Mitubiri", "Mugumo-Ini", "Kihumbu-Ini", "Gatanga", "Kariara"],
}

SCOPE_RANK = {"county": 0, "constituency": 1, "ward": 2, "station": 3}
NEED_RANK = {"governor": 0, "senator": 0, "woman_rep": 0, "mp": 1, "mca": 2}
COL = {"county": None, "constituency": "constituency_id", "ward": "ward_id", "station": "station_id"}

SCHEMA = """
CREATE TABLE IF NOT EXISTS constituencies(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS wards(id INTEGER PRIMARY KEY, constituency_id INTEGER NOT NULL REFERENCES constituencies(id),
  name TEXT NOT NULL, UNIQUE(constituency_id, name));
CREATE TABLE IF NOT EXISTS stations(id INTEGER PRIMARY KEY, ward_id INTEGER NOT NULL REFERENCES wards(id),
  name TEXT NOT NULL, UNIQUE(ward_id, name));
CREATE TABLE IF NOT EXISTS candidates(id INTEGER PRIMARY KEY, name TEXT NOT NULL, party TEXT DEFAULT '',
  position TEXT NOT NULL, constituency_id INTEGER, ward_id INTEGER, pin TEXT UNIQUE NOT NULL,
  is_demo INTEGER DEFAULT 0, created_at TEXT);
CREATE TABLE IF NOT EXISTS respondents(id INTEGER PRIMARY KEY, token_hash TEXT UNIQUE, ip_hash TEXT,
  age_bracket TEXT, gender TEXT, constituency_id INTEGER, ward_id INTEGER, station_id INTEGER,
  top_issue TEXT, likelihood TEXT, is_demo INTEGER DEFAULT 0, created_at TEXT);
CREATE TABLE IF NOT EXISTS votes(id INTEGER PRIMARY KEY,
  respondent_id INTEGER NOT NULL REFERENCES respondents(id) ON DELETE CASCADE,
  position TEXT NOT NULL, candidate_id INTEGER, UNIQUE(respondent_id, position));
CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY, kind TEXT, place TEXT, details TEXT, status TEXT DEFAULT 'new', created_at TEXT);
CREATE INDEX IF NOT EXISTS ix_r_station ON respondents(station_id);
CREATE INDEX IF NOT EXISTS ix_r_ward ON respondents(ward_id);
CREATE INDEX IF NOT EXISTS ix_r_cons ON respondents(constituency_id);
CREATE INDEX IF NOT EXISTS ix_v_pos ON votes(position, candidate_id);
"""


class ApiError(Exception):
    def __init__(self, code, msg):
        super().__init__(msg)
        self.code, self.msg = code, msg


def utcnow():
    return datetime.now(timezone.utc).replace(tzinfo=None)


def now_str(dt=None):
    return (dt or utcnow()).strftime("%Y-%m-%d %H:%M:%S")


def hsh(s):
    return hashlib.sha256((SALT + str(s)).encode()).hexdigest()


def get_db():
    c = sqlite3.connect(DB_PATH, timeout=20)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA foreign_keys=ON")
    return c


MPS = {"Kangema": "Peter Kihungi", "Mathioya": "Edwin Mugo", "Kiharu": "Ndindi Nyoro", "Kigumo": "Joseph Munyoro",
       "Maragua": "Mary Wamaua", "Kandara": "Chege Njuguna", "Gatanga": "Edward Muriu"}
BIOS = {"Irungu Kang'ata": "Governor of Murang'a. He has said he will not defend the seat on a UDA ticket in 2027.",
        "Alice Wahome": "Cabinet Secretary for Lands. She has said Murang'a's next governor should be a woman, signalling interest in the seat.",
        "Joe Nyutu": "Senator for Murang'a County.", "Betty Maina": "Woman Representative for Murang'a County."}


def init_db():
    with closing(get_db()) as c:
        c.execute("PRAGMA journal_mode=WAL")
        c.executescript(SCHEMA)
        c.executescript("CREATE TABLE IF NOT EXISTS agents(id INTEGER PRIMARY KEY, station_id INTEGER NOT NULL, name TEXT DEFAULT '', code TEXT UNIQUE NOT NULL, created_at TEXT);"
                        "CREATE TABLE IF NOT EXISTS tallies(station_id INTEGER, position TEXT, candidate_id INTEGER, votes INTEGER DEFAULT 0, updated_at TEXT, PRIMARY KEY(station_id, candidate_id));"
                        "CREATE TABLE IF NOT EXISTS returns(station_id INTEGER, position TEXT, registered INTEGER, spoilt INTEGER, agent_id INTEGER, status TEXT DEFAULT 'pending', updated_at TEXT, PRIMARY KEY(station_id, position));")
        c.executescript("CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT);"
                        "CREATE TABLE IF NOT EXISTS questions(id INTEGER PRIMARY KEY, text TEXT, options TEXT, multi INTEGER DEFAULT 0);"
                        "CREATE TABLE IF NOT EXISTS answers(id INTEGER PRIMARY KEY, respondent_id INTEGER, question_id INTEGER, answer TEXT);")
        try:
            c.execute("ALTER TABLE respondents ADD COLUMN issues_all TEXT")
        except sqlite3.OperationalError:
            pass
        c.execute("CREATE TABLE IF NOT EXISTS guides(id INTEGER PRIMARY KEY, title TEXT, body TEXT, created_at TEXT)")
        for tb, col, ty in (("respondents", "county_rating", "INTEGER"), ("respondents", "news_source", "TEXT"), ("candidates", "featured", "INTEGER DEFAULT 1")):
            try:
                c.execute(f"ALTER TABLE {tb} ADD COLUMN {col} {ty}")
            except sqlite3.OperationalError:
                pass
        for col in ("bio", "manifesto", "photo", "party_logo"):
            try:
                c.execute(f"ALTER TABLE candidates ADD COLUMN {col} TEXT DEFAULT ''")
            except sqlite3.OperationalError:
                pass
        if not c.execute("SELECT 1 FROM constituencies").fetchone():
            for cons, wards in GEO.items():
                kid = c.execute("INSERT INTO constituencies(name) VALUES(?)", (cons,)).lastrowid
                for w in wards:
                    wid = c.execute("INSERT INTO wards(constituency_id,name) VALUES(?,?)", (kid, w)).lastrowid
                    # SAMPLE polling stations - replace with the real IEBC register via Admin > Stations
                    for s in (f"{w} Primary School", f"{w} Secondary School", f"{w} Chief's Camp"):
                        c.execute("INSERT INTO stations(ward_id,name) VALUES(?,?)", (wid, s))
                    if cons == "Kiharu" and w == "Mbiri":
                        c.execute("INSERT INTO stations(ward_id,name) VALUES(?,?)", (wid, "Kithambo Primary School"))
            for nm, pty, pos in [("Irungu Kang'ata", "Incumbent Governor", "governor"), ("Alice Wahome", "Lands CS (has signalled a bid)", "governor"),
                                 ("Joe Nyutu", "Incumbent Senator", "senator"), ("Betty Maina", "Incumbent Woman Rep", "woman_rep")]:
                c.execute("INSERT INTO candidates(name,party,position,pin,is_demo,created_at) VALUES(?,?,?,?,0,?)", (nm, pty, pos, new_pin(c), now_str()))
            c.commit()


        if not c.execute("SELECT 1 FROM candidates WHERE position='mp' AND is_demo=0").fetchone():
            for k, nm in MPS.items():
                r = c.execute("SELECT id FROM constituencies WHERE name=?", (k,)).fetchone()
                if r:
                    c.execute("INSERT INTO candidates(name,party,position,constituency_id,pin,is_demo,created_at,bio) VALUES(?,?,?,?,?,0,?,?)",
                              (nm, "Incumbent MP", "mp", r["id"], new_pin(c), now_str(),
                               f"Member of Parliament for {k}. Whether he or she is vying in 2027 is not yet confirmed."))
        for nm, b in BIOS.items():
            c.execute("UPDATE candidates SET bio=? WHERE name=? AND (bio IS NULL OR bio='')", (b, nm))
        c.commit()


NEWS = {"t": 0, "items": [], "q": ""}
FEEDS = [("Capital FM", "https://www.capitalfm.co.ke/news/feed/"), ("KBC", "https://www.kbc.co.ke/feed/"), ("People Daily", "https://www.pd.co.ke/feed/"),
         ("Kenyans.co.ke", "https://www.kenyans.co.ke/feeds/news"), ("The Star", "https://www.the-star.co.ke/rss"), ("Citizen Digital", "https://www.citizen.digital/feed"),
         ("The Standard", "https://www.standardmedia.co.ke/rss/politics.php"), ("Nation", "https://nation.africa/kenya/rss.xml"), ("Tuko", "https://www.tuko.co.ke/rss/all.rss")]
AREAS = ["murang", "kiharu", "kandara", "gatanga", "kigumo", "maragua", "kangema", "mathioya", "kahuro", "mbiri", "thika"]
GENERAL = r"campaign|2027|iebc|election|governor|senator|politic|aspirant|ticket|dcp|uda|odm|jubilee|gachagua|ruto|raila|mp "


def parse_feed(raw, source):
    """Read an RSS/Atom feed. Finds each story's picture from media tags, enclosures or the first <img> in the text."""
    import re as _re
    import xml.etree.ElementTree as ET
    out = []
    root = ET.fromstring(raw)
    for it in root.iter():
        if it.tag.split("}")[-1] not in ("item", "entry"):
            continue
        d, img, blob = {}, "", ""
        for ch in it:
            n = ch.tag.split("}")[-1].lower()
            d.setdefault(n, (ch.text or "").strip())
            if n in ("content", "thumbnail", "enclosure", "image") and ch.get("url") and not img:
                if n != "enclosure" or "image" in (ch.get("type") or "image") or _re.search(r"\.(jpe?g|png|webp)", ch.get("url")):
                    img = ch.get("url")
            if n in ("description", "encoded", "summary", "content") and ch.text:
                blob += ch.text
        if not img:
            m = _re.search(r"<img[^>]+src=[\"']([^\"']+)", blob)
            img = m.group(1) if m else ""
        link = d.get("link") or ""
        if not link:
            for ch in it:
                if ch.tag.split("}")[-1] == "link" and ch.get("href"):
                    link = ch.get("href")
        out.append({"title": _re.sub(r"\s+", " ", d.get("title", "")), "link": link, "source": source, "image": img if img.startswith("http") else "",
                    "rawdate": d.get("pubdate") or d.get("published") or d.get("updated") or "", "date": (d.get("pubdate") or d.get("published") or d.get("updated") or "")[:16]})
    return [x for x in out if x["title"] and x["link"]]


def _hash(pw, salt=None):
    import hashlib
    salt = salt or secrets.token_hex(8)
    return salt + "$" + hashlib.pbkdf2_hmac("sha256", pw.encode(), salt.encode(), 100000).hex()


def get_setting(c, k, d=""):
    r = c.execute("SELECT v FROM settings WHERE k=?", (k,)).fetchone()
    return r["v"] if r else d


def admin_ok(c, pw):
    stored = get_setting(c, "admin_pass")
    if stored:
        return secrets.compare_digest(_hash(pw, stored.split("$")[0]), stored)
    return secrets.compare_digest(pw, ADMIN_PASSWORD)


CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"      # no 0/O, 1/I/L mix-ups


def make_code(c):
    """Codes like AG-7KQ2X: easy to read out, and Excel can never turn them into a number (like 12E45)."""
    while True:
        code = "AG-" + "".join(secrets.choice(CODE_CHARS) for _ in range(5))
        if not c.execute("SELECT 1 FROM agents WHERE code=?", (code,)).fetchone():
            return code


def station_ctx(c, sid):
    return c.execute("SELECT s.id sid, s.name station, w.id wid, w.name ward, k.id kid, k.name cons FROM stations s JOIN wards w ON w.id=s.ward_id "
                     "JOIN constituencies k ON k.id=w.constituency_id WHERE s.id=?", (sid,)).fetchone()


def race_candidates(c, pos, kid=None, wid=None):
    if pos == "mp":
        return c.execute("SELECT id,name,party FROM candidates WHERE is_demo=0 AND position='mp' AND constituency_id=? ORDER BY name COLLATE NOCASE", (kid,)).fetchall()
    if pos == "mca":
        return c.execute("SELECT id,name,party FROM candidates WHERE is_demo=0 AND position='mca' AND ward_id=? ORDER BY name COLLATE NOCASE", (wid,)).fetchall()
    return c.execute("SELECT id,name,party FROM candidates WHERE is_demo=0 AND position=? ORDER BY name COLLATE NOCASE", (pos,)).fetchall()


def agent_me(c, aid):
    ag = c.execute("SELECT * FROM agents WHERE id=?", (aid,)).fetchone()
    if not ag:
        raise ApiError(401, "Please sign in")
    x = station_ctx(c, ag["station_id"])
    out = []
    for pos in POSITIONS:
        cs = race_candidates(c, pos, x["kid"], x["wid"])
        tv = {r["candidate_id"]: r["votes"] for r in c.execute("SELECT candidate_id, votes FROM tallies WHERE station_id=? AND position=?", (x["sid"], pos))}
        rt = c.execute("SELECT registered, spoilt, status FROM returns WHERE station_id=? AND position=?", (x["sid"], pos)).fetchone()
        out.append({"key": pos, "label": POS_LABEL[pos], "registered": rt["registered"] if rt else None, "spoilt": rt["spoilt"] if rt else None,
                    "status": rt["status"] if rt else "", "candidates": [{"id": r["id"], "name": r["name"], "party": r["party"], "votes": tv.get(r["id"])} for r in cs]})
    return {"agent": ag["name"], "constituency": x["cons"], "ward": x["ward"], "station": x["station"], "positions": out}


def agent_submit(c, aid, b):
    ag = c.execute("SELECT * FROM agents WHERE id=?", (aid,)).fetchone()
    pos = b.get("position")
    if not ag or pos not in POS_LABEL:
        raise ApiError(400, "Bad request")
    x = station_ctx(c, ag["station_id"])
    ids = {r["id"] for r in race_candidates(c, pos, x["kid"], x["wid"])}
    if not ids:
        raise ApiError(400, "No candidates are listed for this position at your station")
    rt = c.execute("SELECT status FROM returns WHERE station_id=? AND position=?", (x["sid"], pos)).fetchone()
    if rt and rt["status"] == "verified":
        raise ApiError(400, "This result was already verified by the admin. Ask the admin to reopen it.")
    def num(v):
        try:
            n = int(v)
        except (TypeError, ValueError):
            raise ApiError(400, "Votes must be whole numbers")
        if n < 0 or n > 100000:
            raise ApiError(400, "Votes must be between 0 and 100000")
        return n
    votes = {int(k): num(v) for k, v in (b.get("votes") or {}).items() if int(k) in ids}
    reg, sp = num(b.get("registered") or 0), num(b.get("spoilt") or 0)
    if reg and sum(votes.values()) + sp > reg:
        raise ApiError(400, "Votes plus spoilt ballots are more than the registered voters. Please check the numbers.")
    t = now_str()
    for cid in ids:
        c.execute("INSERT OR REPLACE INTO tallies(station_id,position,candidate_id,votes,updated_at) VALUES(?,?,?,?,?)", (x["sid"], pos, cid, votes.get(cid, 0), t))
    c.execute("INSERT OR REPLACE INTO returns(station_id,position,registered,spoilt,agent_id,status,updated_at) VALUES(?,?,?,?,?,'pending',?)", (x["sid"], pos, reg, sp, aid, t))
    c.commit()
    return {"ok": True}


def admin_election(c, pos):
    tot = c.execute("SELECT cd.id, cd.name, cd.party, IFNULL(SUM(t.votes),0) v FROM candidates cd LEFT JOIN tallies t ON t.candidate_id=cd.id "
                    "WHERE cd.position=? AND cd.is_demo=0 GROUP BY cd.id ORDER BY v DESC, cd.name", (pos,)).fetchall()
    allv = sum(r["v"] for r in tot) or 0
    rep_ = c.execute("SELECT COUNT(*) n FROM returns WHERE position=?", (pos,)).fetchone()["n"]
    ver = c.execute("SELECT COUNT(*) n FROM returns WHERE position=? AND status='verified'", (pos,)).fetchone()["n"]
    nst = c.execute("SELECT COUNT(*) n FROM stations").fetchone()["n"]
    rets = c.execute("SELECT r.station_id, r.position, r.registered, r.spoilt, r.status, r.updated_at, s.name station, w.name ward FROM returns r JOIN stations s ON s.id=r.station_id "
                     "JOIN wards w ON w.id=s.ward_id WHERE r.position=? ORDER BY r.updated_at DESC LIMIT 300", (pos,)).fetchall()
    return {"candidates": [{"id": r["id"], "name": r["name"], "party": r["party"], "votes": r["v"], "pct": (r["v"] * 100 / allv) if allv else 0} for r in tot],
            "reporting": rep_, "verified": ver, "stations": nst, "returns": [dict(r) for r in rets]}


def candidate_election(c, cid):
    cd = c.execute("SELECT * FROM candidates WHERE id=?", (cid,)).fetchone()
    pos = cd["position"]
    if pos == "mp":
        scope, arg = "w.constituency_id=?", (cd["constituency_id"],)
    elif pos == "mca":
        scope, arg = "w.id=?", (cd["ward_id"],)
    else:
        scope, arg = "1=1", ()
    base = "FROM stations s JOIN wards w ON w.id=s.ward_id WHERE " + scope
    nst = c.execute("SELECT COUNT(*) n " + base, arg).fetchone()["n"]
    rep_ = c.execute("SELECT COUNT(*) n FROM returns r JOIN stations s ON s.id=r.station_id JOIN wards w ON w.id=s.ward_id WHERE r.position=? AND " + scope, (pos,) + arg).fetchone()["n"]
    ids = [r["id"] for r in race_candidates(c, pos, cd["constituency_id"], cd["ward_id"])]
    ph = ",".join("?" * len(ids)) or "0"
    tot = c.execute(f"SELECT cd.id, cd.name, cd.party, IFNULL(SUM(t.votes),0) v FROM candidates cd LEFT JOIN tallies t ON t.candidate_id=cd.id WHERE cd.id IN ({ph}) GROUP BY cd.id ORDER BY v DESC, cd.name", ids).fetchall()
    allv = sum(r["v"] for r in tot)
    bw = c.execute(f"SELECT w.name ward, SUM(CASE WHEN t.candidate_id=? THEN t.votes ELSE 0 END) mine, SUM(t.votes) total FROM tallies t JOIN stations s ON s.id=t.station_id "
                   f"JOIN wards w ON w.id=s.ward_id WHERE t.candidate_id IN ({ph}) GROUP BY w.id ORDER BY w.name", [cid] + ids).fetchall()
    bs = c.execute(f"SELECT s.name station, w.name ward, SUM(CASE WHEN t.candidate_id=? THEN t.votes ELSE 0 END) mine, SUM(t.votes) total FROM tallies t JOIN stations s ON s.id=t.station_id "
                   f"JOIN wards w ON w.id=s.ward_id WHERE t.candidate_id IN ({ph}) GROUP BY s.id ORDER BY w.name, s.name LIMIT 400", [cid] + ids).fetchall()
    return {"me": cid, "name": cd["name"], "label": POS_LABEL[pos], "stations": nst, "reporting": rep_,
            "candidates": [{"id": r["id"], "name": r["name"], "party": r["party"], "votes": r["v"], "pct": (r["v"] * 100 / allv) if allv else 0} for r in tot],
            "by_ward": [dict(r) for r in bw], "by_station": [dict(r) for r in bs]}


def delete_station(c, sid):
    rids = [r["id"] for r in c.execute("SELECT id FROM respondents WHERE station_id=?", (sid,))]
    for rid in rids:
        c.execute("DELETE FROM votes WHERE respondent_id=?", (rid,))
        c.execute("DELETE FROM answers WHERE respondent_id=?", (rid,))
    c.execute("DELETE FROM respondents WHERE station_id=?", (sid,))
    for t in ("tallies", "returns", "agents"):
        c.execute(f"DELETE FROM {t} WHERE station_id=?", (sid,))
    c.execute("DELETE FROM stations WHERE id=?", (sid,))
    return len(rids)


def delete_ward(c, wid):
    n = sum(delete_station(c, r["id"]) for r in c.execute("SELECT id FROM stations WHERE ward_id=?", (wid,)).fetchall())
    c.execute("UPDATE candidates SET ward_id=NULL WHERE ward_id=?", (wid,))
    c.execute("DELETE FROM wards WHERE id=?", (wid,))
    return n


def delete_cons(c, kid):
    n = sum(delete_ward(c, r["id"]) for r in c.execute("SELECT id FROM wards WHERE constituency_id=?", (kid,)).fetchall())
    c.execute("UPDATE candidates SET constituency_id=NULL WHERE constituency_id=?", (kid,))
    c.execute("DELETE FROM constituencies WHERE id=?", (kid,))
    return n


def geo_tree(c):
    ks = [dict(r, wards=[]) for r in c.execute("SELECT id,name FROM constituencies ORDER BY name COLLATE NOCASE")]
    km = {k["id"]: k for k in ks}
    wm = {}
    for r in c.execute("SELECT id,name,constituency_id FROM wards ORDER BY name COLLATE NOCASE"):
        w = {"id": r["id"], "name": r["name"], "stations": []}
        wm[r["id"]] = w
        km[r["constituency_id"]]["wards"].append(w)
    for r in c.execute("SELECT id,name,ward_id FROM stations ORDER BY name COLLATE NOCASE"):
        wm[r["ward_id"]]["stations"].append({"id": r["id"], "name": r["name"]})
    return {"constituencies": ks}


def refresh_news_with(c):
    """Headlines about the candidates, taken from Kenyan news sites' own feeds (these carry pictures). Cached 15 minutes."""
    import re as _re
    names = [r["name"] for r in c.execute("SELECT name FROM candidates WHERE is_demo=0 ORDER BY id LIMIT 30")]
    key = "|".join(names)
    import urllib.request
    from concurrent.futures import ThreadPoolExecutor

    def grab(f):
        try:
            raw = urllib.request.urlopen(urllib.request.Request(f[1], headers={"User-Agent": "Mozilla/5.0 (CivicVoice)"}), timeout=8).read()
            items = parse_feed(raw, f[0])
            print("news:", f[0], "OK", len(items), "items,", sum(1 for i in items if i["image"]), "with pictures")
            return items
        except Exception as e:
            print("news:", f[0], "failed:", str(e)[:60])
            return []
    with ThreadPoolExecutor(9) as ex:
        allitems = [i for r in ex.map(grab, FEEDS) for i in r]
    words = {w.lower().strip("'") for n in names for w in n.split() if len(w) > 3} | set(AREAS)
    seen, hit, gen = set(), [], []
    for it in allitems:
        t = it["title"].lower()
        if t in seen:
            continue
        seen.add(t)
        if any(w in t for w in words):
            hit.append(it)
        elif _re.search(GENERAL, t):
            gen.append(it)
    from email.utils import parsedate_to_datetime
    def ts(x):
        r = x.get("rawdate", "")
        try:
            return parsedate_to_datetime(r).timestamp()
        except Exception:
            pass
        try:
            import datetime
            return datetime.datetime.fromisoformat(r.replace("Z", "+00:00")).timestamp()
        except Exception:
            return 0
    for x in allitems:
        x["_ts"] = ts(x)
    newest = lambda lst: sorted(lst, key=lambda x: -x["_ts"])
    pool = newest(hit)[:20] + newest(gen)[:20]

    def og(it):
        """Some feeds (for example Nation) carry no picture, so open the article and take its main image."""
        if it["image"]:
            return
        try:
            html = urllib.request.urlopen(urllib.request.Request(it["link"], headers={"User-Agent": "Mozilla/5.0 (CivicVoice)"}), timeout=6).read(200000).decode("utf-8", "ignore")
            m = (_re.search(r'<meta[^>]+(?:property|name)=["\'](?:og|twitter):image(?::url)?["\'][^>]+content=["\']([^"\']+)', html)
                 or _re.search(r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+(?:property|name)=["\'](?:og|twitter):image', html))
            if m and m.group(1).startswith("http"):
                it["image"] = m.group(1).replace("&amp;", "&")
        except Exception:
            pass
    with ThreadPoolExecutor(8) as ex:
        list(ex.map(og, pool))
    items = [x for x in pool if x["image"]][:24]          # only stories that have a picture
    print("news: showing", len(items), "stories with pictures (dropped", len(pool) - len(items), "without)")
    stamp = time.strftime("%H:%M")
    for x in items:
        x["updated"] = stamp
        x.pop("_ts", None)
        x.pop("rawdate", None)
    if items:
        NEWS.update(t=time.time(), items=items, q=key)
    return NEWS["items"]


NEWS_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "news_cache.json")
try:
    NEWS["items"] = json.load(open(NEWS_FILE, encoding="utf-8"))       # last headlines, shown instantly after a restart
except Exception:
    pass


def refresh_news():
    try:
        with closing(get_db()) as c:
            refresh_news_with(c)
        json.dump(NEWS["items"], open(NEWS_FILE, "w", encoding="utf-8"))
    except Exception as e:
        print("news refresh error:", str(e)[:80])


def news_loop():
    import threading
    while True:
        refresh_news()
        time.sleep(600)


def get_news(c):
    """Never waits: returns what is collected; opening the site also starts a refresh in the background if it is stale."""
    if time.time() - NEWS.get("try", 0) > 300:
        NEWS["try"] = time.time()
        import threading
        threading.Thread(target=refresh_news, daemon=True).start()
    return NEWS["items"]


def api_candidates(c):
    rows = c.execute("SELECT cd.*, k.name kn, w.name wn FROM candidates cd LEFT JOIN constituencies k ON k.id=cd.constituency_id "
                     "LEFT JOIN wards w ON w.id=cd.ward_id WHERE cd.is_demo=0 ORDER BY CASE cd.position WHEN 'governor' THEN 1 WHEN 'senator' THEN 2 WHEN 'woman_rep' THEN 3 WHEN 'mp' THEN 4 ELSE 5 END, cd.name COLLATE NOCASE").fetchall()
    return [{"id": r["id"], "name": r["name"], "party": r["party"], "position": r["position"], "label": POS_LABEL[r["position"]],
             "area": r["wn"] or r["kn"] or "Murang'a County", "bio": r["bio"] or "", "manifesto": r["manifesto"] or "", "photo": f"/api/photo/{r['id']}?v={len(r['photo'])}" if r["photo"] else "", "party_logo": f"/api/logo/{r['id']}?v={len(r['party_logo'])}" if r["party_logo"] else "", "featured": 1 if r["featured"] is None else r["featured"]} for r in rows]


def save_profile(c, cid, b):
    ph = str(b.get("photo") or "")
    cur = c.execute("SELECT photo, party_logo FROM candidates WHERE id=?", (cid,)).fetchone()
    if ph.startswith("/api/photo/"):
        ph = (cur["photo"] if cur else "") or ""
    if str(b.get("party_logo") or "").startswith("/api/logo/"):
        b = dict(b, party_logo=(cur["party_logo"] if cur else "") or "")
    if ph and not (ph.startswith("data:image/") and len(ph) < 200000):
        raise ApiError(400, "Photo must be a small image")
    pl = str(b.get("party_logo") or "")
    if pl and not (pl.startswith("data:image/") and len(pl) < 150000):
        raise ApiError(400, "Party logo must be a small image")
    nm = str(b.get("name") or "").strip()[:80]
    c.execute("UPDATE candidates SET name=COALESCE(NULLIF(?,''),name), party=?, party_logo=?, bio=?, manifesto=?, photo=? WHERE id=?",
              (nm, str(b.get("party") or "").strip()[:60], pl, str(b.get("bio") or "")[:600], str(b.get("manifesto") or "")[:4000], ph, cid))
    c.commit()
    return {"ok": True}


# ---------------------------------------------------------------- helpers
def resolve_scope(c, scope, sid):
    base = [{"label": "Murang'a County", "scope": "county", "id": 0}]
    if scope == "county":
        return {"name": "Murang'a County", "constituency_id": None, "ward_id": None,
                "station_id": None, "crumbs": base}
    if scope == "constituency":
        r = c.execute("SELECT id,name FROM constituencies WHERE id=?", (sid,)).fetchone()
        if not r:
            raise ApiError(404, "Constituency not found")
        return {"name": r["name"], "constituency_id": r["id"], "ward_id": None, "station_id": None,
                "crumbs": base + [{"label": r["name"], "scope": "constituency", "id": r["id"]}]}
    if scope == "ward":
        r = c.execute("SELECT w.id wid,w.name wn,k.id kid,k.name kn FROM wards w JOIN constituencies k "
                      "ON k.id=w.constituency_id WHERE w.id=?", (sid,)).fetchone()
        if not r:
            raise ApiError(404, "Ward not found")
        return {"name": r["wn"] + " Ward", "constituency_id": r["kid"], "ward_id": r["wid"], "station_id": None,
                "crumbs": base + [{"label": r["kn"], "scope": "constituency", "id": r["kid"]},
                                  {"label": r["wn"], "scope": "ward", "id": r["wid"]}]}
    if scope == "station":
        r = c.execute("SELECT s.id sid,s.name sn,w.id wid,w.name wn,k.id kid,k.name kn FROM stations s "
                      "JOIN wards w ON w.id=s.ward_id JOIN constituencies k ON k.id=w.constituency_id "
                      "WHERE s.id=?", (sid,)).fetchone()
        if not r:
            raise ApiError(404, "Polling station not found")
        return {"name": r["sn"], "constituency_id": r["kid"], "ward_id": r["wid"], "station_id": r["sid"],
                "crumbs": base + [{"label": r["kn"], "scope": "constituency", "id": r["kid"]},
                                  {"label": r["wn"], "scope": "ward", "id": r["wid"]},
                                  {"label": r["sn"], "scope": "station", "id": r["sid"]}]}
    raise ApiError(400, "Bad scope")


def applicable(position, scope):
    return SCOPE_RANK[scope] >= NEED_RANK[position]


def cand_map(c):
    out = {}
    for r in c.execute("SELECT id,name,party,position,constituency_id,ward_id,is_demo FROM candidates"):
        out[r["id"]] = dict(r)
    return out


def scope_candidates(cmap, position, area):
    res = []
    for cd in cmap.values():
        if cd["position"] != position:
            continue
        if position == "mp" and cd["constituency_id"] != area["constituency_id"]:
            continue
        if position == "mca" and cd["ward_id"] != area["ward_id"]:
            continue
        res.append(cd)
    return res


def pct(n, total):
    return round(100.0 * n / total, 1) if total else 0.0


def leader_of(counts, cmap):
    """counts: {candidate_id: n} (decided only) plus key None for undecided. Returns (leader, margin)."""
    total = sum(counts.values())
    decided = sorted(((n, cid) for cid, n in counts.items() if cid is not None and cid in cmap),
                     key=lambda x: (-x[0], cmap[x[1]]["name"]))
    if not decided or decided[0][0] == 0:
        return None, 0.0
    n, cid = decided[0]
    second = decided[1][0] if len(decided) > 1 else 0
    cd = cmap[cid]
    return ({"id": cid, "name": cd["name"], "party": cd["party"], "votes": n, "pct": pct(n, total)},
            round(pct(n, total) - pct(second, total), 1))


def tally(c, cmap, position, scope, sid):
    area = resolve_scope(c, scope, sid)
    ok = applicable(position, scope)
    cands = scope_candidates(cmap, position, area) if ok else []
    sql = ("SELECT v.candidate_id cid, COUNT(*) n FROM votes v JOIN respondents r ON r.id=v.respondent_id "
           "WHERE v.position=?")
    p = [position]
    if COL[scope]:
        sql += f" AND r.{COL[scope]}=?"
        p.append(sid)
    sql += " GROUP BY v.candidate_id"
    counts = {r["cid"]: r["n"] for r in c.execute(sql, p)}
    total = sum(counts.values())
    rows = []
    for cd in cands:
        n = counts.get(cd["id"], 0)
        rows.append({"id": cd["id"], "name": cd["name"], "party": cd["party"], "is_demo": cd["is_demo"],
                     "votes": n, "pct": pct(n, total)})
    rows.sort(key=lambda x: (-x["votes"], x["name"]))
    for i, r in enumerate(rows):
        r["rank"] = i + 1
    und = counts.get(None, 0)
    return {"area": area, "applicable": ok, "total": total, "undecided": und,
            "undecided_pct": pct(und, total), "candidates": rows}


def children(c, cmap, position, scope, sid):
    if scope == "county":
        kids = [(r["id"], r["name"]) for r in c.execute("SELECT id,name FROM constituencies ORDER BY name COLLATE NOCASE")]
        cs, gcol = "constituency", "constituency_id"
    elif scope == "constituency":
        kids = [(r["id"], r["name"]) for r in c.execute("SELECT id,name FROM wards WHERE constituency_id=? ORDER BY name", (sid,))]
        cs, gcol = "ward", "ward_id"
    elif scope == "ward":
        kids = [(r["id"], r["name"]) for r in c.execute("SELECT id,name FROM stations WHERE ward_id=? ORDER BY name", (sid,))]
        cs, gcol = "station", "station_id"
    else:
        return "", []
    sql = (f"SELECT r.{gcol} k, v.candidate_id cid, COUNT(*) n FROM votes v JOIN respondents r "
           "ON r.id=v.respondent_id WHERE v.position=?")
    p = [position]
    if COL[scope]:
        sql += f" AND r.{COL[scope]}=?"
        p.append(sid)
    sql += " GROUP BY k, cid"
    per = {}
    for r in c.execute(sql, p):
        per.setdefault(r["k"], {})[r["cid"]] = r["n"]
    ok = applicable(position, cs)
    out = []
    for kid, name in kids:
        counts = per.get(kid, {})
        total = sum(counts.values())
        leader, margin = leader_of(counts, cmap) if ok else (None, 0.0)
        out.append({"id": kid, "name": name, "total": total, "leader": leader, "margin": margin})
    return cs, out


def breakdown(c, cmap, position, scope, sid, field, order):
    sql = (f"SELECT r.{field} k, v.candidate_id cid, COUNT(*) n FROM votes v JOIN respondents r "
           "ON r.id=v.respondent_id WHERE v.position=?")
    p = [position]
    if COL[scope]:
        sql += f" AND r.{COL[scope]}=?"
        p.append(sid)
    sql += " GROUP BY k, cid"
    per = {}
    for r in c.execute(sql, p):
        per.setdefault(r["k"], {})[r["cid"]] = r["n"]
    out = []
    for k in order:
        counts = per.get(k, {})
        leader, margin = leader_of(counts, cmap)
        out.append({"key": k, "total": sum(counts.values()), "leader": leader, "margin": margin})
    return out


def scope_where(scope, sid, alias="r"):
    if COL[scope]:
        return f" AND {alias}.{COL[scope]}=?", [sid]
    return "", []


# ---------------------------------------------------------------- public API functions
def api_geo(c):
    out = []
    for k in c.execute("SELECT id,name FROM constituencies ORDER BY name COLLATE NOCASE"):
        wards = []
        for w in c.execute("SELECT id,name FROM wards WHERE constituency_id=? ORDER BY name", (k["id"],)):
            sts = [{"id": s["id"], "name": s["name"]} for s in
                   c.execute("SELECT id,name FROM stations WHERE ward_id=? ORDER BY name", (w["id"],))]
            wards.append({"id": w["id"], "name": w["name"], "stations": sts})
        out.append({"id": k["id"], "name": k["name"], "wards": wards})
    return {"constituencies": out, "age_brackets": AGE_BRACKETS, "genders": GENDERS, "issues": ISSUES,
            "likelihood": LIKELY, "positions": [{"key": p, "label": POS_LABEL[p]} for p in POSITIONS]}


def api_ballot(c, q):
    sid = int(q.get("station_id", 0))
    area = resolve_scope(c, "station", sid)
    cmap = cand_map(c)
    out = {"area": area, "positions": []}
    for p in POSITIONS:
        cands = scope_candidates(cmap, p, area)
        cands.sort(key=lambda x: x["name"])
        out["positions"].append({"key": p, "label": POS_LABEL[p],
                                 "candidates": [{"id": x["id"], "name": x["name"], "party": x["party"],
                                                 "is_demo": x["is_demo"]} for x in cands]})
    return out


def api_results(c, q):
    position = q.get("p", "governor")
    if position not in POSITIONS:
        raise ApiError(400, "Bad position")
    scope = q.get("s", "county")
    if scope not in SCOPE_RANK:
        raise ApiError(400, "Bad scope")
    sid = int(q.get("id", 0) or 0)
    cmap = cand_map(c)
    out = tally(c, cmap, position, scope, sid)
    out["position"] = position
    out["position_label"] = POS_LABEL[position]
    out["scope"] = scope
    cs, kids = children(c, cmap, position, scope, sid)
    out["child_scope"], out["children"] = cs, kids
    if out["applicable"]:
        out["age"] = breakdown(c, cmap, position, scope, sid, "age_bracket", AGE_BRACKETS)
        out["gender"] = breakdown(c, cmap, position, scope, sid, "gender", GENDERS)
    else:
        out["age"], out["gender"] = [], []
    w, p = scope_where(scope, sid)
    out["respondents"] = c.execute("SELECT COUNT(*) FROM respondents r WHERE 1=1" + w, p).fetchone()[0]
    out["generated_at"] = now_str() + " UTC"
    return out


def api_summary(c):
    total = c.execute("SELECT COUNT(*) FROM respondents").fetchone()[0]
    stations_cov = c.execute("SELECT COUNT(DISTINCT station_id) FROM respondents").fetchone()[0]
    stations_all = c.execute("SELECT COUNT(*) FROM stations").fetchone()[0]
    wards_cov = c.execute("SELECT COUNT(DISTINCT ward_id) FROM respondents").fetchone()[0]
    last = c.execute("SELECT MAX(created_at) FROM respondents").fetchone()[0]
    has_demo = c.execute("SELECT COUNT(*) FROM candidates WHERE is_demo=1").fetchone()[0] > 0
    cands = c.execute("SELECT COUNT(*) FROM candidates").fetchone()[0]
    age = {r["age_bracket"]: r["n"] for r in c.execute("SELECT age_bracket,COUNT(*) n FROM respondents GROUP BY age_bracket")}
    return {"respondents": total, "stations_covered": stations_cov, "stations_total": stations_all,
            "wards_covered": wards_cov, "last_response": last, "has_demo": has_demo, "candidates": cands,
            "age": [{"key": a, "n": age.get(a, 0)} for a in AGE_BRACKETS]}


def do_vote(handler, c, body, ip):
    ck = SimpleCookie(handler.headers.get("Cookie", ""))
    tok = ck["mp_token"].value if "mp_token" in ck else None
    if tok and c.execute("SELECT 1 FROM respondents WHERE token_hash=?", (hsh(tok),)).fetchone():
        raise ApiError(409, "This device has already taken the poll. Thank you!")
    iph = hsh(ip)
    cutoff = now_str(utcnow() - timedelta(hours=24))
    n = c.execute("SELECT COUNT(*) FROM respondents WHERE ip_hash=? AND is_demo=0 AND created_at>?",
                  (iph, cutoff)).fetchone()[0]
    if n >= MAX_PER_IP_PER_DAY:
        raise ApiError(429, "Too many responses from this network today. Please try again tomorrow.")
    age, gender = body.get("age_bracket"), body.get("gender")
    if age not in AGE_BRACKETS:
        raise ApiError(400, "Please choose your age bracket")
    if gender not in GENDERS:
        raise ApiError(400, "Please choose your gender")
    issue, likely = body.get("top_issue"), body.get("likelihood")
    if issue not in ISSUES:
        issue = None
    if likely not in LIKELY:
        likely = None
    area = resolve_scope(c, "station", int(body.get("station_id") or 0))
    cmap = cand_map(c)
    votes = body.get("votes") or {}
    clean = {}
    for pos, val in votes.items():
        if pos not in POSITIONS:
            continue
        if val in (None, "u", 0, "0", ""):
            clean[pos] = None
            continue
        try:
            cid = int(val)
        except (TypeError, ValueError):
            raise ApiError(400, "Bad candidate")
        allowed = {x["id"] for x in scope_candidates(cmap, pos, area)}
        if cid not in allowed:
            raise ApiError(400, "That candidate is not on your ballot")
        clean[pos] = cid
    if not clean:
        raise ApiError(400, "Please answer at least one question")
    new_tok = secrets.token_urlsafe(24)
    rid = c.execute("INSERT INTO respondents(token_hash,ip_hash,age_bracket,gender,constituency_id,ward_id,"
                    "station_id,top_issue,likelihood,is_demo,created_at) VALUES(?,?,?,?,?,?,?,?,?,0,?)",
                    (hsh(new_tok), iph, age, gender, area["constituency_id"], area["ward_id"],
                     area["station_id"], issue, likely, now_str())).lastrowid
    c.execute("UPDATE respondents SET issues_all=? WHERE id=?", (str(body.get("issues_all") or "")[:300], rid))
    for qid, ans in (body.get("answers") or {}).items():
        for a in (ans if isinstance(ans, list) else [ans])[:8]:
            c.execute("INSERT INTO answers(respondent_id,question_id,answer) VALUES(?,?,?)", (rid, int(qid), str(a)[:80]))
    rt = body.get("county_rating")
    c.execute("UPDATE respondents SET county_rating=?, news_source=? WHERE id=?", (rt if rt in (1, 2, 3, 4, 5) else None, str(body.get("news_source") or "")[:30], rid))
    for pos, cid in clean.items():
        c.execute("INSERT INTO votes(respondent_id,position,candidate_id) VALUES(?,?,?)", (rid, pos, cid))
    c.commit()
    return {"ok": True, "area": area}, {
        "Set-Cookie": f"mp_token={new_tok}; Max-Age=31536000; Path=/; HttpOnly; SameSite=Lax"}


# ---------------------------------------------------------------- candidate portal
def area_table(c, position, scope, sid, group_col, groups, me_id):
    """Per-group (constituency / ward / station) standing of one candidate."""
    sql = (f"SELECT r.{group_col} g, v.candidate_id cid, COUNT(*) n FROM votes v JOIN respondents r "
           "ON r.id=v.respondent_id WHERE v.position=?")
    p = [position]
    if COL[scope]:
        sql += f" AND r.{COL[scope]}=?"
        p.append(sid)
    sql += f" GROUP BY g, cid"
    per = {}
    for r in c.execute(sql, p):
        per.setdefault(r["g"], {})[r["cid"]] = r["n"]
    cmap = cand_map(c)
    rows = []
    for g in groups:
        counts = per.get(g["id"], {})
        total = sum(counts.values())
        mine = counts.get(me_id, 0)
        rivals = sorted(((n, cid) for cid, n in counts.items() if cid is not None and cid != me_id), reverse=True)
        best_rival = rivals[0] if rivals else (0, None)
        rank = 1 + sum(1 for n, cid in rivals if n > mine)
        row = dict(g)
        row.update({"total": total, "mine": mine, "pct": pct(mine, total),
                    "rank": rank if total else None,
                    "rival": cmap[best_rival[1]]["name"] if best_rival[1] in cmap else None,
                    "rival_pct": pct(best_rival[0], total),
                    "gap": round(pct(mine, total) - pct(best_rival[0], total), 1),
                    "status": "nodata" if total == 0 else ("leading" if mine > best_rival[0] else
                                                           ("tied" if mine == best_rival[0] and mine > 0 else "trailing"))})
        rows.append(row)
    return rows


def candidate_dashboard(c, cd):
    pos = cd["position"]
    scope = "county" if pos in COUNTYWIDE else ("constituency" if pos == "mp" else "ward")
    sid = cd["constituency_id"] if pos == "mp" else (cd["ward_id"] if pos == "mca" else 0)
    cmap = cand_map(c)
    t = tally(c, cmap, pos, scope, sid)
    me = next((x for x in t["candidates"] if x["id"] == cd["id"]), None) or {
        "id": cd["id"], "name": cd["name"], "party": cd["party"], "votes": 0, "pct": 0.0, "rank": len(t["candidates"])}
    others = [x for x in t["candidates"] if x["id"] != cd["id"]]
    top_other = others[0] if others else None
    gap = round(me["pct"] - (top_other["pct"] if top_other else 0), 1)
    # station / ward / constituency tables
    where, wp = "", []
    if scope == "county":
        st_sql, st_p = ("SELECT s.id,s.name,w.name ward,k.name cons FROM stations s JOIN wards w ON w.id=s.ward_id "
                        "JOIN constituencies k ON k.id=w.constituency_id ORDER BY k.name,w.name,s.name"), []
    elif scope == "constituency":
        st_sql, st_p = ("SELECT s.id,s.name,w.name ward,k.name cons FROM stations s JOIN wards w ON w.id=s.ward_id "
                        "JOIN constituencies k ON k.id=w.constituency_id WHERE k.id=? ORDER BY w.name,s.name"), [sid]
    else:
        st_sql, st_p = ("SELECT s.id,s.name,w.name ward,k.name cons FROM stations s JOIN wards w ON w.id=s.ward_id "
                        "JOIN constituencies k ON k.id=w.constituency_id WHERE w.id=? ORDER BY s.name"), [sid]
    stations = area_table(c, pos, scope, sid, "station_id", [dict(r) for r in c.execute(st_sql, st_p)], cd["id"])
    wards = []
    if scope in ("county", "constituency"):
        wsql = ("SELECT w.id,w.name,k.name cons FROM wards w JOIN constituencies k ON k.id=w.constituency_id" +
                (" WHERE k.id=?" if scope == "constituency" else "") + " ORDER BY k.name,w.name")
        wards = area_table(c, pos, scope, sid, "ward_id",
                           [dict(r) for r in c.execute(wsql, [sid] if scope == "constituency" else [])], cd["id"])
    cons = []
    if scope == "county":
        cons = area_table(c, pos, scope, sid, "constituency_id",
                          [dict(r) for r in c.execute("SELECT id,name FROM constituencies ORDER BY name COLLATE NOCASE")], cd["id"])
    # demographics, trend, issues
    w, wp = scope_where(scope, sid)

    def demo(field, order):
        sql = (f"SELECT r.{field} k, SUM(CASE WHEN v.candidate_id=? THEN 1 ELSE 0 END) mine, COUNT(*) total "
               "FROM votes v JOIN respondents r ON r.id=v.respondent_id WHERE v.position=?" + w + " GROUP BY k")
        d = {r["k"]: r for r in c.execute(sql, [cd["id"], pos] + wp)}
        return [{"key": k, "total": d[k]["total"] if k in d else 0, "mine": d[k]["mine"] if k in d else 0,
                 "pct": pct(d[k]["mine"], d[k]["total"]) if k in d else 0.0} for k in order]

    age, gender = demo("age_bracket", AGE_BRACKETS), demo("gender", GENDERS)
    trend, cm, ct = [], 0, 0
    sql = ("SELECT substr(r.created_at,1,10) d, SUM(CASE WHEN v.candidate_id=? THEN 1 ELSE 0 END) mine, COUNT(*) total "
           "FROM votes v JOIN respondents r ON r.id=v.respondent_id WHERE v.position=?" + w + " GROUP BY d ORDER BY d")
    for r in c.execute(sql, [cd["id"], pos] + wp):
        cm += r["mine"]
        ct += r["total"]
        trend.append({"date": r["d"], "pct": pct(cm, ct), "responses": ct})
    rw = w.replace("r.", "r.")
    area_issues = [{"key": r["k"], "n": r["n"]} for r in c.execute(
        "SELECT r.top_issue k, COUNT(*) n FROM respondents r WHERE r.top_issue IS NOT NULL" + rw +
        " GROUP BY k ORDER BY n DESC", wp)]
    my_issues = [{"key": r["k"], "n": r["n"]} for r in c.execute(
        "SELECT r.top_issue k, COUNT(*) n FROM votes v JOIN respondents r ON r.id=v.respondent_id "
        "WHERE v.position=? AND v.candidate_id=? AND r.top_issue IS NOT NULL" + w + " GROUP BY k ORDER BY n DESC",
        [pos, cd["id"]] + wp)]
    covered = sum(1 for s in stations if s["total"] > 0)
    return {"candidate": {"id": cd["id"], "name": cd["name"], "party": cd["party"], "position": pos,
                          "position_label": POS_LABEL[pos], "is_demo": cd["is_demo"]},
            "area": t["area"], "scope": scope, "total": t["total"], "undecided": t["undecided"],
            "undecided_pct": t["undecided_pct"], "me": me, "gap": gap,
            "top_rival": top_other, "race": t["candidates"],
            "stations": stations, "wards": wards, "constituencies": cons,
            "stations_covered": covered, "stations_total": len(stations),
            "stations_leading": sum(1 for s in stations if s["status"] == "leading"),
            "age": age, "gender": gender, "trend": trend,
            "area_issues": area_issues, "my_issues": my_issues,
            "generated_at": now_str() + " UTC"}


# ---------------------------------------------------------------- admin
def new_pin(c):
    while True:
        p = "%06d" % secrets.randbelow(10 ** 6)
        if not c.execute("SELECT 1 FROM candidates WHERE pin=?", (p,)).fetchone():
            return p


def admin_candidates(c):
    out = []
    q = ("SELECT cd.*, k.name kn, w.name wn, wk.name wkn, "
         "(SELECT COUNT(*) FROM votes v WHERE v.candidate_id=cd.id) nv FROM candidates cd "
         "LEFT JOIN constituencies k ON k.id=cd.constituency_id LEFT JOIN wards w ON w.id=cd.ward_id "
         "LEFT JOIN constituencies wk ON wk.id=w.constituency_id ORDER BY cd.position, cd.name")
    order = {p: i for i, p in enumerate(POSITIONS)}
    for r in c.execute(q):
        area = "Murang'a County" if r["position"] in COUNTYWIDE else (
            r["kn"] if r["position"] == "mp" else f'{r["wn"]} ({r["wkn"]})')
        out.append({"id": r["id"], "name": r["name"], "party": r["party"], "position": r["position"],
                    "position_label": POS_LABEL[r["position"]], "area": area, "pin": r["pin"],
                    "votes": r["nv"], "is_demo": r["is_demo"]})
    out.sort(key=lambda x: (order[x["position"]], x["area"], x["name"]))
    return out


def admin_add_candidate(c, b):
    name = (b.get("name") or "").strip()
    pos = b.get("position")
    if not name or len(name) > 80:
        raise ApiError(400, "Enter the candidate's name")
    if pos not in POSITIONS:
        raise ApiError(400, "Choose a position")
    kid = wid = None
    if pos == "mp":
        kid = int(b.get("constituency_id") or 0)
        if not c.execute("SELECT 1 FROM constituencies WHERE id=?", (kid,)).fetchone():
            raise ApiError(400, "Choose the constituency")
    if pos == "mca":
        wid = int(b.get("ward_id") or 0)
        r = c.execute("SELECT constituency_id FROM wards WHERE id=?", (wid,)).fetchone()
        if not r:
            raise ApiError(400, "Choose the ward")
        kid = r["constituency_id"]
    pin = str(b.get("pin") or "").strip()
    if pin:
        if not (4 <= len(pin) <= 30) or c.execute("SELECT 1 FROM candidates WHERE pin=?", (pin,)).fetchone():
            raise ApiError(400, "Access code must be 4 to 30 characters and not used by someone else")
    else:
        pin = new_pin(c)
    c.execute("INSERT INTO candidates(name,party,position,constituency_id,ward_id,pin,is_demo,created_at) "
              "VALUES(?,?,?,?,?,?,0,?)", (name, (b.get("party") or "").strip()[:60], pos, kid, wid, pin, now_str()))
    c.commit()
    return {"ok": True, "pin": pin}


def admin_import_stations(c, text):
    added = skipped = 0
    errors = []
    for ln, line in enumerate((text or "").splitlines(), 1):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        parts = [x.strip() for x in (line.split("|") if "|" in line else line.split("\t") if "\t" in line else line.split(","))]
        if len(parts) < 3 or not all(parts[:3]):
            errors.append(f"Line {ln}: need  Constituency | Ward | Station")
            continue
        k = c.execute("SELECT id FROM constituencies WHERE lower(name)=lower(?)", (parts[0],)).fetchone()
        if not k:
            errors.append(f"Line {ln}: unknown constituency '{parts[0]}'")
            continue
        w = c.execute("SELECT id FROM wards WHERE constituency_id=? AND lower(name)=lower(?)", (k["id"], parts[1])).fetchone()
        wid = w["id"] if w else c.execute("INSERT INTO wards(constituency_id,name) VALUES(?,?)", (k["id"], parts[1])).lastrowid
        try:
            c.execute("INSERT INTO stations(ward_id,name) VALUES(?,?)", (wid, parts[2]))
            added += 1
        except sqlite3.IntegrityError:
            skipped += 1
    c.commit()
    return {"added": added, "skipped": skipped, "errors": errors[:20]}


def seed_demo(c, n):
    rng = random.Random(7)
    parties = ["Party One", "Party Two", "Independent"]
    letters = ["A", "B", "C"]
    if not c.execute("SELECT 1 FROM candidates WHERE is_demo=1").fetchone():
        def mk(name, party, pos, kid=None, wid=None):
            c.execute("INSERT INTO candidates(name,party,position,constituency_id,ward_id,pin,is_demo,created_at) "
                      "VALUES(?,?,?,?,?,?,1,?)", (name, party, pos, kid, wid, new_pin(c), now_str()))
        for pos in COUNTYWIDE:
            for L, party in zip(letters, parties):
                mk(f"{POS_LABEL[pos]} Candidate {L}", party, pos)
        for k in c.execute("SELECT id,name FROM constituencies"):
            for L, party in zip(letters, parties):
                mk(f"{k['name']} MP Candidate {L}", party, "mp", k["id"])
        for w in c.execute("SELECT id,name,constituency_id FROM wards"):
            for L, party in zip(letters, parties):
                mk(f"{w['name']} MCA Candidate {L}", party, "mca", w["constituency_id"], w["id"])
        c.commit()
    cmap = {cid: v for cid, v in cand_map(c).items() if v["is_demo"]}
    stations = [dict(r) for r in c.execute(
        "SELECT s.id sid,w.id wid,k.id kid FROM stations s JOIN wards w ON w.id=s.ward_id "
        "JOIN constituencies k ON k.id=w.constituency_id")]
    kweight = {r["id"]: 0.6 + rng.random() for r in c.execute("SELECT id FROM constituencies")}
    sweights = [kweight[s["kid"]] * (0.4 + rng.random()) for s in stations]
    cb = {p: [0.3 + rng.random() for _ in range(3)] for p in COUNTYWIDE}
    cf, sj = {}, {}

    def weights(pos, area_key, st_id, cands):
        key = (pos, area_key)
        if key not in cf:
            cf[key] = [0.5 + rng.random() * 1.2 for _ in cands]
        sk = (pos, st_id)
        if sk not in sj:
            sj[sk] = [0.6 + rng.random() * 0.9 for _ in cands]
        base = cb.get(pos, [1, 1, 1])
        return [base[i] * cf[key][i] * sj[sk][i] for i in range(len(cands))]

    age_w = [18, 28, 24, 15, 10, 5]
    gender_w = [48, 50, 2]
    cutoff = utcnow()
    made = 0
    for _ in range(n):
        st = rng.choices(stations, weights=sweights)[0]
        when = cutoff - timedelta(days=int(rng.random() ** 1.4 * 21), seconds=rng.randint(0, 86000))
        rid = c.execute("INSERT INTO respondents(token_hash,ip_hash,age_bracket,gender,constituency_id,ward_id,"
                        "station_id,top_issue,likelihood,is_demo,created_at) VALUES(?,?,?,?,?,?,?,?,?,1,?)",
                        (secrets.token_hex(16), "demo", rng.choices(AGE_BRACKETS, age_w)[0],
                         rng.choices(GENDERS, gender_w)[0], st["kid"], st["wid"], st["sid"],
                         rng.choice(ISSUES), rng.choice(LIKELY[:3]), now_str(when))).lastrowid
        area = {"constituency_id": st["kid"], "ward_id": st["wid"]}
        for pos in POSITIONS:
            cands = sorted(scope_candidates(cmap, pos, area), key=lambda x: x["name"])
            if not cands:
                continue
            key = 0 if pos in COUNTYWIDE else (st["kid"] if pos == "mp" else st["wid"])
            w = weights(pos, key, st["sid"], cands)
            if rng.random() < 0.10:
                cid = None
            else:
                cid = rng.choices(cands, weights=w)[0]["id"]
            c.execute("INSERT INTO votes(respondent_id,position,candidate_id) VALUES(?,?,?)", (rid, pos, cid))
        made += 1
    c.commit()
    return made


def clear_demo(c):
    c.execute("DELETE FROM votes WHERE candidate_id IN (SELECT id FROM candidates WHERE is_demo=1)")
    r1 = c.execute("DELETE FROM respondents WHERE is_demo=1").rowcount
    r2 = c.execute("DELETE FROM candidates WHERE is_demo=1").rowcount
    c.commit()
    return {"respondents_removed": r1, "candidates_removed": r2}


def export_csv(c):
    cmap = cand_map(c)
    votes = {}
    for v in c.execute("SELECT respondent_id,position,candidate_id FROM votes"):
        votes.setdefault(v["respondent_id"], {})[v["position"]] = v["candidate_id"]
    buf = io.StringIO()
    wr = csv.writer(buf)
    wr.writerow(["id", "time_utc", "demo", "age_bracket", "gender", "constituency", "ward", "polling_station",
                 "top_issue", "likelihood"] + [POS_LABEL[p] for p in POSITIONS])
    q = ("SELECT r.*, k.name kn, w.name wn, s.name sn FROM respondents r JOIN constituencies k ON k.id=r.constituency_id "
         "JOIN wards w ON w.id=r.ward_id JOIN stations s ON s.id=r.station_id ORDER BY r.id")
    for r in c.execute(q):
        row = [r["id"], r["created_at"], r["is_demo"], r["age_bracket"], r["gender"], r["kn"], r["wn"], r["sn"],
               r["top_issue"] or "", r["likelihood"] or ""]
        for p in POSITIONS:
            if p in votes.get(r["id"], {}):
                cid = votes[r["id"]][p]
                row.append(cmap[cid]["name"] if cid in cmap else "Undecided")
            else:
                row.append("")
        wr.writerow(row)
    return buf.getvalue()


# ---------------------------------------------------------------- HTTP
SESS = {}
FAILS = {}


def new_session(role, cid=None):
    t = secrets.token_urlsafe(24)
    SESS[t] = {"role": role, "cid": cid, "exp": time.time() + 12 * 3600}
    return t


class Handler(BaseHTTPRequestHandler):
    server_version = "MurangaPoll/1.0"

    def log_message(self, *a):
        pass

    def client_ip(self):
        xff = self.headers.get("X-Forwarded-For", "")
        return xff.split(",")[0].strip() if xff else self.client_address[0]

    def send_bytes(self, code, data, ctype, extra=None):
        if isinstance(data, str):
            data = data.encode("utf-8")
        extra = dict(extra or {})
        if len(data) > 1200 and ("text/" in ctype or "json" in ctype or "javascript" in ctype or "svg" in ctype) and "gzip" in (self.headers.get("Accept-Encoding") or ""):
            import gzip
            data = gzip.compress(data, 6)
            extra["Content-Encoding"] = "gzip"
            extra["Vary"] = "Accept-Encoding"
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", extra.pop("Cache-Control", "no-store"))
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def jsend(self, obj, code=200, extra=None):
        self.send_bytes(code, json.dumps(obj), "application/json; charset=utf-8", extra)

    def read_body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > 1_000_000:
            raise ApiError(413, "Request too large")
        raw = self.rfile.read(n) if n else b""
        try:
            return json.loads(raw) if raw else {}
        except ValueError:
            raise ApiError(400, "Bad JSON")

    def session(self, role):
        s = SESS.get(self.headers.get("X-Token", ""))
        if not s or s["exp"] < time.time() or s["role"] != role:
            raise ApiError(401, "Please sign in")
        return s

    def fail_delay(self):
        ip = self.client_ip()
        FAILS[ip] = FAILS.get(ip, 0) + 1
        time.sleep(min(0.4 * FAILS[ip], 3))

    def handle_any(self, method):
        u = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        try:
            if u.path.startswith("/api/"):
                self.api(method, u.path, q)
            elif method in ("GET", "HEAD"):
                self.static(u.path)
            else:
                raise ApiError(404, "Not found")
        except ApiError as e:
            self.jsend({"error": e.msg}, e.code)
        except (ValueError, TypeError) as e:
            self.jsend({"error": "Bad request"}, 400)
        except Exception:
            traceback.print_exc()
            self.jsend({"error": "Server error"}, 500)

    do_GET = lambda self: self.handle_any("GET")
    do_HEAD = lambda self: self.handle_any("HEAD")
    do_POST = lambda self: self.handle_any("POST")
    do_DELETE = lambda self: self.handle_any("DELETE")

    def static(self, path):
        if path in ("", "/"):
            path = "/index.html"
        full = os.path.realpath(os.path.join(PUBLIC, path.lstrip("/")))
        if not full.startswith(os.path.realpath(PUBLIC) + os.sep) or not os.path.isfile(full):
            raise ApiError(404, "Not found")
        ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype += "; charset=utf-8"
        with open(full, "rb") as f:
            self.send_bytes(200, f.read(), ctype, {"Cache-Control": "no-cache" if full.endswith(".html") else "public, max-age=300"})

    def api(self, method, path, q):
        with closing(get_db()) as c:
            if method == "GET":
                if path.startswith("/api/photo/") or path.startswith("/api/logo/"):
                    col = "photo" if "/photo/" in path else "party_logo"
                    r = c.execute(f"SELECT {col} d FROM candidates WHERE id=?", (int(path.rsplit("/", 1)[1]),)).fetchone()
                    d = (r["d"] if r else "") or ""
                    if not d.startswith("data:image/"):
                        raise ApiError(404, "Not found")
                    import base64
                    return self.send_bytes(200, base64.b64decode(d.split(",", 1)[1]), d[5:].split(";")[0], {"Cache-Control": "public, max-age=604800"})
                if path == "/api/pulse":
                    r = c.execute("SELECT (SELECT COUNT(*) FROM respondents) a, (SELECT COUNT(*) FROM tallies) b, (SELECT IFNULL(MAX(updated_at),'') FROM tallies) c, (SELECT COUNT(*) FROM reports) d, (SELECT COUNT(*) FROM candidates) e, (SELECT IFNULL(MAX(updated_at),'') FROM returns) f").fetchone()
                    return self.jsend({"v": f"{r['a']}-{r['b']}-{r['c']}-{r['d']}-{r['e']}-{r['f']}"})
                if path == "/api/agent/me":
                    return self.jsend(agent_me(c, self.session("agent")["cid"]))
                if path == "/api/candidate/election":
                    return self.jsend(candidate_election(c, self.session("candidate")["cid"]))
                if path == "/api/admin/election":
                    self.session("admin")
                    return self.jsend(admin_election(c, q.get("position") if q.get("position") in POS_LABEL else "governor"))
                if path == "/api/admin/geo":
                    self.session("admin")
                    return self.jsend(geo_tree(c))
                if path == "/api/admin/agents":
                    self.session("admin")
                    return self.jsend([dict(r) for r in c.execute("SELECT a.id, a.name, a.code, a.station_id, s.name station, w.name ward, k.name cons FROM agents a JOIN stations s ON s.id=a.station_id "
                                                                  "JOIN wards w ON w.id=s.ward_id JOIN constituencies k ON k.id=w.constituency_id ORDER BY k.name, w.name, s.name")])
                if path == "/api/geo":
                    return self.jsend(api_geo(c))
                if path == "/api/ballot":
                    return self.jsend(api_ballot(c, q))
                if path == "/api/results":
                    return self.jsend(api_results(c, q))
                if path == "/api/summary":
                    return self.jsend(api_summary(c))
                if path == "/api/me":
                    ck = SimpleCookie(self.headers.get("Cookie", ""))
                    tok = ck["mp_token"].value if "mp_token" in ck else None
                    voted = bool(tok and c.execute("SELECT 1 FROM respondents WHERE token_hash=?", (hsh(tok),)).fetchone())
                    return self.jsend({"voted": voted})
                if path == "/api/wardlist":
                    return self.jsend([dict(r) for r in c.execute("SELECT w.id,w.name,k.name kn FROM wards w JOIN constituencies k ON k.id=w.constituency_id ORDER BY k.name,w.name")])
                if path == "/api/admin/account":
                    self.session("admin")
                    return self.jsend({"name": get_setting(c, "admin_name", "Administrator")})
                if path == "/api/settings":
                    return self.jsend({r["k"]: r["v"] for r in c.execute("SELECT k,v FROM settings")})
                if path == "/api/questions":
                    return self.jsend([{"id": r["id"], "text": r["text"], "options": r["options"].split("|"), "multi": r["multi"]} for r in c.execute("SELECT * FROM questions ORDER BY id")])
                if path == "/api/admin/question-stats":
                    self.session("admin")
                    return self.jsend([dict(r) for r in c.execute("SELECT question_id q, answer a, COUNT(*) n FROM answers GROUP BY question_id, answer")])
                if path == "/api/admin/opinions":
                    self.session("admin")
                    return self.jsend([dict(r) for r in c.execute("SELECT r.id, r.created_at, r.age_bracket age, r.gender, w.name ward, r.county_rating rating, r.news_source news, COALESCE(r.issues_all, r.top_issue) issue FROM respondents r LEFT JOIN wards w ON w.id=r.ward_id ORDER BY r.id DESC LIMIT 150")])
                if path == "/api/guides":
                    return self.jsend([dict(r) for r in c.execute("SELECT id,title,body FROM guides ORDER BY id")])
                if path == "/api/admin/wards":
                    self.session("admin")
                    return self.jsend([dict(r) for r in c.execute("SELECT w.id,w.name,k.name kn FROM wards w JOIN constituencies k ON k.id=w.constituency_id ORDER BY k.name,w.name")])
                if path == "/api/news":
                    return self.jsend(get_news(c))
                if path == "/api/candidates":
                    return self.jsend(api_candidates(c))
                if path == "/api/candidate/me":
                    s = self.session("candidate")
                    cd = c.execute("SELECT * FROM candidates WHERE id=?", (s["cid"],)).fetchone()
                    if not cd:
                        raise ApiError(401, "Please sign in")
                    return self.jsend(candidate_dashboard(c, dict(cd)))
                if path == "/api/admin/overview":
                    self.session("admin")
                    one = lambda sql: c.execute(sql).fetchone()[0]
                    today = now_str(utcnow().replace(hour=0, minute=0, second=0))
                    return self.jsend({
                        "respondents_real": one("SELECT COUNT(*) FROM respondents WHERE is_demo=0"),
                        "respondents_demo": one("SELECT COUNT(*) FROM respondents WHERE is_demo=1"),
                        "today": c.execute("SELECT COUNT(*) FROM respondents WHERE created_at>=?", (today,)).fetchone()[0],
                        "candidates_real": one("SELECT COUNT(*) FROM candidates WHERE is_demo=0"),
                        "candidates_demo": one("SELECT COUNT(*) FROM candidates WHERE is_demo=1"),
                        "stations": one("SELECT COUNT(*) FROM stations"), "wards": one("SELECT COUNT(*) FROM wards"),
                        "ip_limit": MAX_PER_IP_PER_DAY})
                if path == "/api/admin/candidates":
                    self.session("admin")
                    return self.jsend({"candidates": admin_candidates(c)})
                if path == "/api/admin/reports":
                    self.session("admin")
                    return self.jsend([dict(r) for r in c.execute("SELECT * FROM reports ORDER BY id DESC LIMIT 200")])
                if path == "/api/admin/export":
                    self.session("admin")
                    return self.send_bytes(200, export_csv(c), "text/csv; charset=utf-8",
                                           {"Content-Disposition": "attachment; filename=murangapoll_responses.csv"})
                raise ApiError(404, "Not found")

            body = self.read_body() if method == "POST" else {}
            if method == "POST":
                if path == "/api/vote":
                    data, extra = do_vote(self, c, body, self.client_ip())
                    return self.jsend(data, 200, extra)
                if path == "/api/admin/settings":
                    self.session("admin")
                    for k in ("org", "email", "phone", "place", "about"):
                        if k in body:
                            c.execute("INSERT OR REPLACE INTO settings(k,v) VALUES(?,?)", (k, str(body[k])[:1500]))
                    c.commit()
                    return self.jsend({"ok": True})
                if path == "/api/admin/question":
                    self.session("admin")
                    opts = [o.strip()[:60] for o in str(body.get("options") or "").split(",") if o.strip()]
                    if not str(body.get("text") or "").strip() or len(opts) < 2:
                        raise ApiError(400, "Give a question and at least 2 options")
                    c.execute("INSERT INTO questions(text,options,multi) VALUES(?,?,?)", (str(body["text"])[:200], "|".join(opts), 1 if body.get("multi") else 0))
                    c.commit()
                    return self.jsend({"ok": True})
                if path == "/api/admin/question/update":
                    self.session("admin")
                    opts = [o.strip()[:60] for o in str(body.get("options") or "").split(",") if o.strip()]
                    if not str(body.get("text") or "").strip() or len(opts) < 2:
                        raise ApiError(400, "Give a question and at least 2 options")
                    c.execute("UPDATE questions SET text=?, options=?, multi=? WHERE id=?", (str(body["text"])[:200], "|".join(opts), 1 if body.get("multi") else 0, int(body["id"])))
                    c.commit()
                    return self.jsend({"ok": True})
                if path == "/api/admin/guide/update":
                    self.session("admin")
                    c.execute("UPDATE guides SET title=?, body=? WHERE id=?", (str(body.get("title") or "")[:120], str(body.get("body") or "")[:3000], int(body["id"])))
                    c.commit()
                    return self.jsend({"ok": True})
                if path == "/api/admin/question/delete":
                    self.session("admin")
                    qid = int(body.get("id"))
                    c.execute("DELETE FROM answers WHERE question_id=?", (qid,))
                    c.execute("DELETE FROM questions WHERE id=?", (qid,))
                    c.commit()
                    return self.jsend({"ok": True})
                if path == "/api/admin/opinion/delete":
                    self.session("admin")
                    rid = int(body.get("id"))
                    for t, col in (("votes", "respondent_id"), ("answers", "respondent_id")):
                        c.execute(f"DELETE FROM {t} WHERE {col}=?", (rid,))
                    c.execute("DELETE FROM respondents WHERE id=?", (rid,))
                    c.commit()
                    return self.jsend({"ok": True})
                if path == "/api/admin/opinions/clear":
                    self.session("admin")
                    if body.get("confirm") != "DELETE":
                        raise ApiError(400, "Confirmation missing")
                    for t in ("votes", "answers", "respondents"):
                        c.execute(f"DELETE FROM {t}")
                    c.commit()
                    return self.jsend({"ok": True})
                if path == "/api/admin/slider":
                    self.session("admin")
                    ids = [int(x) for x in body.get("ids", [])]
                    if len(ids) < 3:
                        raise ApiError(400, "Show at least 3 candidates on the slider")
                    c.execute("UPDATE candidates SET featured=0")
                    c.executemany("UPDATE candidates SET featured=1 WHERE id=?", [(i,) for i in ids])
                    c.commit()
                    return self.jsend({"ok": True})
                if path == "/api/admin/guide":
                    self.session("admin")
                    if not str(body.get("title") or "").strip():
                        raise ApiError(400, "Title required")
                    c.execute("INSERT INTO guides(title,body,created_at) VALUES(?,?,?)", (str(body["title"])[:120], str(body.get("body") or "")[:3000], now_str()))
                    c.commit()
                    return self.jsend({"ok": True})
                if path == "/api/admin/guide/delete":
                    self.session("admin")
                    c.execute("DELETE FROM guides WHERE id=?", (int(body.get("id")),))
                    c.commit()
                    return self.jsend({"ok": True})
                if path == "/api/admin/station":
                    self.session("admin")
                    nm = str(body.get("name") or "").strip()[:100]
                    if not nm:
                        raise ApiError(400, "Station name required")
                    try:
                        c.execute("INSERT INTO stations(ward_id,name) VALUES(?,?)", (int(body.get("ward_id")), nm))
                    except sqlite3.IntegrityError:
                        raise ApiError(400, "That station already exists in this ward")
                    c.commit()
                    return self.jsend({"ok": True})
                if path == "/api/admin/candidates/import":
                    self.session("admin")
                    added, skipped, errors = 0, 0, []
                    for n, r in enumerate((body.get("rows") or [])[:600], 1):
                        nm, pos = str(r.get("name") or "").strip()[:80], str(r.get("position") or "").strip()
                        if not nm or pos not in POS_LABEL:
                            errors.append(f"Row {n}: name or position missing/unknown"); continue
                        kid = wid = None
                        if pos in ("mp", "mca"):
                            kn, wn = str(r.get("constituency") or "").strip().lower(), str(r.get("ward") or "").strip().lower()
                            if pos == "mp":
                                k = c.execute("SELECT id FROM constituencies WHERE lower(name)=?", (kn,)).fetchone()
                                kid = k["id"] if k else None
                            else:
                                w = c.execute("SELECT w.id, w.constituency_id FROM wards w WHERE lower(w.name)=?", (wn,)).fetchone()
                                wid, kid = (w["id"], w["constituency_id"]) if w else (None, None)
                            if not kid:
                                errors.append(f"Row {n} ({nm}): {'constituency' if pos == 'mp' else 'ward'} not found"); continue
                        if c.execute("SELECT 1 FROM candidates WHERE lower(name)=? AND position=? AND is_demo=0", (nm.lower(), pos)).fetchone():
                            skipped += 1; continue
                        c.execute("INSERT INTO candidates(name,party,position,constituency_id,ward_id,pin,is_demo,created_at,bio) VALUES(?,?,?,?,?,?,0,?,?)",
                                  (nm, str(r.get("party") or "")[:60], pos, kid, wid, new_pin(c), now_str(), str(r.get("bio") or "")[:600]))
                        added += 1
                    c.commit()
                    return self.jsend({"added": added, "skipped": skipped, "errors": errors[:40]})
                if path == "/api/admin/candidates/photo":
                    self.session("admin")
                    ph = str(body.get("photo") or "")
                    if not (ph.startswith("data:image/") and len(ph) < 200000):
                        raise ApiError(400, "Photo must be a small image")
                    c.execute("UPDATE candidates SET photo=? WHERE id=?", (ph, int(body["id"])))
                    c.commit()
                    return self.jsend({"ok": True})
                if path == "/api/admin/candidates/bulk":
                    self.session("admin")
                    ids = [int(x) for x in body.get("ids", [])]
                    act = body.get("action")
                    if not ids:
                        raise ApiError(400, "Select at least one candidate")
                    for cid in ids:
                        if act == "delete":
                            c.execute("DELETE FROM votes WHERE candidate_id=?", (cid,))
                            c.execute("DELETE FROM candidates WHERE id=?", (cid,))
                        elif act == "revoke":
                            c.execute("UPDATE candidates SET pin=? WHERE id=?", ("x-" + secrets.token_hex(8), cid))
                        elif act == "random":
                            c.execute("UPDATE candidates SET pin=? WHERE id=?", (new_pin(c), cid))
                    c.commit()
                    return self.jsend({"ok": True, "count": len(ids)})
                if path == "/api/admin/account":
                    self.session("admin")
                    nm = str(body.get("name") or "").strip()[:60]
                    if nm:
                        c.execute("INSERT OR REPLACE INTO settings(k,v) VALUES('admin_name',?)", (nm,))
                    if body.get("new"):
                        if not admin_ok(c, str(body.get("current") or "")):
                            raise ApiError(400, "Your current password is wrong")
                        if len(str(body["new"])) < 8:
                            raise ApiError(400, "New password must be at least 8 characters")
                        c.execute("INSERT OR REPLACE INTO settings(k,v) VALUES('admin_pass',?)", (_hash(str(body["new"])),))
                    c.commit()
                    return self.jsend({"ok": True})
                if path == "/api/agent/login":
                    code = str(body.get("code") or "").strip()
                    a = c.execute("SELECT id FROM agents WHERE upper(code)=upper(?)", (code.replace(" ", ""),)).fetchone() if code else None
                    if not a:
                        self.fail_delay()
                        raise ApiError(401, "Wrong agent code")
                    return self.jsend({"token": new_session("agent", a["id"])})
                if path == "/api/agent/submit":
                    return self.jsend(agent_submit(c, self.session("agent")["cid"], body))
                if path == "/api/admin/agents/create":
                    self.session("admin")
                    sid = int(body.get("station_id"))
                    if not station_ctx(c, sid):
                        raise ApiError(400, "Pick a polling station")
                    code = str(body.get("code") or "").strip() or make_code(c)
                    if len(code) < 4 or c.execute("SELECT 1 FROM agents WHERE code=?", (code,)).fetchone():
                        raise ApiError(400, "Code must be 4+ characters and unused")
                    c.execute("INSERT INTO agents(station_id,name,code,created_at) VALUES(?,?,?,?)", (sid, str(body.get("name") or "")[:60], code, now_str()))
                    c.commit()
                    return self.jsend({"ok": True, "code": code})
                if path == "/api/admin/agents/bulk":
                    self.session("admin")
                    q2, a2 = "SELECT s.id FROM stations s JOIN wards w ON w.id=s.ward_id WHERE s.id NOT IN (SELECT station_id FROM agents)", []
                    if body.get("ward_id"):
                        q2 += " AND w.id=?"; a2.append(int(body["ward_id"]))
                    elif body.get("constituency_id"):
                        q2 += " AND w.constituency_id=?"; a2.append(int(body["constituency_id"]))
                    n = 0
                    for r in c.execute(q2, a2).fetchall():
                        code = make_code(c)
                        c.execute("INSERT INTO agents(station_id,name,code,created_at) VALUES(?,?,?,?)", (r["id"], "", code, now_str()))
                        n += 1
                    c.commit()
                    return self.jsend({"ok": True, "created": n})
                if path == "/api/admin/agents/delete-many":
                    self.session("admin")
                    if body.get("all"):
                        cur = c.execute("DELETE FROM agents")
                    else:
                        ids = [int(x) for x in body.get("ids", [])]
                        cur = c.executemany("DELETE FROM agents WHERE id=?", [(i,) for i in ids])
                    c.commit()
                    return self.jsend({"ok": True, "deleted": cur.rowcount})
                if path == "/api/admin/agents/delete":
                    self.session("admin")
                    c.execute("DELETE FROM agents WHERE id=?", (int(body.get("id")),))
                    c.commit()
                    return self.jsend({"ok": True})
                if path == "/api/admin/returns/status":
                    self.session("admin")
                    st = "verified" if body.get("status") == "verified" else "pending"
                    c.execute("UPDATE returns SET status=? WHERE station_id=? AND position=?", (st, int(body["station_id"]), body.get("position")))
                    c.commit()
                    return self.jsend({"ok": True})
                if path == "/api/admin/geo/add":
                    self.session("admin")
                    nm, t, pid = str(body.get("name") or "").strip()[:100], body.get("type"), body.get("parent_id")
                    if not nm:
                        raise ApiError(400, "Name required")
                    try:
                        if t == "constituency":
                            c.execute("INSERT INTO constituencies(name) VALUES(?)", (nm,))
                        elif t == "ward":
                            c.execute("INSERT INTO wards(constituency_id,name) VALUES(?,?)", (int(pid), nm))
                        elif t == "station":
                            c.execute("INSERT INTO stations(ward_id,name) VALUES(?,?)", (int(pid), nm))
                        else:
                            raise ApiError(400, "Bad type")
                    except sqlite3.IntegrityError:
                        raise ApiError(400, "That name already exists here")
                    c.commit()
                    return self.jsend({"ok": True})
                if path in ("/api/admin/geo/delete", "/api/admin/geo/delete-many"):
                    self.session("admin")
                    items = body.get("items") if path.endswith("many") else [{"type": body.get("type"), "id": body.get("id")}]
                    fn, gone = {"station": delete_station, "ward": delete_ward, "constituency": delete_cons}, 0
                    for it in items or []:
                        if it.get("type") in fn:
                            gone += fn[it["type"]](c, int(it["id"]))
                    c.commit()
                    return self.jsend({"ok": True, "opinions_deleted": gone})
                if path == "/api/admin/candidates/logo":
                    self.session("admin")
                    lg = str(body.get("logo") or "")
                    if not (lg.startswith("data:image/") and len(lg) < 150000):
                        raise ApiError(400, "Logo must be a small image")
                    cur = c.execute("UPDATE candidates SET party_logo=? WHERE lower(trim(party))=lower(trim(?))", (lg, str(body.get("party") or "")))
                    c.commit()
                    return self.jsend({"ok": True, "count": cur.rowcount})
                if path == "/api/candidate/profile":
                    return self.jsend(save_profile(c, self.session("candidate")["cid"], body))
                if path.startswith("/api/admin/profile/"):
                    self.session("admin")
                    return self.jsend(save_profile(c, int(path.rsplit("/", 1)[1]), body))
                if path == "/api/report":
                    d = str(body.get("details") or "").strip()[:1000]
                    if len(d) < 10:
                        raise ApiError(400, "Please describe what happened")
                    c.execute("INSERT INTO reports(kind,place,details,created_at) VALUES(?,?,?,?)",
                              (str(body.get("kind") or "Other")[:30], str(body.get("place") or "")[:80], d, now_str()))
                    c.commit()
                    return self.jsend({"ok": True})
                if path == "/api/candidate/login":
                    pin = str(body.get("pin") or "").strip()
                    cd = c.execute("SELECT id FROM candidates WHERE pin=?", (pin,)).fetchone() if pin else None
                    if not cd:
                        self.fail_delay()
                        raise ApiError(401, "Wrong access code")
                    return self.jsend({"token": new_session("candidate", cd["id"])})
                if path == "/api/admin/login":
                    if not admin_ok(c, str(body.get("password") or "")):
                        self.fail_delay()
                        raise ApiError(401, "Wrong password")
                    return self.jsend({"token": new_session("admin"), "default_password": ADMIN_PASSWORD == "admin123" and not get_setting(c, "admin_pass")})
                if path == "/api/admin/candidates":
                    self.session("admin")
                    return self.jsend(admin_add_candidate(c, body))
                if path.startswith("/api/admin/candidates/") and path.endswith("/reset-pin"):
                    self.session("admin")
                    cid = int(path.split("/")[4])
                    pin = str(body.get("pin") or "").strip()
                    if pin:
                        if not (4 <= len(pin) <= 30) or c.execute("SELECT 1 FROM candidates WHERE pin=? AND id<>?", (pin, cid)).fetchone():
                            raise ApiError(400, "Code must be 4 to 30 characters and not used by someone else")
                    else:
                        pin = new_pin(c)
                    c.execute("UPDATE candidates SET pin=? WHERE id=?", (pin, cid))
                    c.commit()
                    return self.jsend({"pin": pin})
                if path == "/api/admin/stations/import":
                    self.session("admin")
                    return self.jsend(admin_import_stations(c, body.get("text")))
                if path == "/api/admin/demo":
                    self.session("admin")
                    n = max(50, min(int(body.get("count") or 1500), 6000))
                    return self.jsend({"created": seed_demo(c, n)})
                raise ApiError(404, "Not found")

            if method == "DELETE":
                if path == "/api/admin/demo":
                    self.session("admin")
                    return self.jsend(clear_demo(c))
                if path.startswith("/api/admin/candidates/"):
                    self.session("admin")
                    cid = int(path.split("/")[4])
                    c.execute("DELETE FROM votes WHERE candidate_id=?", (cid,))
                    c.execute("DELETE FROM candidates WHERE id=?", (cid,))
                    c.commit()
                    return self.jsend({"ok": True})
            raise ApiError(404, "Not found")


def main():
    init_db()
    import threading
    threading.Thread(target=news_loop, daemon=True).start()           # collects headlines in the background
    srv = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"CivicVoice running on http://localhost:{PORT}")
    try:                                           # show the address to type on a phone (same Wi-Fi)
        import socket
        _s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        _s.connect(("10.255.255.255", 1))
        print(f"On your PHONE (same Wi-Fi) open:  http://{_s.getsockname()[0]}:{PORT}")
        _s.close()
    except Exception:
        print("To find your phone address, run ipconfig and use the IPv4 Address with :%d" % PORT)
    if ADMIN_PASSWORD == "admin123":
        print("WARNING: using default admin password. Set ADMIN_PASSWORD before going live.")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
