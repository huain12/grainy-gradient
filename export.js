/* Grainy Gradients — export.js
 * PNG / JPG export at any resolution (including 4K), rendered directly at
 * the final resolution on an offscreen canvas — never an upscale of the
 * preview. Also builds the CSS gradient declaration shown in the tool.
 */
(function () {
  'use strict';

  var busy = false;
  var MIN_SIZE = 16;
  var MAX_SIZE = 8192;

  function isBusy() { return busy; }

  function makeFilename(w, h, ext) {
    return 'grainy-gradient-' + w + 'x' + h + '.' + ext;
  }

  function canvasToBlob(canvas, type, quality) {
    return new Promise(function (resolve, reject) {
      try {
        canvas.toBlob(function (blob) {
          if (blob) resolve(blob);
          else reject(new Error('The browser could not encode the image. Try a smaller size.'));
        }, type, quality);
      } catch (e) {
        reject(e);
      }
    });
  }

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    /* Release the object URL shortly after the download starts. */
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  function validateSize(w, h) {
    if (!Number.isInteger(w) || !Number.isInteger(h)) {
      throw new Error('Width and height must be whole numbers.');
    }
    if (w < MIN_SIZE || w > MAX_SIZE || h < MIN_SIZE || h > MAX_SIZE) {
      throw new Error('Width and height must be between ' + MIN_SIZE + ' and ' + MAX_SIZE + ' px.');
    }
  }

  /* opts: { width, height, format: 'png' | 'jpeg', quality (0.5–1, jpeg only),
   *         onProgress: function(progress 0..1, message) }
   * Returns a Promise resolving to the downloaded filename. */
  function exportImage(config, opts) {
    if (busy) {
      return Promise.reject(new Error('An export is already running. Please wait for it to finish.'));
    }
    var w = opts.width, h = opts.height;
    try { validateSize(w, h); } catch (e) { return Promise.reject(e); }
    if (!window.GrainyGenerator || typeof window.GrainyGenerator.renderAsync !== 'function') {
      return Promise.reject(new Error('The gradient renderer failed to load. Please refresh the page.'));
    }
    var format = opts.format === 'jpeg' ? 'jpeg' : 'png';
    var quality = (typeof opts.quality === 'number')
      ? Math.min(1, Math.max(0.1, opts.quality)) : 0.92;
    var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : function () {};

    busy = true;
    var canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    var ctx = canvas.getContext('2d');
    if (!ctx) {
      busy = false;
      return Promise.reject(new Error('Could not create a drawing surface for this size.'));
    }
    onProgress(0.02, 'Rendering…');
    return window.GrainyGenerator.renderAsync(ctx, w, h, config, function (p) {
      onProgress(0.02 + p * 0.8, 'Rendering… ' + Math.round(p * 100) + '%');
    }).then(function () {
      onProgress(0.88, 'Encoding image…');
      var type = format === 'jpeg' ? 'image/jpeg' : 'image/png';
      return canvasToBlob(canvas, type, quality);
    }).then(function (blob) {
      onProgress(0.97, 'Downloading…');
      var ext = format === 'jpeg' ? 'jpg' : 'png';
      var filename = makeFilename(w, h, ext);
      downloadBlob(blob, filename);
      onProgress(1, 'Done — ' + filename);
      return filename;
    }).catch(function (err) {
      throw err;
    }).finally(function () {
      /* Release the temporary canvas. */
      canvas.width = 0;
      canvas.height = 0;
      busy = false;
    });
  }

  /* ---------- CSS generation ---------- */

  function sortedColors(config) {
    var cols = (config && config.colors) ? config.colors.slice() : [];
    cols.sort(function (a, b) { return a.pos - b.pos; });
    return cols;
  }

  /* The pure gradient value, e.g. "linear-gradient(135deg, #fff 0%, #000 100%)".
   * Used for the CSS panel AND for preset/favorite thumbnails. */
  function gradientValue(config) {
    var cols = sortedColors(config);
    if (cols.length === 0) return 'linear-gradient(135deg, #000000 0%, #ffffff 100%)';
    if (cols.length === 1) {
      return 'linear-gradient(135deg, ' + cols[0].hex + ' 0%, ' + cols[0].hex + ' 100%)';
    }
    var stops = cols.map(function (c) {
      return c.hex + ' ' + Math.min(100, Math.max(0, c.pos)) + '%';
    }).join(', ');
    var angle = ((config.angle || 0) % 360 + 360) % 360;

    if (config.type === 'radial') {
      var r = config.radial || { cx: 50, cy: 50, radius: 75, spread: 100 };
      return 'radial-gradient(circle ' + Math.round(r.radius) + '% at ' +
        Math.round(r.cx) + '% ' + Math.round(r.cy) + '%, ' + stops + ')';
    }
    if (config.type === 'multi') {
      var conicStops = cols.map(function (c) {
        return c.hex + ' ' + (Math.min(100, Math.max(0, c.pos)) * 3.6).toFixed(1) + 'deg';
      }).join(', ');
      return 'conic-gradient(from ' + angle + 'deg at 50% 50%, ' + conicStops + ')';
    }
    if (config.type === 'mesh') {
      var pts = (config.mesh && config.mesh.points && config.mesh.points.length)
        ? config.mesh.points
        : cols.map(function (c, i, arr) {
            return { hex: c.hex, x: arr.length === 1 ? 50 : 15 + (70 * i) / (arr.length - 1), y: 50 };
          });
      var layers = pts.map(function (p) {
        return 'radial-gradient(circle at ' + Math.round(p.x) + '% ' + Math.round(p.y) +
          '%, ' + p.hex + ' 0%, transparent 70%)';
      }).join(', ');
      return layers + ', ' + pts[0].hex;
    }
    return 'linear-gradient(' + angle + 'deg, ' + stops + ')';
  }

  /* Full copy-pasteable CSS block. Mesh is honestly labelled an approximation.
   * Grain is an optional SVG feTurbulence data-URI overlay, with a note that
   * CSS cannot exactly reproduce Canvas grain. */
  function buildCSS(config, includeGrain) {
    var lines = [];
    var value = gradientValue(config);
    if (config.type === 'mesh') {
      lines.push('/* Mesh gradient — CSS cannot reproduce a true mesh exactly.');
      lines.push('   The declaration below approximates it with layered radial gradients. */');
    }
    if (includeGrain && config.grain && config.grain.enabled) {
      var g = config.grain;
      var scale = Math.max(1, Math.min(100, Math.round(g.scale || 1)));
      var bf = (0.9 / scale).toFixed(3);
      var op = (Math.max(0, Math.min(100, g.opacity || 0)) / 100).toFixed(2);
      var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300">' +
        '<filter id="n"><feTurbulence type="fractalNoise" baseFrequency="' + bf +
        '" numOctaves="2" stitchTiles="stitch"/>' +
        '<feColorMatrix type="saturate" values="0"/></filter>' +
        '<rect width="100%" height="100%" filter="url(#n)" opacity="' + op + '"/></svg>';
      var uri = 'data:image/svg+xml,' + encodeURIComponent(svg);
      lines.push('/* Grain / noise overlay — an SVG turbulence approximation.');
      lines.push('   CSS cannot exactly reproduce the Canvas grain (seed ' + (g.seed == null ? 1 : g.seed) +
        ', intensity ' + g.intensity + '). */');
      lines.push('background-image: url("' + uri + '"), ' + value + ';');
      lines.push('background-blend-mode: overlay;');
      lines.push('background-size: 300px 300px, cover;');
    } else {
      lines.push('background: ' + value + ';');
    }
    return lines.join('\n');
  }

  window.GrainyExport = {
    exportImage: exportImage,
    isBusy: isBusy,
    makeFilename: makeFilename,
    gradientValue: gradientValue,
    buildCSS: buildCSS,
    MIN_SIZE: MIN_SIZE,
    MAX_SIZE: MAX_SIZE
  };
})();
