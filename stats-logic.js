'use strict';
/*
 * Calculs des statistiques (sans rien d'affichage).
 * Format des données, identique à celui de l'app iPhone :
 *   { days: { "2026-12-13": { seconds: { idMorceau: 123.4 }, plays: { idMorceau: 2 } } },
 *     info: { idMorceau: { title, artist, album } } }
 */
(function (root) {
  const pad = (n) => String(n).padStart(2, '0');

  function dayKey(date) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  /** Texte comparable : sans accents, en minuscules, espaces normalisés. */
  function normalize(text) {
    return String(text ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** Clé commune à un même morceau sur plusieurs appareils (artiste + titre). */
  function trackKey(info) {
    return normalize(info.artist) + '|' + normalize(info.title);
  }

  function sumValues(object) {
    let total = 0;
    for (const value of Object.values(object || {})) total += value;
    return total;
  }

  function recentKeys(count, now = new Date()) {
    const keys = [];
    for (let offset = count - 1; offset >= 0; offset--) {
      const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
      keys.push({ date, key: dayKey(date) });
    }
    return keys;
  }

  function selectDays(data, period, year, now) {
    const days = (data && data.days) || {};
    if (period === 'week') return recentKeys(7, now).map((k) => days[k.key]).filter(Boolean);
    if (period === 'month') return recentKeys(30, now).map((k) => days[k.key]).filter(Boolean);
    if (period === 'year') {
      const prefix = `${year}-`;
      return Object.keys(days).filter((k) => k.startsWith(prefix)).map((k) => days[k]);
    }
    return Object.values(days);
  }

  /** Totaux et classements pour une période : 'week', 'month', 'year' (avec `year`) ou 'all'. */
  function summarize(data, period, year, now = new Date()) {
    const secondsBy = {};
    const playsBy = {};
    for (const day of selectDays(data, period, year, now)) {
      for (const [id, value] of Object.entries(day.seconds || {})) secondsBy[id] = (secondsBy[id] || 0) + value;
      for (const [id, value] of Object.entries(day.plays || {})) playsBy[id] = (playsBy[id] || 0) + value;
    }
    const ids = new Set([...Object.keys(secondsBy), ...Object.keys(playsBy)]);
    const info = (data && data.info) || {};
    const artists = {};
    const albums = {};
    const tracks = [];

    for (const id of ids) {
      const meta = info[id];
      const artist = (meta && meta.artist) || 'Artiste inconnu';
      const album = (meta && meta.album) || 'Album inconnu';
      const seconds = secondsBy[id] || 0;
      const plays = playsBy[id] || 0;
      tracks.push({ id, title: (meta && meta.title) || id, subtitle: artist, seconds, plays });
      if (!artists[artist]) artists[artist] = { id: artist, title: artist, subtitle: '', seconds: 0, plays: 0 };
      artists[artist].seconds += seconds;
      artists[artist].plays += plays;
      if (!albums[album]) albums[album] = { id: album, title: album, subtitle: artist, seconds: 0, plays: 0 };
      albums[album].seconds += seconds;
      albums[album].plays += plays;
    }

    const rank = (list) => list.sort((a, b) => b.seconds - a.seconds);
    return {
      totalSeconds: sumValues(secondsBy),
      totalPlays: sumValues(playsBy),
      distinct: ids.size,
      tracks: rank(tracks),
      artists: rank(Object.values(artists)),
      albums: rank(Object.values(albums)),
    };
  }

  function dailyPoints(data, count, now = new Date()) {
    const days = (data && data.days) || {};
    return recentKeys(count, now).map((k) => ({
      date: k.date,
      seconds: days[k.key] ? sumValues(days[k.key].seconds) : 0,
    }));
  }

  function monthlyPoints(data, year) {
    const seconds = new Array(12).fill(0);
    const prefix = `${year}-`;
    for (const [key, day] of Object.entries((data && data.days) || {})) {
      if (!key.startsWith(prefix)) continue;
      const month = parseInt(key.slice(5, 7), 10);
      if (month >= 1 && month <= 12) seconds[month - 1] += sumValues(day.seconds);
    }
    return seconds.map((value, index) => ({ date: new Date(year, index, 1), seconds: value }));
  }

  function yearTotals(data) {
    const seconds = {};
    const plays = {};
    for (const [key, day] of Object.entries((data && data.days) || {})) {
      const year = parseInt(key.slice(0, 4), 10);
      if (Number.isNaN(year)) continue;
      seconds[year] = (seconds[year] || 0) + sumValues(day.seconds);
      plays[year] = (plays[year] || 0) + sumValues(day.plays);
    }
    return Object.keys(seconds)
      .map(Number)
      .sort((a, b) => b - a)
      .map((year) => ({ year, seconds: seconds[year], plays: plays[year] || 0 }));
  }

  function availableYears(data, now = new Date()) {
    const years = new Set(yearTotals(data).map((t) => t.year));
    years.add(now.getFullYear());
    return [...years].sort((a, b) => b - a);
  }

  /** Fusionne les stats de plusieurs appareils : un même morceau (artiste + titre) est regroupé. */
  function mergeStats(list) {
    const out = { days: {}, info: {} };
    for (const data of list) {
      if (!data) continue;
      const keyOf = {};
      for (const [id, meta] of Object.entries(data.info || {})) {
        const key = trackKey(meta);
        keyOf[id] = key;
        if (!out.info[key]) out.info[key] = { title: meta.title, artist: meta.artist, album: meta.album };
      }
      for (const [dayName, day] of Object.entries(data.days || {})) {
        if (!out.days[dayName]) out.days[dayName] = { seconds: {}, plays: {} };
        const target = out.days[dayName];
        for (const [id, value] of Object.entries(day.seconds || {})) {
          const key = keyOf[id] || id;
          target.seconds[key] = (target.seconds[key] || 0) + value;
        }
        for (const [id, value] of Object.entries(day.plays || {})) {
          const key = keyOf[id] || id;
          target.plays[key] = (target.plays[key] || 0) + value;
        }
      }
    }
    return out;
  }

  const api = { dayKey, normalize, trackKey, recentKeys, summarize, dailyPoints, monthlyPoints, yearTotals, availableYears, mergeStats };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.StatsLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
