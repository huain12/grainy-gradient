/* Grainy Gradients — generator.js
 * Pure-Canvas gradient + grain renderer.
 * Shared render function used by the live preview AND by exports,
 * so an export is always rendered independently at its final resolution.
 * No dependencies. Works from file:// and http://.
 */
(function () {
  'use strict';

  /* ---------- helpers ---------- */

  function hexToRgb(hex) {
    var h = String(hex == null ? '#000000' : hex).replace('#', '');
    if (!/^[0-9a-fA-F]{6}$/.test(h)) h = '000000';
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16)
    };
  }

  /* Seeded PRNG (mulberry32) — the same seed always reproduces the same texture. */
  function mulberry32(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function clamp(v, lo, hi) {
    v = Number(v);
    if (isNaN(v)) return lo;
    return Math.min(hi, Math.max(lo, v));
  }

  function sortedColors(config) {
    var cols = (config && config.colors) ? config.colors.slice() : [];
    cols.sort(function (a, b) { return a.pos - b.pos; });
    return cols;
  }

  function addStops(grad, config) {
    var cols = sortedColors(config);
    if (cols.length === 0) { grad.addColorStop(0, '#000000'); grad.addColorStop(1, '#ffffff'); return; }
    if (cols.length === 1) { grad.addColorStop(0, cols[0].hex); grad.addColorStop(1, cols[0].hex); return; }
    cols.forEach(function (c) {
      grad.addColorStop(clamp(c.pos, 0, 100) / 100, c.hex);
    });
  }

  /* ---------- gradient types ---------- */

  /* LINEAR — angle in degrees, CSS convention: 0deg = to top, 90deg = to right. */
  function renderLinear(ctx, w, h, config) {
    var angle = ((config.angle || 0) % 360) * Math.PI / 180;
    var cx = w / 2, cy = h / 2;
    var diag = Math.sqrt(w * w + h * h) / 2;
    var dx = Math.sin(angle), dy = -Math.cos(angle);
    var g = ctx.createLinearGradient(cx - dx * diag, cy - dy * diag, cx + dx * diag, cy + dy * diag);
    addStops(g, config);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  /* RADIAL — center cx/cy (%), outer radius (%), spread controls how far the
   * gradient reaches inward (100 = full radial from center, 0 = thin outer ring). */
  function renderRadial(ctx, w, h, config) {
    var r = config.radial || { cx: 50, cy: 50, radius: 75, spread: 100 };
    var cx = w * clamp(r.cx, 0, 100) / 100;
    var cy = h * clamp(r.cy, 0, 100) / 100;
    var R = (clamp(r.radius, 5, 200) / 100) * Math.sqrt(w * w + h * h) / 2;
    var inner = R * (1 - clamp(r.spread, 0, 100) / 100);
    var g = ctx.createRadialGradient(cx, cy, Math.max(0, inner), cx, cy, Math.max(1, R));
    addStops(g, config);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  /* MULTI-COLOR — conic gradient: colors sweep around the centre, so it is
   * visibly different from a linear gradient with the same stops. */
  function renderMulti(ctx, w, h, config) {
    var angle = ((config.angle || 0) % 360) * Math.PI / 180;
    var g;
    if (typeof ctx.createConicGradient === 'function') {
      g = ctx.createConicGradient(angle, w / 2, h / 2);
    } else {
      /* Fallback for very old browsers: fall back to a linear gradient. */
      renderLinear(ctx, w, h, config);
      return;
    }
    addStops(g, config);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  /* MESH — genuine mesh renderer. Each point is a colour source; every pixel
   * is the gaussian-falloff-weighted average of all points (ImageData).
   * This is NOT a renamed radial gradient. */
  function meshPoints(config) {
    var pts = (config.mesh && config.mesh.points && config.mesh.points.length >= 2)
      ? config.mesh.points
      : null;
    if (pts) return pts;
    var cols = config.colors || [];
    if (cols.length === 0) return [{ hex: '#000000', x: 25, y: 25 }, { hex: '#ffffff', x: 75, y: 75 }];
    return cols.map(function (c, i, arr) {
      return {
        hex: c.hex,
        x: arr.length === 1 ? 50 : 15 + (70 * i) / (arr.length - 1),
        y: 30 + ((i * 37) % 40)
      };
    });
  }

  function renderMeshSync(ctx, w, h, config, onProgress) {
    var pts = meshPoints(config);
    var n = pts.length;
    var soft = (config.mesh && typeof config.mesh.softness === 'number') ? config.mesh.softness : 60;
    var sigma = Math.max(8, (clamp(soft, 0, 100) / 100) * Math.max(w, h) * 0.45);
    var inv2s2 = 1 / (2 * sigma * sigma);
    var cols = pts.map(function (p) { return hexToRgb(p.hex); });
    var px = pts.map(function (p) { return clamp(p.x, 0, 100) / 100 * w; });
    var py = pts.map(function (p) { return clamp(p.y, 0, 100) / 100 * h; });

    var img = ctx.createImageData(w, h);
    var data = img.data;
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var sw = 0, sr = 0, sg = 0, sb = 0;
        var minD2 = Infinity, nearest = 0;
        for (var i = 0; i < n; i++) {
          var dx = x - px[i], dy = y - py[i];
          var d2 = dx * dx + dy * dy;
          if (d2 < minD2) { minD2 = d2; nearest = i; }
          var wt = Math.exp(-d2 * inv2s2);
          sw += wt;
          sr += wt * cols[i].r;
          sg += wt * cols[i].g;
          sb += wt * cols[i].b;
        }
        var idx = (y * w + x) * 4;
        if (sw < 1e-6) {
          data[idx] = cols[nearest].r;
          data[idx + 1] = cols[nearest].g;
          data[idx + 2] = cols[nearest].b;
        } else {
          data[idx] = sr / sw;
          data[idx + 1] = sg / sw;
          data[idx + 2] = sb / sw;
        }
        data[idx + 3] = 255;
      }
      if (onProgress && (y % 64 === 0)) onProgress(y / h);
    }
    ctx.putImageData(img, 0, 0);
  }

  /* Chunked async mesh render — yields to the browser so progress text can
   * paint during large (e.g. 4K) exports. */
  function renderMeshAsync(ctx, w, h, config, onProgress) {
    return new Promise(function (resolve) {
      var pts = meshPoints(config);
      var n = pts.length;
      var soft = (config.mesh && typeof config.mesh.softness === 'number') ? config.mesh.softness : 60;
      var sigma = Math.max(8, (clamp(soft, 0, 100) / 100) * Math.max(w, h) * 0.45);
      var inv2s2 = 1 / (2 * sigma * sigma);
      var cols = pts.map(function (p) { return hexToRgb(p.hex); });
      var px = pts.map(function (p) { return clamp(p.x, 0, 100) / 100 * w; });
      var py = pts.map(function (p) { return clamp(p.y, 0, 100) / 100 * h; });
      var img = ctx.createImageData(w, h);
      var data = img.data;
      var y = 0;
      var CHUNK = 48;
      function step() {
        var end = Math.min(h, y + CHUNK);
        for (; y < end; y++) {
          for (var x = 0; x < w; x++) {
            var sw = 0, sr = 0, sg = 0, sb = 0;
            var minD2 = Infinity, nearest = 0;
            for (var i = 0; i < n; i++) {
              var dx = x - px[i], dy = y - py[i];
              var d2 = dx * dx + dy * dy;
              if (d2 < minD2) { minD2 = d2; nearest = i; }
              var wt = Math.exp(-d2 * inv2s2);
              sw += wt;
              sr += wt * cols[i].r;
              sg += wt * cols[i].g;
              sb += wt * cols[i].b;
            }
            var idx = (y * w + x) * 4;
            if (sw < 1e-6) {
              data[idx] = cols[nearest].r;
              data[idx + 1] = cols[nearest].g;
              data[idx + 2] = cols[nearest].b;
            } else {
              data[idx] = sr / sw;
              data[idx + 1] = sg / sw;
              data[idx + 2] = sb / sw;
            }
            data[idx + 3] = 255;
          }
        }
        if (onProgress) onProgress(y / h);
        if (y < h) {
          setTimeout(step, 0);
        } else {
          ctx.putImageData(img, 0, 0);
          resolve();
        }
      }
      step();
    });
  }

  /* ---------- grain / noise ---------- */

  /* Real procedural noise: a seeded grid of random values (mulberry32),
   * expanded to full resolution in blocks of `scale` px. `density` is the
   * coverage — uncovered cells stay neutral grey (no visible grain there).
   * Composited with 'overlay' so mid-grey leaves the gradient untouched. */
  function applyGrain(ctx, w, h, grain) {
    if (!grain || !grain.enabled) return;
    var intensity = clamp(grain.intensity, 0, 100) / 100;
    var opacity = clamp(grain.opacity, 0, 100) / 100;
    var density = clamp(grain.density, 0, 100) / 100;
    var scale = Math.max(1, Math.min(100, Math.round(grain.scale || 1)));
    if (intensity <= 0 || opacity <= 0) return;

    var gw = Math.ceil(w / scale), gh = Math.ceil(h / scale);
    var rand = mulberry32(grain.seed == null ? 1 : grain.seed);
    var grid = new Float32Array(gw * gh);
    for (var i = 0; i < grid.length; i++) {
      grid[i] = rand() < density ? rand() : 0.5;
    }

    var img = ctx.createImageData(w, h);
    var data = img.data;
    var amp = intensity * 127;
    for (var y = 0; y < h; y++) {
      var gy = (y / scale) | 0;
      if (gy >= gh) gy = gh - 1;
      var rowBase = gy * gw;
      for (var x = 0; x < w; x++) {
        var gx = (x / scale) | 0;
        if (gx >= gw) gx = gw - 1;
        var v = grid[rowBase + gx];
        var gval = 128 + (v - 0.5) * 2 * amp;
        var idx = (y * w + x) * 4;
        data[idx] = gval;
        data[idx + 1] = gval;
        data[idx + 2] = gval;
        data[idx + 3] = 255;
      }
    }

    var tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    tmp.getContext('2d').putImageData(img, 0, 0);
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.globalCompositeOperation = 'overlay';
    ctx.drawImage(tmp, 0, 0);
    ctx.restore();
  }

  /* ---------- public API ---------- */

  /* Shared render function: renderGradient(ctx, width, height, config, grainSeed)
   * — used by the preview and by every export at its final resolution. */
  function renderGradient(ctx, w, h, config) {
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    ctx.clearRect(0, 0, w, h);
    /* Opaque base so no transparent gaps can appear. */
    var cols = sortedColors(config);
    if (cols.length) {
      ctx.fillStyle = cols[0].hex;
      ctx.fillRect(0, 0, w, h);
    }
    switch (config.type) {
      case 'radial': renderRadial(ctx, w, h, config); break;
      case 'mesh': renderMeshSync(ctx, w, h, config); break;
      case 'multi': renderMulti(ctx, w, h, config); break;
      case 'linear':
      default: renderLinear(ctx, w, h, config); break;
    }
    applyGrain(ctx, w, h, config.grain);
  }

  /* Async version — same output, but mesh renders in chunks so the UI can
   * show progress during big exports. onProgress receives 0..1. */
  function renderGradientAsync(ctx, w, h, config, onProgress) {
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    ctx.clearRect(0, 0, w, h);
    var cols = sortedColors(config);
    if (cols.length) {
      ctx.fillStyle = cols[0].hex;
      ctx.fillRect(0, 0, w, h);
    }
    if (config.type === 'mesh') {
      return renderMeshAsync(ctx, w, h, config, onProgress).then(function () {
        applyGrain(ctx, w, h, config.grain);
      });
    }
    switch (config.type) {
      case 'radial': renderRadial(ctx, w, h, config); break;
      case 'multi': renderMulti(ctx, w, h, config); break;
      case 'linear':
      default: renderLinear(ctx, w, h, config); break;
    }
    applyGrain(ctx, w, h, config.grain);
    return Promise.resolve();
  }

  window.GrainyGenerator = {
    render: renderGradient,
    renderAsync: renderGradientAsync,
    hexToRgb: hexToRgb,
    mulberry32: mulberry32
  };
})();
