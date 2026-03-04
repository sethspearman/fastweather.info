# fastweather.info

**One job: load weather faster than anything else on a slow mobile connection.**

Born from the lesson of post-hurricane connectivity — when you need to know if it's safe to go outside, you don't have 10 seconds for a bloated weather app to load. You have 2 seconds and a EDGE signal. This is that app.

---

## Philosophy

- **Speed is the feature.** Every byte is a decision.
- **No backend.** Everything runs in the browser. No server to maintain, no costs, no downtime from our side.
- **No login.** Ever. Weather is public information.
- **No images.** Unicode and emoji only.
- **No frameworks.** No React, no Vue, no build step, no node_modules.
- **Preferences remembered.** What you want to see, how you want to see it — stored locally on your device.

---

## Target Performance

| Metric | Target |
|---|---|
| Total page size (gzipped) | < 15 KB |
| Time to first weather render (returning user) | < 500 ms |
| Time to first weather render (new user, GPS allowed) | < 2 s |
| Time to first weather render (new user, GPS denied) | < 3 s |
| Works on 2G / EDGE | Yes |
| Works offline (last known data) | Yes (PWA cache) |

---

## Tech Stack

| Layer | Choice | Why |
|---|---|---|
| HTML/CSS/JS | Vanilla, no frameworks | Zero overhead, no parse cost |
| Weather API (US) | [NWS](https://api.weather.gov) | Free, no key, official, includes alerts |
| Weather API (global) | [Open-Meteo](https://open-meteo.com) | Free, no key, no rate limit, global |
| Location | Browser Geolocation API | Native, no cost |
| Location fallback | [ipapi.co/json](https://ipapi.co/json) | Free, no key, returns lat/lon + city |
| Storage | `localStorage` | No cookies, no backend, instant |
| Fonts | System font stack | Zero font download |
| Icons | Unicode + OS emoji | Zero image download |
| PWA | `manifest.json` + Service Worker | Installable, offline support |
| Hosting | Linode (nginx, static files) | Full control |

---

## File Structure

```
fastweather.info/
├── index.html          # The whole app — keep under 15KB gzipped
├── app.js              # Core logic — weather fetch, location, render
├── style.css           # Styles — mobile-first, dark/light/auto theme
├── manifest.json       # PWA manifest
├── sw.js               # Service worker — cache + offline support
├── icons/              # PWA icons (minimal: 192x192, 512x512 — text/emoji based)
└── README.md           # This file
```

The goal is that `index.html` + `app.js` + `style.css` together are under 15KB gzipped.

---

## Weather APIs

### US: National Weather Service (`api.weather.gov`)

**Free. No API key. No rate limits stated for reasonable use.**

Flow (2 calls, second is cached in localStorage):

```
1. GET https://api.weather.gov/points/{lat},{lon}
   → Returns: forecastUrl, forecastHourlyUrl, forecastOffice, gridX, gridY

2. GET {forecastUrl}         ← cache this URL, skip step 1 on return visits
   → Returns: 7-day forecast periods with full text descriptions

   GET {forecastHourlyUrl}   ← for hourly view
   → Returns: hourly periods for next 156 hours
```

The `forecastUrl` is cached in localStorage keyed by a rounded lat/lon — NWS grid squares are ~2.5km, so the URL is stable for a given area. Step 1 is only re-fetched if the user's location changes significantly.

NWS also provides: weather alerts, official condition text ("Partly Cloudy", "Chance of Rain"), wind, humidity.

**US detection:** If `lat` is between 24.5–49.5 and `lon` is between -125 and -66.9, use NWS. Otherwise use Open-Meteo.

US territories (PR, USVI, Guam, Hawaii, Alaska) are also covered by NWS — the bounding box check handles Hawaii and Alaska naturally. Puerto Rico and territories will fall through to Open-Meteo, which is acceptable.

### Global: Open-Meteo (`api.open-meteo.com`)

**Free. No API key. No rate limits for non-commercial use.**

Single call returns current + forecast + hourly:

```
GET https://api.open-meteo.com/v1/forecast
  ?latitude={lat}
  &longitude={lon}
  &current=temperature_2m,weathercode,windspeed_10m,relativehumidity_2m,apparent_temperature,precipitation
  &daily=weathercode,temperature_2m_max,temperature_2m_min,precipitation_sum,windspeed_10m_max
  &hourly=temperature_2m,weathercode,precipitation_probability
  &temperature_unit={celsius|fahrenheit}
  &windspeed_unit={kmh|mph|ms}
  &timezone=auto
  &forecast_days=10
```

Open-Meteo uses **WMO weather codes** (0–99). We maintain a lookup table mapping these to emoji + short description.

---

## Location Strategy

```
1. Check localStorage for saved lat/lon + city name
   → If found AND < 24 hours old: use immediately, render weather, refresh silently

2. If no saved location:
   a. Try navigator.geolocation.getCurrentPosition()
      → On success: save to localStorage, fetch weather
      → On deny/error: fall through to (b)

   b. Try IP geolocation: GET https://ipapi.co/json
      → Returns city, region, country, lat, lon
      → Save to localStorage, fetch weather

   c. If both fail: default to New York (40.7128, -74.0060)

3. Manual override: user can type a city or zip code
   → Geocode via Open-Meteo's geocoding API (free, no key):
     GET https://geocoding-api.open-meteo.com/v1/search?name={query}
   → Save result to localStorage as their location
```

Location is stored with a timestamp. After 24 hours, geolocation is silently re-attempted in the background (does not block rendering — cached data shows first).

---

## User Preferences (localStorage Schema)

```json
{
  "location": {
    "lat": 40.7128,
    "lon": -74.0060,
    "city": "New York",
    "region": "NY",
    "country": "US",
    "savedAt": 1700000000000,
    "source": "gps"
  },
  "nwsGridUrl": "https://api.weather.gov/gridpoints/OKX/33,37/forecast",
  "nwsGridHourlyUrl": "https://api.weather.gov/gridpoints/OKX/33,37/forecast/hourly",
  "prefs": {
    "units": "imperial",
    "windUnits": "mph",
    "theme": "auto",
    "view": "standard",
    "show": {
      "feelsLike": true,
      "humidity": false,
      "wind": true,
      "uvIndex": false,
      "precipChance": true,
      "hourly": false,
      "tenDay": false
    }
  }
}
```

### Units
- `imperial` — °F, mph, inches
- `metric` — °C, km/h, mm

### Theme
- `auto` — follows `prefers-color-scheme`
- `dark`
- `light`

### View Modes
| Mode | Shows |
|---|---|
| `minimal` | Current temp + condition emoji only. One line. For true emergencies. |
| `standard` (default) | Current conditions + today high/low + precip chance |
| `extended` | Standard + 10-day forecast |
| `hourly` | Standard + next 24 hours hour-by-hour |
| `full` | Everything |

---

## WMO Weather Code → Emoji Mapping (partial)

Open-Meteo and NWS both expose WMO codes. We map them to emoji + unicode fallback + short label:

```
Code  Emoji  Unicode  Label
0     ☀️     ☀        Clear sky
1     🌤     🌤        Mainly clear
2     ⛅     ⛅        Partly cloudy
3     ☁️     ☁        Overcast
45    🌫     ≈        Fog
51    🌦     ⛆        Light drizzle
61    🌧     ☂        Slight rain
71    🌨     ❄        Slight snow
80    🌦     ⛆        Rain showers
95    ⛈     ⛈        Thunderstorm
```

Emoji render in full color on all modern OSes — they look better on dark backgrounds than light ones. Pure unicode symbols inherit text color and work everywhere, including very old browsers.

Night variants (after sunset): swap ☀️ → 🌙, 🌤 → 🌙, etc. using sunrise/sunset times from the API.

---

## UI Layout

```
┌─────────────────────────────────┐
│ 📍 New York, NY          ⚙  🌙 │  ← location | settings | theme toggle
├─────────────────────────────────┤
│                                 │
│         ⛅  62°F                │  ← big condition + temp
│      Partly Cloudy              │
│   Feels like 58°  💧 45%       │  ← feels-like + precip
│   ↑ 68°   ↓ 54°   💨 12 mph   │  ← high/low/wind
│                                 │
├─────────────────────────────────┤
│ MON  ☀️  72° / 55°  💧 10%    │  ← 10-day (if enabled)
│ TUE  🌧  61° / 50°  💧 80%    │
│ WED  ⛅  65° / 52°  💧 30%    │
│ ...                             │
├─────────────────────────────────┤
│ 2PM ☀️ 70°  3PM ⛅ 68° ...    │  ← hourly (if enabled)
└─────────────────────────────────┘
```

- No borders heavier than 1px
- No images
- Monospace or system sans-serif
- Touch targets minimum 44px tall
- Works at 320px wide (iPhone SE, oldest supported)

---

## Settings Panel

Toggled by ⚙ icon. Slides in from top or bottom. Contains:

- **Location:** Current city with "Change" link → text input for city/zip
- **Units:** °F / °C toggle
- **Theme:** Auto / Dark / Light
- **View:** Minimal / Standard / Extended / Hourly / Full
- **Show/Hide:** individual toggles for feels-like, humidity, wind, UV, precip %

All changes apply instantly and persist to localStorage. No save button.

---

## PWA Support

`manifest.json` enables "Add to Home Screen" on iOS and Android — launches fullscreen, feels native.

`sw.js` (Service Worker):
- On first load: caches `index.html`, `app.js`, `style.css`
- On subsequent loads: serves from cache first, then updates in background
- Stores last-fetched weather data in cache — if offline, shows last known conditions with a "Last updated: X minutes ago" notice

---

## Nginx Configuration (Linode)

Key settings for maximum performance:

```nginx
server {
    listen 443 ssl http2;
    server_name fastweather.info www.fastweather.info;

    root /var/www/fastweather.info;
    index index.html;

    gzip on;
    gzip_types text/html text/css application/javascript application/json;
    gzip_min_length 256;

    # Cache static assets aggressively
    location ~* \.(js|css|json|png|ico|webmanifest)$ {
        expires 7d;
        add_header Cache-Control "public, immutable";
    }

    # index.html: short cache so updates propagate quickly
    location = /index.html {
        expires 5m;
        add_header Cache-Control "public, must-revalidate";
    }

    # Service worker must not be cached
    location = /sw.js {
        expires -1;
        add_header Cache-Control "no-store";
    }
}
```

---

## Future: React Native / Mobile App

The web version is structured to make the RN migration straightforward:

- **`app.js`** is organized into pure functions with no DOM dependencies in the logic layer:
  - `fetchWeather(lat, lon, prefs)` → normalized weather object
  - `getLocation()` → `{ lat, lon, city }`
  - `wmoToEmoji(code, isNight)` → emoji string
  - `formatTemp(temp, units)` → formatted string
- These functions translate directly to RN with no changes
- The localStorage schema is the same shape as AsyncStorage in RN
- PWA first means users can use it as a near-native app immediately, with no App Store friction

---

## Non-Goals

- No ads, ever
- No analytics or tracking
- No account/login
- No push notifications (v1)
- No maps
- No radar (too heavy)
- No social features
- No "feel good" animations that delay rendering

---

## Versioning

| Version | Scope |
|---|---|
| v1.0 | Single HTML page, NWS + Open-Meteo, localStorage prefs, PWA manifest, dark/light/auto theme |
| v1.1 | Service worker offline support, city search |
| v2.0 | React Native app (reuses core logic from v1) |
