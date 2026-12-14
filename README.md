# CivicVoice

A working website + database (Python + SQLite, nothing to install).

## Run it
    python3 server.py
    open http://localhost:8000

Before going live set your own secrets:

    ADMIN_PASSWORD="your-strong-password" POLL_SALT="any-long-random-text" PORT=8000 python3 server.py

(Default admin password is `admin123` - change it.)

## First steps
1. Open `#/admin`, sign in.
2. **Overview > Load demo data** to preview everything. **Remove demo data** before launch.
3. **Polling stations**: the built-in stations are SAMPLES. Paste the real IEBC list:
   `Constituency | Ward | Station` (one per line).
4. **Candidates**: add each real candidate. The system gives each one a private 6-digit
   access code. Give it to the candidate; they log in at `#/candidate`.
5. Share the site link so people can vote at `#/vote`.

## What it does
- Voters: age bracket, gender, constituency > ward > polling station, then choose Governor,
  Senator, Woman Rep, their MP and their MCA, plus top issue and likelihood to vote.
- Results drill-down: County > Constituency > Ward > Polling station, for every position,
  with age and gender breakdown. Refreshes every 30 seconds.
- Candidate dashboard: rank, share, gap to rival, trend, standing in every ward and polling
  station (leading / behind / no data), age and gender support, top issues, auto insights.
- Admin: candidates + codes, station import, demo data, CSV export.

## Fair play
One response per device (cookie) and max 5 per network per day (`MAX_PER_IP_PER_DAY`).
This is an opinion poll of self-selected people, not a scientific or official result.

## Files
See DEPLOY.md to host it free without losing data.

`server.py` (API + database) - `public/` (index.html, style.css, app.js) - `murangapoll.db` is created on first run.
