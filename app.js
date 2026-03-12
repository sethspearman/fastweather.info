// ============================================================
// FastWeather — app.js
// No framework. No build step. Pure speed.
// ============================================================

'use strict';

// --- Constants ---

const DEFAULT_LOC = { lat: 40.7128, lon: -74.006, city: 'New York', region: 'NY', country: 'US' };
const LOCATION_TTL = 24 * 60 * 60 * 1000; // 24h

// --- WMO weather code map [emoji, unicode-fallback, label] ---

const WMO = {
  0:  ['☀️', '☀', 'Clear sky'],
  1:  ['🌤️', '🌤', 'Mainly clear'],
  2:  ['⛅', '⛅', 'Partly cloudy'],
  3:  ['☁️', '☁', 'Overcast'],
  45: ['🌫️', '≈', 'Foggy'],
  48: ['🌫️', '≈', 'Icy fog'],
  51: ['🌦️', '⛆', 'Light drizzle'],
  53: ['🌦️', '⛆', 'Drizzle'],
  55: ['🌧️', '☂', 'Heavy drizzle'],
  56: ['🌨️', '❄', 'Freezing drizzle'],
  57: ['🌨️', '❄', 'Heavy freezing drizzle'],
  61: ['🌧️', '☂', 'Slight rain'],
  63: ['🌧️', '☂', 'Rain'],
  65: ['🌧️', '☂', 'Heavy rain'],
  66: ['🌨️', '❄', 'Freezing rain'],
  67: ['🌨️', '❄', 'Heavy freezing rain'],
  71: ['🌨️', '❄', 'Slight snow'],
  73: ['🌨️', '❄', 'Snow'],
  75: ['❄️', '❄', 'Heavy snow'],
  77: ['🌨️', '❄', 'Snow grains'],
  80: ['🌦️', '⛆', 'Slight showers'],
  81: ['🌧️', '☂', 'Showers'],
  82: ['🌧️', '☂', 'Violent showers'],
  85: ['🌨️', '❄', 'Snow showers'],
  86: ['❄️', '❄', 'Heavy snow showers'],
  95: ['⛈️', '⛈', 'Thunderstorm'],
  96: ['⛈️', '⛈', 'T-storm + hail'],
  99: ['⛈️', '⛈', 'T-storm + heavy hail'],
};

// Night-specific overrides (clear/mainly-clear look different at night)
const WMO_NIGHT = {
  0: ['🌙', '🌙', 'Clear sky'],
  1: ['🌙', '🌙', 'Mainly clear'],
};

function wmoLookup(code, isNight) {
  const entry = (isNight && WMO_NIGHT[code]) || WMO[code] || ['🌡️', '?', 'Unknown'];
  return { emoji: entry[0], unicode: entry[1], label: entry[2] };
}

// --- localStorage helpers ---

function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem('fw_prefs')) || _defaultPrefs();
  } catch {
    return _defaultPrefs();
  }
}

function _defaultPrefs() {
  return {
    units: 'imperial',
    theme: 'auto',
    view: 'standard',
    show: { feelsLike: true, wind: true, humidity: false, precipChance: true },
  };
}

function savePrefs(patch) {
  const prefs = _deepMerge(loadPrefs(), patch);
  localStorage.setItem('fw_prefs', JSON.stringify(prefs));
  return prefs;
}

function loadLocation() {
  try {
    const loc = JSON.parse(localStorage.getItem('fw_location'));
    if (loc && Date.now() - loc.savedAt < LOCATION_TTL) return loc;
  } catch { /* fall through */ }
  return null;
}

function saveLocation(loc) {
  localStorage.setItem('fw_location', JSON.stringify({ ...loc, savedAt: Date.now() }));
}

function _deepMerge(base, patch) {
  const out = { ...base };
  for (const k in patch) {
    if (patch[k] !== null && typeof patch[k] === 'object' && !Array.isArray(patch[k])) {
      out[k] = _deepMerge(base[k] || {}, patch[k]);
    } else {
      out[k] = patch[k];
    }
  }
  return out;
}

// --- Location resolution ---

async function resolveLocation() {
  // 1. Use cached location if fresh
  const cached = loadLocation();
  if (cached) return cached;

  // 2. Browser geolocation
  if (navigator.geolocation) {
    try {
      const pos = await new Promise((res, rej) =>
        navigator.geolocation.getCurrentPosition(res, rej, { timeout: 6000, maximumAge: 300000 })
      );
      const loc = await _reverseGeocode(pos.coords.latitude, pos.coords.longitude);
      saveLocation(loc);
      return loc;
    } catch { /* fall through */ }
  }

  // 3. IP-based geolocation
  try {
    const res = await fetch('https://ipapi.co/json', { signal: AbortSignal.timeout(5000) });
    const d = await res.json();
    if (d.latitude && d.longitude) {
      const loc = { lat: d.latitude, lon: d.longitude, city: d.city, region: d.region_code, country: d.country_code, source: 'ip' };
      saveLocation(loc);
      return loc;
    }
  } catch { /* fall through */ }

  // 4. Default to New York
  const loc = { ...DEFAULT_LOC, source: 'default' };
  saveLocation(loc);
  return loc;
}

async function _reverseGeocode(lat, lon) {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json`,
      { headers: { 'Accept-Language': 'en' }, signal: AbortSignal.timeout(5000) }
    );
    const d = await res.json();
    const a = d.address;
    const city = a.city || a.town || a.village || a.county || 'Unknown';
    const region = a.state_code || a.ISO3166_2_lvl4?.split('-')[1] || a.state || '';
    const country = (a.country_code || '').toUpperCase();
    return { lat, lon, city, region, country, source: 'gps' };
  } catch {
    return { lat, lon, city: `${lat.toFixed(2)}, ${lon.toFixed(2)}`, region: '', country: '', source: 'gps' };
  }
}

async function searchLocation(query) {
  const res = await fetch(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=5&language=en`,
    { signal: AbortSignal.timeout(6000) }
  );
  const d = await res.json();
  if (!d.results?.length) throw new Error('Not found');
  const r = d.results[0];
  return {
    lat: r.latitude,
    lon: r.longitude,
    city: r.name,
    region: r.admin1_code || (r.admin1 ? r.admin1.slice(0, 4) : ''),
    country: r.country_code,
    source: 'search',
  };
}

// --- Open-Meteo API ---

async function fetchWeather(lat, lon, prefs) {
  const tUnit = prefs.units === 'imperial' ? 'fahrenheit' : 'celsius';
  const wUnit = prefs.units === 'imperial' ? 'mph' : 'kmh';

  const url =
    `https://api.open-meteo.com/v1/forecast` +
    `?latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m,apparent_temperature,weathercode,windspeed_10m,winddirection_10m,relativehumidity_2m,precipitation_probability` +
    `&daily=weathercode,temperature_2m_max,temperature_2m_min,precipitation_probability_max,windspeed_10m_max,sunrise,sunset` +
    `&hourly=temperature_2m,weathercode,precipitation_probability` +
    `&temperature_unit=${tUnit}&windspeed_unit=${wUnit}` +
    `&timezone=auto&forecast_days=10`;

  const res = await fetch(url, { signal: AbortSignal.timeout(9000) });
  if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
  const d = await res.json();
  return _normalize(d, prefs);
}

function _normalize(d, prefs) {
  const c = d.current;
  const now = new Date();
  const sunrise = new Date(d.daily.sunrise[0]);
  const sunset  = new Date(d.daily.sunset[0]);
  const isNight = now < sunrise || now > sunset;

  const code = c.weathercode;
  const { emoji } = wmoLookup(code, isNight);

  const tUnit = prefs.units === 'imperial' ? '°F' : '°C';
  const wUnit = prefs.units === 'imperial' ? 'mph' : 'km/h';

  // Wind direction arrow
  const windDir = _degreesToArrow(c.winddirection_10m);

  // Daily forecast
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const daily = d.daily.time.map((t, i) => {
    const date = new Date(t + 'T12:00:00');
    const { emoji: dEmoji } = wmoLookup(d.daily.weathercode[i], false);
    return {
      label:       i === 0 ? 'Today' : dayNames[date.getDay()],
      emoji:       dEmoji,
      high:        Math.round(d.daily.temperature_2m_max[i]),
      low:         Math.round(d.daily.temperature_2m_min[i]),
      precipChance: d.daily.precipitation_probability_max[i] ?? 0,
      condition:   wmoLookup(d.daily.weathercode[i], false).label,
    };
  });

  // Hourly: start from current hour (use local time to match Open-Meteo's timezone=auto)
  const pad = n => String(n).padStart(2, '0');
  const curHourStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}`;
  let hStart = d.hourly.time.findIndex(t => t.startsWith(curHourStr));
  if (hStart < 0) hStart = 0;
  const hourly = d.hourly.time.slice(hStart, hStart + 24).map((t, i) => {
    const idx = hStart + i;
    const hour = new Date(t).toLocaleTimeString([], { hour: 'numeric' });
    const { emoji: hEmoji } = wmoLookup(d.hourly.weathercode[idx], false);
    return {
      label:       i === 0 ? 'Now' : hour,
      emoji:       hEmoji,
      temp:        Math.round(d.hourly.temperature_2m[idx]),
      precipChance: d.hourly.precipitation_probability[idx] ?? 0,
    };
  });

  return {
    current: {
      temp:        Math.round(c.temperature_2m),
      feelsLike:   Math.round(c.apparent_temperature),
      condition:   wmoLookup(code, isNight).label,
      emoji,
      humidity:    c.relativehumidity_2m,
      windSpeed:   Math.round(c.windspeed_10m),
      windDir,
      precipChance: c.precipitation_probability ?? 0,
      isNight,
    },
    today: {
      high: Math.round(d.daily.temperature_2m_max[0]),
      low:  Math.round(d.daily.temperature_2m_min[0]),
    },
    daily,
    hourly,
    units:     { temp: tUnit, wind: wUnit },
    updatedAt: Date.now(),
    source:    'Open-Meteo',
  };
}

function _degreesToArrow(deg) {
  if (deg == null) return '';
  const dirs = ['N','NE','E','SE','S','SW','W','NW'];
  return dirs[Math.round(deg / 45) % 8];
}

// --- Render ---

function renderLocation(loc) {
  const name = [loc.city, loc.region].filter(Boolean).join(', ');
  document.getElementById('location-name').textContent = name || 'Unknown';
}

function renderWeather(weather, prefs) {
  const { current, today, daily, hourly, units } = weather;

  // Current
  document.getElementById('current-emoji').textContent     = current.emoji;
  document.getElementById('current-temp').textContent      = `${current.temp}${units.temp}`;
  document.getElementById('current-condition').textContent = current.condition;

  const feelsEl   = document.getElementById('current-feels');
  const precipEl  = document.getElementById('current-precip');
  const windEl    = document.getElementById('current-wind');
  const humidEl   = document.getElementById('current-humidity');
  const isMinimal = prefs.view === 'minimal';

  feelsEl.textContent = `Feels ${current.feelsLike}${units.temp}`;
  feelsEl.classList.toggle('hidden', isMinimal || !prefs.show.feelsLike);

  precipEl.textContent = `💧 ${current.precipChance}%`;
  precipEl.classList.toggle('hidden', isMinimal || !prefs.show.precipChance);

  const windText = current.windDir
    ? `${current.windDir} ${current.windSpeed} ${units.wind}`
    : `${current.windSpeed} ${units.wind}`;
  windEl.textContent = `💨 ${windText}`;
  windEl.classList.toggle('hidden', isMinimal || !prefs.show.wind);

  humidEl.textContent = `💦 ${current.humidity}%`;
  humidEl.classList.toggle('hidden', isMinimal || !prefs.show.humidity || current.humidity == null);

  // High / low
  const hiloEl = document.querySelector('.hilo');
  hiloEl.classList.toggle('hidden', isMinimal);
  document.getElementById('today-high').textContent = today.high;
  document.getElementById('today-low').textContent  = today.low;

  // Hourly section
  const showHourly = !isMinimal && (prefs.view === 'hourly' || prefs.view === 'full');
  const hourlySection = document.getElementById('hourly-section');
  hourlySection.classList.toggle('hidden', !showHourly);
  if (showHourly) {
    document.getElementById('hourly').innerHTML = hourly.map(h =>
      `<div class="hour-item" role="listitem">
        <div class="hour-label">${h.label}</div>
        <div class="hour-emoji">${h.emoji}</div>
        <div class="hour-temp">${h.temp}°</div>
        <div class="hour-precip">${h.precipChance > 0 ? `💧${h.precipChance}%` : ''}</div>
      </div>`
    ).join('');
  }

  // Daily section
  const showDaily = !isMinimal && (prefs.view === 'extended' || prefs.view === 'full');
  const dailySection = document.getElementById('daily-section');
  dailySection.classList.toggle('hidden', !showDaily);
  if (showDaily) {
    document.getElementById('daily').innerHTML = daily.map(d =>
      `<div class="day-row" role="listitem">
        <span class="day-label">${d.label}</span>
        <span class="day-emoji">${d.emoji}</span>
        <span class="day-temps">↑${d.high}° ↓${d.low}°</span>
        <span class="day-precip">${d.precipChance > 0 ? `💧${d.precipChance}%` : ''}</span>
      </div>`
    ).join('');
  }

  // Footer
  const mins = Math.round((Date.now() - weather.updatedAt) / 60000);
  document.getElementById('updated-at').textContent  = mins < 1 ? 'Just updated' : `Updated ${mins}m ago`;
  document.getElementById('data-source').textContent = weather.source;

  // Show weather panel
  document.getElementById('loading').classList.add('hidden');
  document.getElementById('weather').classList.remove('hidden');
  document.getElementById('error').classList.add('hidden');
}

function renderError() {
  document.getElementById('loading').classList.add('hidden');
  document.getElementById('weather').classList.add('hidden');
  document.getElementById('error').classList.remove('hidden');
}

// --- Theme ---

function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === 'auto') {
    root.removeAttribute('data-theme');
  } else {
    root.setAttribute('data-theme', theme);
  }
  const btn = document.getElementById('theme-btn');
  btn.textContent = theme === 'light' ? '🌙' : theme === 'dark' ? '☀️' : '🌗';
  btn.title = `Theme: ${theme}`;
}

// --- Settings ---

function applySettingsUI(prefs) {
  document.querySelectorAll('.toggle-btn').forEach(btn => {
    btn.classList.toggle('active', prefs[btn.dataset.pref] === btn.dataset.val);
  });
  document.querySelectorAll('[data-show]').forEach(cb => {
    cb.checked = !!(prefs.show[cb.dataset.show]);
  });
}

function initSettings(prefs) {
  applySettingsUI(prefs);

  const overlay = document.getElementById('settings-overlay');

  const openSettings  = () => overlay.classList.remove('hidden');
  const closeSettings = () => overlay.classList.add('hidden');

  document.getElementById('settings-btn').addEventListener('click', openSettings);
  document.getElementById('location-btn').addEventListener('click', () => {
    openSettings();
    setTimeout(() => document.getElementById('location-input').focus(), 100);
  });
  document.getElementById('settings-close').addEventListener('click', closeSettings);
  overlay.addEventListener('click', e => { if (e.target === overlay) closeSettings(); });

  // Toggle buttons (units / theme / view)
  document.querySelectorAll('.toggle-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.pref;
      const val = btn.dataset.val;
      const updated = savePrefs({ [key]: val });
      applySettingsUI(updated);
      if (key === 'theme') applyTheme(val);
      if ((key === 'view' || key === 'units') && window._lastWeather) {
        if (key === 'units') {
          // Re-fetch to get correct units from API
          const loc = loadLocation();
          if (loc) _loadAndRender(loc, updated);
        } else {
          renderWeather(window._lastWeather, updated);
        }
      }
    });
  });

  // Show/hide checkboxes
  document.querySelectorAll('[data-show]').forEach(cb => {
    cb.addEventListener('change', () => {
      const updated = savePrefs({ show: { [cb.dataset.show]: cb.checked } });
      if (window._lastWeather) renderWeather(window._lastWeather, updated);
    });
  });

  // Theme cycle button
  document.getElementById('theme-btn').addEventListener('click', () => {
    const cur = loadPrefs().theme;
    const next = cur === 'auto' ? 'dark' : cur === 'dark' ? 'light' : 'auto';
    const updated = savePrefs({ theme: next });
    applySettingsUI(updated);
    applyTheme(next);
  });

  // Location search
  const doSearch = async () => {
    const input  = document.getElementById('location-input');
    const status = document.getElementById('settings-status');
    const query  = input.value.trim();
    if (!query) return;

    status.className = 'settings-status';
    status.textContent = 'Searching…';
    try {
      const loc = await searchLocation(query);
      saveLocation(loc);
      // Clear cached NWS grid (if we ever add NWS, it would be stale)
      renderLocation(loc);
      closeSettings();
      input.value = '';
      status.textContent = '';
      await _loadAndRender(loc, loadPrefs());
    } catch {
      status.className = 'settings-status error';
      status.textContent = 'Location not found. Try a city name.';
    }
  };

  document.getElementById('location-search').addEventListener('click', doSearch);
  document.getElementById('location-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') doSearch();
  });

  // Retry button
  document.getElementById('retry-btn').addEventListener('click', () => _init());
}

// --- Core flow ---

async function _loadAndRender(loc, prefs) {
  document.getElementById('loading').classList.remove('hidden');
  document.getElementById('weather').classList.add('hidden');
  document.getElementById('error').classList.add('hidden');

  try {
    const weather = await fetchWeather(loc.lat, loc.lon, prefs);
    window._lastWeather = weather;
    renderWeather(weather, prefs);
  } catch (e) {
    console.error('Weather fetch failed:', e);
    renderError();
  }
}

async function _init() {
  const prefs = loadPrefs();
  applyTheme(prefs.theme);
  initSettings(prefs);

  let loc;
  try {
    loc = await resolveLocation();
  } catch {
    loc = { ...DEFAULT_LOC, source: 'default' };
  }

  renderLocation(loc);
  await _loadAndRender(loc, prefs);
}

// --- PWA ---
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// --- Go ---
_init();
