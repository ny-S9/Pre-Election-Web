# Free deployment that keeps your data (Render + free cloud storage)

Your data lives in one SQLite file. Free hosts wipe their disk on every restart, so this setup
copies the database to a free storage bucket continuously and restores it on start.

1. Make a free storage bucket (Backblaze B2, 10 GB free; or Cloudflare R2).
   Create a PRIVATE bucket, then an access key for it. Note: bucket name, endpoint URL
   (e.g. https://s3.us-west-004.backblazeb2.com), region (e.g. us-west-004), key ID, secret key.
2. Put this folder on GitHub (private repository). The .gitignore already skips the database.
3. On render.com: New > Web Service > connect the repo > Runtime: Docker > Instance type: Free.
4. Environment variables:
     ADMIN_PASSWORD=<your strong password>   POLL_SALT=<long random text>
     BUCKET=<bucket name>  ENDPOINT=<endpoint URL>  REGION=<region>
     LITESTREAM_ACCESS_KEY_ID=<key id>  LITESTREAM_SECRET_ACCESS_KEY=<secret key>
5. Deploy. In the logs you should see "litestream" lines and "CivicVoice running".
6. Free Render sleeps after 15 minutes without visitors (first visit then takes ~1 minute).
   Keep it awake with a free monitor (uptimerobot.com) pinging https://YOUR-SITE.onrender.com/api/summary every 5 minutes.
7. Test the safety net: add a candidate, then Render > Manual Deploy > "Restart". The candidate must still be there.
8. Also download a copy of your data from time to time (Bulk import CSV / the bucket itself).

## Keeping the data you have already entered (do NOT start empty)
Your information is in `murangapoll.db` in your old folder. Code and data are separate, so:
1. Stop the server (Ctrl+C). Copy `murangapoll.db` somewhere safe as a backup.
2. In your old folder, replace ONLY these with the new ones: `server.py`, the `public` folder.
   Leave `murangapoll.db` where it is. The new code upgrades your old database by itself when it starts.
3. For hosting: copy `murangapoll.db` into this project folder and rename the copy to `seed.db`.
   On the first deploy the host starts from seed.db, and from then on the storage bucket keeps your data up to date.
4. Keep the GitHub repository PRIVATE (seed.db contains your data and access codes). After the first successful deploy you may delete seed.db from the repository; the bucket already holds your data.
