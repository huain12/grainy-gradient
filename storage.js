/* Grainy Gradients — storage.js
 * LocalStorage management with safe try/catch fallbacks (private mode /
 * disabled storage must never crash the app).
 * Keys: 'ggp-favorites' (saved configs), 'ggp-theme' (dark/light).
 */
(function () {
  'use strict';

  var FAVORITES_KEY = 'ggp-favorites';
  var THEME_KEY = 'ggp-theme';

  function safeGet(key) {
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  }

  function safeSet(key, value) {
    try { window.localStorage.setItem(key, value); return true; } catch (e) { return false; }
  }

  function safeRemove(key) {
    try { window.localStorage.removeItem(key); return true; } catch (e) { return false; }
  }

  function getJSON(key, fallback) {
    var raw = safeGet(key);
    if (raw === null || raw === undefined) return fallback;
    try {
      var parsed = JSON.parse(raw);
      return parsed === null || parsed === undefined ? fallback : parsed;
    } catch (e) {
      return fallback;
    }
  }

  function setJSON(key, value) {
    return safeSet(key, JSON.stringify(value));
  }

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function makeId(prefix) {
    return prefix + '-' + Date.now().toString(36) + '-' +
      Math.floor(Math.random() * 1296 * 1296).toString(36);
  }

  /* ---------- favorites ---------- */

  function getFavorites() {
    var list = getJSON(FAVORITES_KEY, []);
    return Array.isArray(list) ? list : [];
  }

  function saveFavorite(name, config) {
    var list = getFavorites();
    var fav = {
      id: makeId('fav'),
      name: String(name || 'Untitled').slice(0, 60),
      config: deepClone(config),
      created: Date.now()
    };
    list.push(fav);
    setJSON(FAVORITES_KEY, list);
    return fav;
  }

  function deleteFavorite(id) {
    var list = getFavorites().filter(function (f) { return f.id !== id; });
    setJSON(FAVORITES_KEY, list);
    return list;
  }

  function renameFavorite(id, newName) {
    var list = getFavorites();
    var found = null;
    list.forEach(function (f) {
      if (f.id === id) { f.name = String(newName || 'Untitled').slice(0, 60); found = f; }
    });
    if (found) setJSON(FAVORITES_KEY, list);
    return found;
  }

  function updateFavorite(id, config) {
    var list = getFavorites();
    var found = null;
    list.forEach(function (f) {
      if (f.id === id) { f.config = deepClone(config); found = f; }
    });
    if (found) setJSON(FAVORITES_KEY, list);
    return found;
  }

  /* ---------- theme ---------- */

  function getTheme() {
    var t = safeGet(THEME_KEY);
    return (t === 'light' || t === 'dark') ? t : 'dark';
  }

  function setTheme(theme) {
    var t = theme === 'light' ? 'light' : 'dark';
    safeSet(THEME_KEY, t);
    return t;
  }

  window.GrainyStorage = {
    get: safeGet,
    set: safeSet,
    remove: safeRemove,
    getJSON: getJSON,
    setJSON: setJSON,
    getFavorites: getFavorites,
    saveFavorite: saveFavorite,
    deleteFavorite: deleteFavorite,
    renameFavorite: renameFavorite,
    updateFavorite: updateFavorite,
    getTheme: getTheme,
    setTheme: setTheme,
    FAVORITES_KEY: FAVORITES_KEY,
    THEME_KEY: THEME_KEY
  };
})();
