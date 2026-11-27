# Allergy Meter

**A simple phone app that shows how bad allergies are wherever you are right now: pollen, dust, fine particles (PM2.5) and ozone, on one dial.**

Built for a family split between Texas and India. It works anywhere in the world, installs on any phone from a link (no app store), and costs about $2–3 a month to run on your own accounts.

<p align="center">
  <img src="docs/screenshot-us.png" width="260" alt="Allergy Meter in Frisco, Texas: high tree pollen day">
  &nbsp;&nbsp;
  <img src="docs/screenshot-india.png" width="260" alt="Allergy Meter in New Delhi: very high fine-particle day">
</p>
<p align="center"><sub>Screenshots use sample data.</sub></p>

---

## What it shows

| Section | What you see |
|---|---|
| **The dial** | Today's overall level, None → Low → Medium → High → Very high, set by the worst allergen. The top of the screen takes that level's colour |
| **Advice** | One plain sentence that names what's high and gives one practical step |
| **What's in the air** | Each allergen ranked by level: tree, grass and weed pollen (plus specific plants such as juniper or oak when they're elevated), PM2.5, PM10, desert dust, ozone |
| **Air & weather now** | US air quality index, temperature, humidity, wind, UV |
| **Tomorrow** | Tomorrow's level and what's driving it, e.g. "Very high · mostly tree pollen" |

It uses the phone's GPS. If location is off, you can search for a city instead. Temperatures show in °F in the US and °C elsewhere.

## Where the data comes from

| Data | Source | Coverage | Cost |
|---|---|---|---|
| Pollen (tree / grass / weed + up to 15 plants, 5-day forecast) | [Google Pollen API](https://developers.google.com/maps/documentation/pollen/overview) | US, Europe and ~65 countries. **Not India** | ~$0.01 per call |
| Air quality, PM2.5, PM10, dust, ozone, UV | [Open-Meteo Air Quality API](https://open-meteo.com/en/docs/air-quality-api) (Copernicus CAMS) | Worldwide | Free |
| Weather | [Open-Meteo Forecast API](https://open-meteo.com/en/docs) | Worldwide | Free |
| Pollen in Europe (fallback) | Open-Meteo (CAMS Europe) | Europe | Free |
| Place names | BigDataCloud reverse geocoding + Open-Meteo geocoding | Worldwide | Free |

Where Google has no pollen coverage (India, for example), the app shows a **pollen estimate** from wind, humidity and rain. It's clearly labelled "estimate", and the air-quality readings are still real measurements. When Google covers a place but a pollen type is out of season, it shows **None · Out of season**.

## How it works

```
Phone (installed web app) ──GPS──▶ /api/conditions?lat=..&lon=..
                                        │   Cloudflare Worker
                                        │   • holds the Google key (never sent to phones)
                                        │   • snaps location to a ~5 km grid
                                        │   • caches: air & weather 30 min, pollen 3 h
                                        ├──▶ Open-Meteo (air quality, weather)
                                        └──▶ Google Pollen API
```

- `public/`: the app. Plain HTML, CSS and JS with no build step; installable on iPhone and Android ([PWA](https://web.dev/explore/progressive-web-apps)).
- `src/worker.js`: the back end. About 100 lines; serves the app plus `/api/conditions` and `/api/health`.
- `wrangler.toml`: Cloudflare config. **It contains no secrets.**

Because answers are cached per ~5 km area, everyone in the same neighbourhood shares one Google call every 3 hours. That's roughly 240 calls, or about **$2.40 a month per city**.

---

## Set up your own copy (about 30 minutes)

You need a Google Cloud account (with billing on), a free [Cloudflare](https://dash.cloudflare.com/sign-up) account, and a GitHub account.

### 1. Get a Google Pollen API key
1. In [Google Cloud console](https://console.cloud.google.com/projectcreate), create a project and [link billing](https://console.cloud.google.com/billing).
2. [Enable the Pollen API](https://console.cloud.google.com/apis/library/pollen.googleapis.com) in that project.
3. Go to [Credentials](https://console.cloud.google.com/apis/credentials) → **Create credentials → API key**. Then **Edit key → API restrictions → Restrict key → Pollen API**. Leave *Application restrictions* at **None**, because the key is used by the Worker, not a browser.
4. Cost guard: set the Pollen API [quota](https://console.cloud.google.com/apis/api/pollen.googleapis.com/quotas) to ~200 requests per day, and add a [$5 budget alert](https://console.cloud.google.com/billing/budgets).

### 2. Deploy to Cloudflare, connected to GitHub (changes go live automatically)
1. **Fork** this repository (or use *Use this template*) into your GitHub account.
2. In Cloudflare, go to **Workers & Pages → Create → Import a repository**, choose your fork, and keep the defaults (deploy command `npx wrangler deploy`). Click **Deploy**.
3. In **Workers & Pages → allergy-meter → Settings → Variables and Secrets → Add**: set Type to **Secret**, Name to `GOOGLE_POLLEN_KEY`, and Value to your key. Then **Deploy**.
4. Open `https://allergy-meter.<your-subdomain>.workers.dev/api/health`. It should show `{"ok":true,"pollenKey":true}`.

From then on, every push to `main` redeploys automatically through [Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/). The key stays in Cloudflare and isn't affected by deploys.

<details>
<summary>Prefer the command line?</summary>

```bash
git clone https://github.com/<your-github-name>/allergy-meter.git
cd allergy-meter
npx wrangler login
npx wrangler deploy
npx wrangler secret put GOOGLE_POLLEN_KEY
```
(On Windows PowerShell, if `npx` is blocked: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.)
</details>

### 3. Install on phones
- **iPhone:** open your link in **Safari** → Share → **Add to Home Screen** → open it from the icon → allow location.
- **Android:** open it in **Chrome** → **Install on this phone** (or ⋮ → Add to Home screen) → allow location.

Updates reach phones automatically the next time the app is opened.

---

## API

`GET /api/conditions?lat=<lat>&lon=<lon>&cc=<country code>`

Returns `{ aq, wx, pol, pollenStatus, at }`:
- `aq`: Open-Meteo air quality
- `wx`: Open-Meteo weather (°F/mph when `cc=US`)
- `pol`: Google pollen forecast, or `null`
- `pollenStatus`: `ok`, `no_key`, `400` (region not covered), or `error`

`GET /api/health` returns `{ ok, pollenKey }`.

## How levels are worked out

| Allergen | Low | Medium | High | Very high |
|---|---|---|---|---|
| PM2.5 (µg/m³) | ≤12 | ≤35.4 | ≤55.4 | >55.4 |
| PM10 (µg/m³) | ≤54 | ≤154 | ≤254 | >254 |
| Ozone (µg/m³) | ≤100 | ≤160 | ≤240 | >240 |
| Desert dust (µg/m³) | ≤20 | ≤60 | ≤150 | >150 |
| Google pollen index (0–5 [UPI](https://developers.google.com/maps/documentation/pollen/pollen-index)) | 1–2 | 3 | 4 | 5 |

The PM2.5 and PM10 bands follow US EPA breakpoints. The dust and ozone bands are practical choices for this app, not official standards. Each phone's overall level is the highest single allergen.

## Limits

- No pollen counts for India or other places Google doesn't cover; the app shows an estimate there.
- There are no push notifications yet; the app updates whenever it's opened.
- This is not medical advice. If symptoms are bad, see a doctor.

## Ideas for later
- Morning push notifications based on each phone's location (Web Push + a scheduled Worker)
- A personal allergy profile, so the dial weights only what affects you
- A paid India pollen source (for example [Ambee](https://www.getambee.com/api/pollen))

## License
[MIT](LICENSE). Use it, change it and share it freely.
