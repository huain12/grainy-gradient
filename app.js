/* Grainy Gradients — app.js
 * State, controls, events and init. No innerHTML for user-controlled data —
 * all dynamic DOM is built with createElement / textContent.
 */
(function () {
  'use strict';

  /* ---------- constants ---------- */
  var PREVIEW_W = 960, PREVIEW_H = 540;
  var MAX_COLORS = 8, MIN_COLORS = 2;
  var HEX_RE = /^#?[0-9a-fA-F]{6}$/;
  var PALETTE = ['#6a11cb', '#2575fc', '#00d4ff', '#ff6b6b', '#f9d423', '#00c9a7', '#ff00e5', '#f83600'];

  var DEFAULT_CONFIG = {
    type: 'linear',
    angle: 135,
    colors: [
      { hex: '#6a11cb', pos: 0 },
      { hex: '#2575fc', pos: 50 },
      { hex: '#00d4ff', pos: 100 }
    ],
    radial: { cx: 50, cy: 50, radius: 75, spread: 100 },
    mesh: {
      points: [
        { hex: '#6a11cb', x: 20, y: 25 },
        { hex: '#2575fc', x: 80, y: 30 },
        { hex: '#00d4ff', x: 50, y: 80 }
      ],
      softness: 60
    },
    grain: { enabled: true, intensity: 30, scale: 2, opacity: 55, density: 85, seed: 42 }
  };

  /* ---------- state ---------- */
  var config = deepClone(DEFAULT_CONFIG);
  var undoStack = [];
  var redoStack = [];
  /* JSON of the config as of the last committed point. pushHistory() must
     store the PRE-change state, so undo restores the previous config. */
  var lastSnapshot = null;
  var activePresetId = null;
  var activeCategory = 'All';
  var presetSearch = '';
  var selectedMeshPoint = 0;
  var renderTimer = null;
  var resetArmed = false;
  var resetTimer = null;

  /* ---------- dom helpers ---------- */
  function $(id) { return document.getElementById(id); }
  function deepClone(o) { return JSON.parse(JSON.stringify(o)); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function clampNum(v, lo, hi, fallback) {
    v = Number(v);
    if (isNaN(v)) return fallback;
    return Math.min(hi, Math.max(lo, v));
  }

  /* ---------- status ---------- */
  function setStatus(msg, kind) {
    var s = $('statusArea');
    s.textContent = msg || '';
    s.className = 'status' + (kind ? ' ' + kind : '');
  }

  /* ---------- history (undo / redo) ---------- */
  function configJSON() { return JSON.stringify(config); }

  function pushHistory() {
    /* Store the state BEFORE this change. commit() is always called after
       the mutation, so the current config is the new state, not the old one. */
    var snap = lastSnapshot === null ? configJSON() : lastSnapshot;
    if (snap === configJSON()) return; /* no-op change: nothing to undo */
    if (undoStack.length && undoStack[undoStack.length - 1] === snap) return;
    undoStack.push(snap);
    if (undoStack.length > 100) undoStack.shift();
    redoStack.length = 0;
    lastSnapshot = configJSON();
    updateUndoRedoButtons();
  }

  function applySnapshot(snap) {
    try {
      var parsed = JSON.parse(snap);
      if (!parsed || !Array.isArray(parsed.colors) || parsed.colors.length < 2) return false;
      config = parsed;
      syncMeshPoints();
      syncAll();
      scheduleRender();
      updateCSS();
      return true;
    } catch (e) {
      setStatus('Could not restore that state.', 'error');
      return false;
    }
  }

  function undo() {
    if (!undoStack.length) return;
    redoStack.push(configJSON());
    var snap = undoStack.pop();
    if (applySnapshot(snap)) lastSnapshot = configJSON();
    updateUndoRedoButtons();
  }

  function redo() {
    if (!redoStack.length) return;
    undoStack.push(configJSON());
    var snap = redoStack.pop();
    if (applySnapshot(snap)) lastSnapshot = configJSON();
    updateUndoRedoButtons();
  }

  function updateUndoRedoButtons() {
    $('undoBtn').disabled = undoStack.length === 0;
    $('redoBtn').disabled = redoStack.length === 0;
  }

  /* A committed change: snapshot history, re-render, refresh CSS. */
  function commit() {
    pushHistory();
    scheduleRender();
    /* A fresh change re-enables the CSS panel if it was cleared. */
    delete $('cssOutput').dataset.cleared;
    updateCSS();
  }

  /* ---------- mesh sync ---------- */
  function syncMeshPoints() {
    if (!config.mesh) config.mesh = { points: [], softness: 60 };
    if (!Array.isArray(config.mesh.points)) config.mesh.points = [];
    var cols = config.colors;
    if (config.mesh.points.length !== cols.length) {
      config.mesh.points = cols.map(function (c, i) {
        var old = config.mesh.points[i];
        if (old) return { hex: c.hex, x: old.x, y: old.y };
        return {
          hex: c.hex,
          x: cols.length === 1 ? 50 : Math.round(15 + (70 * i) / (cols.length - 1)),
          y: 30 + ((i * 37) % 40)
        };
      });
    } else {
      config.mesh.points.forEach(function (p, i) { p.hex = cols[i].hex; });
    }
    if (selectedMeshPoint >= config.mesh.points.length) selectedMeshPoint = 0;
  }

  /* ---------- rendering ---------- */
  function renderPreviewNow() {
    var canvas = $('previewCanvas');
    var ctx = canvas.getContext('2d');
    if (!ctx || !window.GrainyGenerator) return;
    try {
      window.GrainyGenerator.render(ctx, PREVIEW_W, PREVIEW_H, config);
    } catch (e) {
      setStatus('Preview failed to render: ' + e.message, 'error');
    }
    var label = config.type.charAt(0).toUpperCase() + config.type.slice(1);
    $('previewConfigLabel').textContent = label + ' · ' + config.colors.length + ' colors' +
      (config.grain.enabled ? ' · grain on' : ' · grain off');
  }

  function scheduleRender() {
    if (renderTimer) clearTimeout(renderTimer);
    renderTimer = setTimeout(renderPreviewNow, 120);
  }

  /* ---------- CSS panel ---------- */
  function updateCSS() {
    if (!$('cssOutput').dataset.cleared) {
      var includeGrain = $('includeGrainCss').checked;
      $('cssOutput').textContent = window.GrainyExport.buildCSS(config, includeGrain);
    }
  }

  /* ---------- color editor ---------- */
  function buildColorEditor() {
    var wrap = $('colorStops');
    while (wrap.firstChild) wrap.removeChild(wrap.firstChild);
    $('colorCountLabel').textContent = config.colors.length + ' colors';
    $('addColorBtn').disabled = config.colors.length >= MAX_COLORS;

    config.colors.forEach(function (stop, i) {
      var row = el('div', 'stop-row');

      var picker = document.createElement('input');
      picker.type = 'color';
      picker.value = stop.hex;
      picker.title = 'Pick color ' + (i + 1);
      picker.setAttribute('aria-label', 'Color picker for stop ' + (i + 1));
      picker.addEventListener('input', function () {
        setStopHex(i, picker.value, hexInput);
        scheduleRender();
      });
      picker.addEventListener('change', commit);
      row.appendChild(picker);

      var hexInput = document.createElement('input');
      hexInput.type = 'text';
      hexInput.className = 'hex-input';
      hexInput.value = stop.hex;
      hexInput.maxLength = 7;
      hexInput.setAttribute('aria-label', 'HEX value for stop ' + (i + 1));
      hexInput.title = 'HEX color, e.g. #6A11CB';
      hexInput.spellcheck = false;
      hexInput.addEventListener('input', function () {
        var v = hexInput.value.trim();
        if (!HEX_RE.test(v)) {
          hexInput.classList.add('invalid');
          hexInput.setAttribute('aria-invalid', 'true');
          $('hexError').textContent = 'Invalid HEX — use 6 hex digits, e.g. #6A11CB.';
          return;
        }
        hexInput.classList.remove('invalid');
        hexInput.removeAttribute('aria-invalid');
        $('hexError').textContent = '';
        var norm = v.charAt(0) === '#' ? v : '#' + v;
        config.colors[i].hex = norm.toLowerCase();
        picker.value = norm;
        if (config.type === 'mesh') syncMeshPoints();
        scheduleRender();
      });
      hexInput.addEventListener('change', function () {
        if (HEX_RE.test(hexInput.value.trim())) commit();
      });
      row.appendChild(hexInput);

      if (config.type === 'mesh') {
        var p = config.mesh.points[i];
        var mp = el('span', 'mesh-pos', p ? ('x ' + Math.round(p.x) + '% · y ' + Math.round(p.y) + '%') : '');
        row.appendChild(mp);
      } else {
        var pos = document.createElement('input');
        pos.type = 'range';
        pos.className = 'pos-range';
        pos.min = '0'; pos.max = '100'; pos.step = '1';
        pos.value = String(stop.pos);
        pos.title = 'Position of stop ' + (i + 1);
        pos.setAttribute('aria-label', 'Position of stop ' + (i + 1) + ' in percent');
        var posLabel = el('span', 'pos-label', stop.pos + '%');
        pos.addEventListener('input', function () {
          config.colors[i].pos = Number(pos.value);
          posLabel.textContent = pos.value + '%';
          scheduleRender();
        });
        pos.addEventListener('change', commit);
        row.appendChild(pos);
        row.appendChild(posLabel);
      }

      var removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'btn btn-sm btn-ghost';
      removeBtn.textContent = '✕';
      removeBtn.title = config.colors.length <= MIN_COLORS
        ? 'At least 2 colors are required'
        : 'Remove color ' + (i + 1);
      removeBtn.setAttribute('aria-label', 'Remove color ' + (i + 1));
      removeBtn.disabled = config.colors.length <= MIN_COLORS;
      removeBtn.addEventListener('click', function () {
        if (config.colors.length <= MIN_COLORS) return;
        config.colors.splice(i, 1);
        syncMeshPoints();
        buildColorEditor();
        buildMeshPointSelect();
        commit();
      });
      row.appendChild(removeBtn);

      wrap.appendChild(row);
    });
  }

  function setStopHex(i, hex, hexInput) {
    config.colors[i].hex = hex.toLowerCase();
    if (hexInput) {
      hexInput.value = hex.toLowerCase();
      hexInput.classList.remove('invalid');
      hexInput.removeAttribute('aria-invalid');
      $('hexError').textContent = '';
    }
    if (config.type === 'mesh') syncMeshPoints();
  }

  function randomHex() {
    var h = '#';
    var chars = '0123456789abcdef';
    for (var i = 0; i < 6; i++) h += chars[Math.floor(Math.random() * 16)];
    return h;
  }

  /* ---------- mode / gradient controls ---------- */
  function setMode(mode) {
    if (config.type === mode) return;
    config.type = mode;
    if (mode === 'mesh') syncMeshPoints();
    syncModeUI();
    buildColorEditor();
    commit();
  }

  function syncModeUI() {
    var tabs = document.querySelectorAll('.mode-tab');
    tabs.forEach(function (t) {
      t.setAttribute('aria-pressed', String(t.dataset.mode === config.type));
    });
    $('angleField').hidden = !(config.type === 'linear' || config.type === 'multi');
    $('radialFields').hidden = config.type !== 'radial';
    $('meshFields').hidden = config.type !== 'mesh';
    $('randomizeMeshBtn').disabled = config.type !== 'mesh';
    $('randomizeMeshBtn').title = config.type === 'mesh'
      ? 'Randomize only the mesh points'
      : 'Available in mesh mode only';
    if (config.type === 'mesh') buildMeshPointSelect();
  }

  function buildMeshPointSelect() {
    syncMeshPoints();
    var sel = $('meshPointSelect');
    while (sel.firstChild) sel.removeChild(sel.firstChild);
    config.mesh.points.forEach(function (p, i) {
      var opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = 'Point ' + (i + 1) + ' — ' + p.hex;
      sel.appendChild(opt);
    });
    sel.value = String(selectedMeshPoint);
    syncMeshPointSliders();
  }

  function syncMeshPointSliders() {
    syncMeshPoints();
    var p = config.mesh.points[selectedMeshPoint];
    if (!p) return;
    $('meshPointX').value = String(Math.round(p.x));
    $('meshPointY').value = String(Math.round(p.y));
    $('meshPointXValue').textContent = Math.round(p.x) + '%';
    $('meshPointYValue').textContent = Math.round(p.y) + '%';
    $('meshSoftness').value = String(config.mesh.softness);
    $('meshSoftnessValue').textContent = String(config.mesh.softness);
  }

  /* ---------- presets ---------- */
  function presetThumbnail(configForThumb) {
    var thumb = el('div', 'preset-thumb');
    if (configForThumb.type === 'mesh') {
      var cv = document.createElement('canvas');
      cv.width = 160; cv.height = 84;
      var ctx = cv.getContext('2d');
      try {
        window.GrainyGenerator.render(ctx, 160, 84, configForThumb);
      } catch (e) {
        cv.style.background = window.GrainyExport.gradientValue(configForThumb);
      }
      thumb.appendChild(cv);
    } else {
      thumb.style.background = window.GrainyExport.gradientValue(configForThumb);
    }
    return thumb;
  }

  function renderPresetGrid() {
    var grid = $('presetGrid');
    while (grid.firstChild) grid.removeChild(grid.firstChild);
    var q = presetSearch.trim().toLowerCase();
    var list = window.GRAINY_PRESETS.filter(function (p) {
      if (activeCategory !== 'All' && p.category !== activeCategory) return false;
      if (q && p.name.toLowerCase().indexOf(q) === -1 &&
          p.category.toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    $('presetCount').textContent = list.length + ' of ' + window.GRAINY_PRESETS.length + ' presets';
    if (!list.length) {
      grid.appendChild(el('p', 'preset-empty', 'No presets match that search. Try a different word or category.'));
      return;
    }
    list.forEach(function (preset) {
      var card = document.createElement('button');
      card.type = 'button';
      card.className = 'preset-card' + (activePresetId === preset.id ? ' active' : '');
      card.title = preset.name + ' (' + preset.category + ') — click to load';
      card.setAttribute('aria-label', 'Load preset ' + preset.name + ', ' + preset.category);
      card.appendChild(presetThumbnail(preset.config));
      card.appendChild(el('span', 'preset-name', preset.name));
      card.appendChild(el('span', 'preset-cat', preset.category + ' · ' + preset.config.type));
      card.addEventListener('click', function () {
        loadPreset(preset);
      });
      grid.appendChild(card);
    });
  }

  function loadPreset(preset) {
    config = deepClone(preset.config);
    activePresetId = preset.id;
    syncMeshPoints();
    syncAll();
    commit();
    setStatus('Loaded preset "' + preset.name + '" (' + preset.category + ').', 'success');
    renderPresetGrid();
  }

  function buildCategoryChips() {
    var wrap = $('presetCategories');
    while (wrap.firstChild) wrap.removeChild(wrap.firstChild);
    var cats = ['All'].concat(window.PRESET_CATEGORIES);
    cats.forEach(function (cat) {
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip';
      chip.textContent = cat;
      chip.setAttribute('aria-pressed', String(activeCategory === cat));
      chip.title = cat === 'All' ? 'Show all presets' : 'Show only ' + cat + ' presets';
      chip.addEventListener('click', function () {
        activeCategory = cat;
        buildCategoryChips();
        renderPresetGrid();
      });
      wrap.appendChild(chip);
    });
  }

  /* ---------- favorites ---------- */
  function renderFavorites() {
    var list = window.GrainyStorage.getFavorites();
    var wrap = $('favoritesList');
    while (wrap.firstChild) wrap.removeChild(wrap.firstChild);
    $('favoritesEmpty').style.display = list.length ? 'none' : '';
    list.forEach(function (fav) {
      var item = el('div', 'fav-item');
      var thumb = presetThumbnail(fav.config);
      thumb.className = 'fav-thumb';
      item.appendChild(thumb);

      var name = el('span', 'fav-name', fav.name);
      name.title = fav.name + ' — click Load to apply';
      item.appendChild(name);

      var actions = el('div', 'fav-actions');

      var loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'btn btn-sm';
      loadBtn.textContent = 'Load';
      loadBtn.title = 'Apply this favorite';
      loadBtn.addEventListener('click', function () {
        config = deepClone(fav.config);
        activePresetId = null;
        syncMeshPoints();
        syncAll();
        commit();
        renderPresetGrid();
        setStatus('Loaded favorite "' + fav.name + '".', 'success');
      });
      actions.appendChild(loadBtn);

      var renameBtn = document.createElement('button');
      renameBtn.type = 'button';
      renameBtn.className = 'btn btn-sm btn-ghost';
      renameBtn.textContent = 'Rename';
      renameBtn.title = 'Rename this favorite';
      renameBtn.addEventListener('click', function () {
        var input = document.createElement('input');
        input.type = 'text';
        input.maxLength = 60;
        input.value = fav.name;
        input.setAttribute('aria-label', 'New name for favorite');
        var save = function () {
          var v = input.value.trim();
          if (v) {
            window.GrainyStorage.renameFavorite(fav.id, v);
            renderFavorites();
            setStatus('Favorite renamed to "' + v + '".', 'success');
          } else {
            renderFavorites();
          }
        };
        input.addEventListener('blur', save);
        input.addEventListener('keydown', function (ev) {
          if (ev.key === 'Enter') { ev.preventDefault(); input.blur(); }
          if (ev.key === 'Escape') { renderFavorites(); }
        });
        while (name.firstChild) name.removeChild(name.firstChild);
        name.appendChild(input);
        input.focus();
        input.select();
      });
      actions.appendChild(renameBtn);

      var delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-sm btn-danger';
      delBtn.textContent = 'Delete';
      delBtn.title = 'Delete this favorite';
      delBtn.addEventListener('click', function () {
        window.GrainyStorage.deleteFavorite(fav.id);
        renderFavorites();
        setStatus('Favorite "' + fav.name + '" deleted.', 'success');
      });
      actions.appendChild(delBtn);

      item.appendChild(actions);
      wrap.appendChild(item);
    });
  }

  /* ---------- export ---------- */
  function setExportBusy(running, message) {
    var btns = document.querySelectorAll('#exportPngBtn, #exportJpgBtn, .export-size');
    btns.forEach(function (b) { b.disabled = running; });
    var prog = $('exportProgress');
    if (running) {
      prog.hidden = false;
      prog.value = 0;
    } else if (!message) {
      prog.hidden = true;
    }
    if (message !== undefined) {
      $('exportStatus').textContent = message;
      $('exportStatus').className = 'status';
    }
  }

  function runExport(w, h, format) {
    if (window.GrainyExport.isBusy()) {
      setExportBusy(false, '');
      $('exportStatus').textContent = 'An export is already running. Please wait for it to finish.';
      $('exportStatus').className = 'status error';
      return;
    }
    setExportBusy(true, 'Rendering…');
    $('exportStatus').className = 'status';
    var quality = parseFloat($('jpgQuality').value) || 0.9;
    window.GrainyExport.exportImage(config, {
      width: w,
      height: h,
      format: format,
      quality: quality,
      onProgress: function (p, msg) {
        $('exportProgress').value = p;
        $('exportStatus').textContent = msg;
      }
    }).then(function (filename) {
      setExportBusy(false);
      $('exportProgress').hidden = true;
      $('exportStatus').textContent = 'Downloaded ' + filename + ' — rendered at full ' + w + ' × ' + h + ' resolution.';
      $('exportStatus').className = 'status success';
    }).catch(function (err) {
      setExportBusy(false);
      $('exportProgress').hidden = true;
      $('exportStatus').textContent = 'Export failed: ' + (err && err.message ? err.message : 'unknown error');
      $('exportStatus').className = 'status error';
    });
  }

  function readCustomSize() {
    var w = parseInt($('customW').value, 10);
    var h = parseInt($('customH').value, 10);
    var err = $('sizeError');
    if (isNaN(w) || isNaN(h) || !Number.isInteger(w) || !Number.isInteger(h)) {
      err.textContent = 'Width and height must be whole numbers.';
      return null;
    }
    if (w < 16 || w > 8192 || h < 16 || h > 8192) {
      err.textContent = 'Width and height must be between 16 and 8192 px.';
      return null;
    }
    err.textContent = '';
    return { w: w, h: h };
  }

  /* ---------- randomize ---------- */
  function randomizeColors() {
    config.colors.forEach(function (c) { c.hex = randomHex(); });
    syncMeshPoints();
    buildColorEditor();
    if (config.type === 'mesh') buildMeshPointSelect();
  }

  function randomizeGrain() {
    config.grain.enabled = true;
    config.grain.intensity = 10 + Math.floor(Math.random() * 71);
    config.grain.scale = 1 + Math.floor(Math.random() * 6);
    config.grain.opacity = 30 + Math.floor(Math.random() * 61);
    config.grain.density = 50 + Math.floor(Math.random() * 51);
    config.grain.seed = Math.floor(Math.random() * 999999999);
    $('grainEnabled').checked = true;
    $('grainControls').style.display = '';
  }

  function randomizeMesh() {
    if (config.type !== 'mesh') return;
    syncMeshPoints();
    config.mesh.points.forEach(function (p) {
      p.hex = randomHex();
      p.x = 5 + Math.floor(Math.random() * 91);
      p.y = 5 + Math.floor(Math.random() * 91);
    });
    config.colors.forEach(function (c, i) { c.hex = config.mesh.points[i].hex; });
    config.mesh.softness = 35 + Math.floor(Math.random() * 61);
    buildColorEditor();
    buildMeshPointSelect();
  }

  function randomizeAll() {
    var types = ['linear', 'radial', 'mesh', 'multi'];
    config.type = types[Math.floor(Math.random() * types.length)];
    config.angle = Math.floor(Math.random() * 360);
    var n = 2 + Math.floor(Math.random() * 4);
    var cols = [];
    for (var i = 0; i < n; i++) {
      cols.push({ hex: randomHex(), pos: n === 1 ? 0 : Math.round((100 * i) / (n - 1)) });
    }
    config.colors = cols;
    config.radial = {
      cx: 20 + Math.floor(Math.random() * 61),
      cy: 20 + Math.floor(Math.random() * 61),
      radius: 50 + Math.floor(Math.random() * 71),
      spread: 60 + Math.floor(Math.random() * 41)
    };
    syncMeshPoints();
    config.mesh.points.forEach(function (p) {
      p.x = 5 + Math.floor(Math.random() * 91);
      p.y = 5 + Math.floor(Math.random() * 91);
    });
    config.mesh.softness = 35 + Math.floor(Math.random() * 61);
    randomizeGrain();
    activePresetId = null;
    syncAll();
    commit();
    renderPresetGrid();
  }

  /* ---------- sync all controls from config ---------- */
  function syncAll() {
    syncModeUI();
    $('angleRange').value = String(config.angle);
    $('angleValue').textContent = config.angle + '°';
    $('radialCx').value = String(config.radial.cx);
    $('radialCxValue').textContent = config.radial.cx + '%';
    $('radialCy').value = String(config.radial.cy);
    $('radialCyValue').textContent = config.radial.cy + '%';
    $('radialRadius').value = String(config.radial.radius);
    $('radialRadiusValue').textContent = config.radial.radius + '%';
    $('radialSpread').value = String(config.radial.spread);
    $('radialSpreadValue').textContent = config.radial.spread + '%';
    $('grainEnabled').checked = !!config.grain.enabled;
    $('grainControls').style.display = config.grain.enabled ? '' : 'none';
    $('grainIntensity').value = String(config.grain.intensity);
    $('grainIntensityValue').textContent = String(config.grain.intensity);
    $('grainScale').value = String(config.grain.scale);
    $('grainScaleValue').textContent = config.grain.scale + ' px';
    $('grainOpacity').value = String(config.grain.opacity);
    $('grainOpacityValue').textContent = config.grain.opacity + '%';
    $('grainDensity').value = String(config.grain.density);
    $('grainDensityValue').textContent = config.grain.density + '%';
    $('grainSeed').value = String(config.grain.seed);
    buildColorEditor();
    if (config.type === 'mesh') buildMeshPointSelect();
    updateUndoRedoButtons();
  }

  /* ---------- theme ---------- */
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    var btn = $('themeToggle');
    btn.textContent = theme === 'dark' ? '☾ Dark' : '☀ Light';
    btn.setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
  }

  /* ---------- events ---------- */
  function bindEvents() {
    /* mode tabs */
    document.querySelectorAll('.mode-tab').forEach(function (tab) {
      tab.addEventListener('click', function () { setMode(tab.dataset.mode); });
    });

    /* angle */
    $('angleRange').addEventListener('input', function () {
      config.angle = Number(this.value);
      $('angleValue').textContent = this.value + '°';
      scheduleRender();
    });
    $('angleRange').addEventListener('change', commit);

    /* radial */
    var radialMap = [
      ['radialCx', 'cx', 'radialCxValue', '%'],
      ['radialCy', 'cy', 'radialCyValue', '%'],
      ['radialRadius', 'radius', 'radialRadiusValue', '%'],
      ['radialSpread', 'spread', 'radialSpreadValue', '%']
    ];
    radialMap.forEach(function (m) {
      var input = $(m[0]);
      input.addEventListener('input', function () {
        config.radial[m[1]] = Number(this.value);
        $(m[2]).textContent = this.value + m[3];
        scheduleRender();
      });
      input.addEventListener('change', commit);
    });

    /* mesh */
    $('meshPointSelect').addEventListener('change', function () {
      selectedMeshPoint = Number(this.value) || 0;
      syncMeshPointSliders();
    });
    $('meshPointX').addEventListener('input', function () {
      syncMeshPoints();
      config.mesh.points[selectedMeshPoint].x = Number(this.value);
      $('meshPointXValue').textContent = this.value + '%';
      scheduleRender();
    });
    $('meshPointX').addEventListener('change', commit);
    $('meshPointY').addEventListener('input', function () {
      syncMeshPoints();
      config.mesh.points[selectedMeshPoint].y = Number(this.value);
      $('meshPointYValue').textContent = this.value + '%';
      scheduleRender();
    });
    $('meshPointY').addEventListener('change', commit);
    $('meshSoftness').addEventListener('input', function () {
      config.mesh.softness = Number(this.value);
      $('meshSoftnessValue').textContent = this.value;
      scheduleRender();
    });
    $('meshSoftness').addEventListener('change', commit);

    /* colors */
    $('addColorBtn').addEventListener('click', function () {
      if (config.colors.length >= MAX_COLORS) return;
      var last = config.colors[config.colors.length - 1];
      var beforeLast = config.colors[config.colors.length - 2] || { pos: 0 };
      config.colors.push({
        hex: PALETTE[config.colors.length % PALETTE.length],
        pos: Math.round((last.pos + beforeLast.pos) / 2) === last.pos
          ? Math.min(100, last.pos + 10)
          : Math.round((last.pos + beforeLast.pos) / 2)
      });
      config.colors.sort(function (a, b) { return a.pos - b.pos; });
      syncMeshPoints();
      buildColorEditor();
      if (config.type === 'mesh') buildMeshPointSelect();
      commit();
    });
    $('resetColorsBtn').addEventListener('click', function () {
      config.colors = deepClone(DEFAULT_CONFIG.colors);
      syncMeshPoints();
      buildColorEditor();
      if (config.type === 'mesh') buildMeshPointSelect();
      commit();
    });

    /* grain */
    $('grainEnabled').addEventListener('change', function () {
      config.grain.enabled = this.checked;
      $('grainControls').style.display = this.checked ? '' : 'none';
      commit();
    });
    var grainMap = [
      ['grainIntensity', 'intensity', 'grainIntensityValue', ''],
      ['grainScale', 'scale', 'grainScaleValue', ' px'],
      ['grainOpacity', 'opacity', 'grainOpacityValue', '%'],
      ['grainDensity', 'density', 'grainDensityValue', '%']
    ];
    grainMap.forEach(function (m) {
      var input = $(m[0]);
      input.addEventListener('input', function () {
        config.grain[m[1]] = Number(this.value);
        $(m[2]).textContent = this.value + m[3];
        scheduleRender();
      });
      input.addEventListener('change', commit);
    });
    $('grainSeed').addEventListener('input', function () {
      var v = parseInt(this.value, 10);
      if (!isNaN(v)) {
        config.grain.seed = clampNum(v, 0, 999999999, 0);
        scheduleRender();
      }
    });
    $('grainSeed').addEventListener('change', function () {
      var v = parseInt(this.value, 10);
      if (isNaN(v)) {
        this.value = String(config.grain.seed);
        setStatus('Seed must be a number.', 'error');
        return;
      }
      config.grain.seed = clampNum(v, 0, 999999999, 0);
      this.value = String(config.grain.seed);
      commit();
    });
    $('randomizeSeedBtn').addEventListener('click', function () {
      config.grain.seed = Math.floor(Math.random() * 999999999);
      $('grainSeed').value = String(config.grain.seed);
      commit();
    });

    /* randomize */
    $('randomizeAllBtn').addEventListener('click', randomizeAll);
    $('randomizeColorsBtn').addEventListener('click', function () {
      randomizeColors();
      commit();
    });
    $('randomizeGrainBtn').addEventListener('click', function () {
      randomizeGrain();
      syncAll();
      commit();
    });
    $('randomizeMeshBtn').addEventListener('click', function () {
      if (config.type !== 'mesh') return;
      randomizeMesh();
      commit();
    });

    /* undo / redo + keyboard */
    $('undoBtn').addEventListener('click', undo);
    $('redoBtn').addEventListener('click', redo);
    document.addEventListener('keydown', function (ev) {
      var tag = (ev.target && ev.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z' && !ev.shiftKey) {
        ev.preventDefault(); undo();
      } else if ((ev.ctrlKey || ev.metaKey) && (ev.key.toLowerCase() === 'y' ||
          (ev.key.toLowerCase() === 'z' && ev.shiftKey))) {
        ev.preventDefault(); redo();
      }
    });

    /* presets */
    $('presetSearch').addEventListener('input', function () {
      presetSearch = this.value;
      renderPresetGrid();
    });
    $('randomPresetBtn').addEventListener('click', function () {
      var list = window.GRAINY_PRESETS;
      var p = list[Math.floor(Math.random() * list.length)];
      loadPreset(p);
    });

    /* favorites */
    $('saveFavBtn').addEventListener('click', function () {
      var name = $('favNameInput').value.trim();
      if (!name) {
        setStatus('Give your favorite a name first.', 'error');
        $('favNameInput').focus();
        return;
      }
      window.GrainyStorage.saveFavorite(name, config);
      $('favNameInput').value = '';
      renderFavorites();
      setStatus('Saved favorite "' + name + '".', 'success');
    });
    $('favNameInput').addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); $('saveFavBtn').click(); }
    });

    /* export */
    $('exportPngBtn').addEventListener('click', function () {
      var size = readCustomSize();
      if (size) runExport(size.w, size.h, 'png');
    });
    $('exportJpgBtn').addEventListener('click', function () {
      var size = readCustomSize();
      if (size) runExport(size.w, size.h, 'jpeg');
    });
    document.querySelectorAll('.export-size').forEach(function (btn) {
      btn.addEventListener('click', function () {
        runExport(Number(btn.dataset.w), Number(btn.dataset.h), 'png');
      });
    });
    document.querySelectorAll('.aspect-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var parts = btn.dataset.ratio.split(':');
        var rw = Number(parts[0]), rh = Number(parts[1]);
        var w = Number($('customW').value) || 1920;
        var h = Math.round((w * rh) / rw);
        if (h < 16) { h = 16; w = Math.round((h * rw) / rh); }
        if (h > 8192) { h = 8192; w = Math.round((h * rw) / rh); }
        if (w > 8192) { w = 8192; h = Math.round((w * rh) / rw); }
        $('customW').value = String(w);
        $('customH').value = String(h);
        $('sizeError').textContent = '';
        setStatus('Custom size set to ' + w + ' × ' + h + ' (' + btn.dataset.ratio + ').', 'success');
      });
    });

    /* css */
    $('includeGrainCss').addEventListener('change', updateCSS);
    $('copyCssBtn').addEventListener('click', function () {
      var css = $('cssOutput').textContent;
      if (!css) {
        $('cssFeedback').textContent = 'Nothing to copy — the CSS panel is empty. Click Reset CSS to regenerate it.';
        return;
      }
      var done = function () {
        $('cssFeedback').textContent = 'CSS copied to clipboard.';
      };
      var fail = function () {
        $('cssFeedback').textContent = 'Copy failed — select the CSS and copy it manually (Ctrl+C).';
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(css).then(done, function () {
          fallbackCopy(css, done, fail);
        });
      } else {
        fallbackCopy(css, done, fail);
      }
    });
    $('resetCssBtn').addEventListener('click', function () {
      /* Clear the panel; the next change regenerates the CSS. */
      $('cssOutput').dataset.cleared = '1';
      $('cssOutput').textContent = '';
      $('cssFeedback').textContent = 'CSS panel cleared. Change any setting to regenerate it.';
    });

    /* theme */
    $('themeToggle').addEventListener('click', function () {
      var current = document.documentElement.getAttribute('data-theme') || 'dark';
      var next = current === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      window.GrainyStorage.setTheme(next);
    });

    /* reset all — two-step confirm, no window.confirm */
    $('resetAllBtn').addEventListener('click', function () {
      var btn = $('resetAllBtn');
      if (!resetArmed) {
        resetArmed = true;
        btn.classList.add('armed');
        btn.textContent = 'Reset? Click again to confirm';
        if (resetTimer) clearTimeout(resetTimer);
        resetTimer = setTimeout(function () {
          resetArmed = false;
          btn.classList.remove('armed');
          btn.textContent = 'Reset All';
        }, 4000);
        return;
      }
      if (resetTimer) clearTimeout(resetTimer);
      resetArmed = false;
      btn.classList.remove('armed');
      btn.textContent = 'Reset All';
      config = deepClone(DEFAULT_CONFIG);
      undoStack.length = 0;
      redoStack.length = 0;
      activePresetId = null;
      syncMeshPoints();
      syncAll();
      commit();
      renderPresetGrid();
      setStatus('Reset to the default gradient.', 'success');
    });
  }

  function fallbackCopy(text, done, fail) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) done(); else fail();
    } catch (e) {
      fail();
    }
  }

  /* ---------- init ---------- */
  function init() {
    if (!window.GRAINY_PRESETS || !window.GrainyGenerator ||
        !window.GrainyStorage || !window.GrainyExport) {
      setStatus('A required script failed to load. Please refresh the page.', 'error');
      return;
    }
    applyTheme(window.GrainyStorage.getTheme());
    bindEvents();
    buildCategoryChips();
    renderPresetGrid();
    renderFavorites();
    syncAll();
    lastSnapshot = configJSON();
    updateCSS();
    renderPreviewNow();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
