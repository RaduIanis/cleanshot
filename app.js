(function () {
  'use strict';

  var $ = function (s) { return document.querySelector(s); };
  var ESC = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); };

  var TYPES = {
    email: { label: 'email', color: '#ffb86b' },
    phone: { label: 'phone', color: '#8fd3ff' },
    iban: { label: 'iban', color: '#c4a4ff' },
    card: { label: 'card', color: '#ff8fab' },
    secret: { label: 'key / token', color: '#ff6b4a' },
    handle: { label: 'handle', color: '#6ee7c8' },
    face: { label: 'face', color: '#f1f36b' },
    manual: { label: 'manual', color: '#cfd2da' }
  };

  var state = {
    img: null, name: '', w: 0, h: 0,
    boxes: [], nextId: 1, style: 'pixel', facesOn: true, busy: false,
    ocrWords: []
  };

  var canvas = $('#stage'), ctx = canvas.getContext('2d');
  var drop = $('#drop');

  // ---------- file input ----------
  function pick() { $('#file').click(); }
  $('#pickBtn').addEventListener('click', function (e) { e.stopPropagation(); pick(); });
  drop.addEventListener('click', pick);
  drop.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
  $('#file').addEventListener('change', function (e) { if (e.target.files && e.target.files[0]) loadFile(e.target.files[0]); e.target.value = ''; });
  ['dragenter', 'dragover'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
  ['dragleave', 'drop'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
  drop.addEventListener('drop', function (e) { var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) loadFile(f); });
  document.addEventListener('paste', function (e) {
    var items = (e.clipboardData && e.clipboardData.items) || [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].type.indexOf('image/') === 0) {
        var f = items[i].getAsFile();
        if (f) { e.preventDefault(); loadFile(f); break; }
      }
    }
  });

  // ---------- loading ----------
  function loadFile(file) {
    if (!file.type || file.type.indexOf('image/') !== 0) { alert('That is not an image. Drop a PNG, JPG or WebP screenshot.'); return; }
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      URL.revokeObjectURL(url);
      startWith(img, file.name || 'screenshot.png');
    };
    img.onerror = function () { URL.revokeObjectURL(url); alert('Could not open that image.'); };
    img.src = url;
  }

  function startWith(img, name) {
    state.img = img; state.name = name;
    state.w = img.naturalWidth; state.h = img.naturalHeight;
    state.boxes = []; state.nextId = 1; state.ocrWords = [];
    $('#intro').style.display = 'none';
    $('#work').classList.add('on');
    $('#fname').textContent = name;
    $('#dims').textContent = state.w + ' × ' + state.h;
    canvas.width = state.w; canvas.height = state.h;
    render();
    setBusy(true, 'Reading the image…', 'looking for words and faces');
    runDetection();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function setBusy(b, lbl, det) {
    state.busy = b;
    $('#scan').classList.toggle('on', b);
    if (lbl) $('#scanLbl').textContent = lbl;
    if (det) $('#scanDet').textContent = det;
    if (!b) $('#scanBar').style.width = '100%';
    updateUI();
  }

  // ---------- detection ----------
  function runDetection() {
    $('#scanBar').style.width = '4%';
    var tasks = [detectText()];
    if (state.facesOn) tasks.push(detectFaces());
    Promise.all(tasks.map(function (p) { return p.catch(function (e) { console.warn('detect error', e); }); }))
      .then(function () { setBusy(false); });
  }

  function addBox(type, val, x, y, w, h) {
    // clamp to image
    x = Math.max(0, Math.floor(x)); y = Math.max(0, Math.floor(y));
    w = Math.min(state.w - x, Math.ceil(w)); h = Math.min(state.h - y, Math.ceil(h));
    if (w < 2 || h < 2) return;
    // merge with near-duplicate of same type (overlap > 60%)
    for (var i = 0; i < state.boxes.length; i++) {
      var b = state.boxes[i];
      if (b.type !== type) continue;
      var ox = Math.max(0, Math.min(b.x + b.w, x + w) - Math.max(b.x, x));
      var oy = Math.max(0, Math.min(b.y + b.h, y + h) - Math.max(b.y, y));
      var inter = ox * oy;
      if (inter > 0.6 * Math.min(b.w * b.h, w * h)) {
        b.x = Math.min(b.x, x); b.y = Math.min(b.y, y);
        b.w = Math.max(b.x + b.w, x + w) - b.x; b.h = Math.max(b.y + b.h, y + h) - b.y;
        return;
      }
    }
    state.boxes.push({ id: state.nextId++, type: type, val: val, x: x, y: y, w: w, h: h, on: true });
  }

  // --- text / OCR ---
  function detectText() {
    if (!window.Tesseract) { console.warn('tesseract not loaded'); return Promise.resolve(); }
    return Tesseract.createWorker({ logger: function (m) {
        if (m.status === 'recognizing text') {
          var p = 10 + Math.round((m.progress || 0) * 70);
          $('#scanBar').style.width = p + '%';
          $('#scanDet').textContent = 'reading text locally';
        }
      } })
      .then(function (worker) {
        return worker.loadLanguage('eng').then(function () { return worker.initialize('eng'); })
          .then(function () { return worker.setParameters({ tessedit_pageseg_mode: '11' }).catch(function () {}); })
          .then(function () { return worker.recognize(canvas); })
          .then(function (res) {
            state.ocrWords = (res.data && res.data.words) || [];
            scanWords(state.ocrWords);
            worker.terminate();
          }, function (e) { worker.terminate(); throw e; });
      });
  }

  // group words into visual lines using bounding boxes
  function groupLines(words) {
    var ws = words.filter(function (w) { return w && w.text && w.text.trim() && w.bbox; })
      .map(function (w) { return { text: w.text.trim(), x: w.bbox.x0, y: w.bbox.y0, r: w.bbox.x1, b: w.bbox.y1, conf: w.confidence }; })
      .sort(function (a, b) { return a.y - b.y || a.x - b.x; });
    var lines = [];
    ws.forEach(function (w) {
      var cy = (w.y + w.b) / 2, hgt = w.b - w.y;
      var line = null;
      for (var i = lines.length - 1; i >= 0; i--) {
        var L = lines[i];
        var lcy = (L.y + L.b) / 2, lh = L.b - L.y;
        if (Math.abs(cy - lcy) <= Math.max(hgt, lh) * 0.6) { line = L; break; }
      }
      if (!line) { line = { words: [], y: w.y, b: w.b }; lines.push(line); }
      line.words.push(w);
      line.y = Math.min(line.y, w.y); line.b = Math.max(line.b, w.b);
    });
    lines.forEach(function (L) { L.words.sort(function (a, b) { return a.x - b.x; }); });
    lines.sort(function (a, b) { return a.y - b.y; });
    return lines;
  }

  var PATTERNS = [
    { type: 'email', re: /[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g },
    { type: 'iban', re: /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g },
    { type: 'secret', re: /\b(?:sk|pk|rk|ghp|gho|ghu|ghs|ghr|glpat|xox[bpoa]|AKIA|ASIA|AIza|eyJ)[A-Za-z0-9_\-\.]{10,}\b/g },
    { type: 'card', re: /\b(?:\d[ \-]?){13,19}\b/g },
    { type: 'phone', re: /(?:\+?\d[\d()\-\. ]{7,17}\d)/g },
    { type: 'handle', re: /(?:^|[^A-Za-z0-9_.@\-])@[A-Za-z0-9_]{3,}/g },
    { type: 'secret', re: /\b[A-Fa-f0-9]{32,}\b/g },
    { type: 'secret', re: /\b[A-Za-z0-9_\-]{36,}\b/g }
  ];

  function luhnDigits(s) {
    var d = s.replace(/\D/g, '');
    if (d.length < 13 || d.length > 19) return false;
    var sum = 0, alt = false;
    for (var i = d.length - 1; i >= 0; i--) {
      var n = +d[i];
      if (alt) { n *= 2; if (n > 9) n -= 9; }
      sum += n; alt = !alt;
    }
    return sum % 10 === 0;
  }

  function scanWords(words) {
    var lines = groupLines(words);
    lines.forEach(function (L) {
      // build line text, map chars to words
      var map = []; // per char -> word index
      var text = '';
      L.words.forEach(function (w, wi) {
        if (wi) { text += ' '; map.push(-1); }
        for (var k = 0; k < w.text.length; k++) { text += w.text[k]; map.push(wi); }
      });
      // collect every candidate first, then drop ones that sit inside a stronger hit
      // (e.g. a phone-looking slice of an IBAN, or @gmail inside an email)
      var PRIORITY = { email: 0, iban: 1, card: 2, secret: 3, handle: 4, phone: 5 };
      var cands = [];
      PATTERNS.forEach(function (P) {
        P.re.lastIndex = 0;
        var m;
        while ((m = P.re.exec(text)) !== null) {
          var val = m[0];
          var s = m.index, e = m.index + val.length - 1;
          if (P.type === 'handle') {
            // pattern may include one leading separator char; trim it
            var at = val.indexOf('@');
            s = s + at; val = val.slice(at); e = m.index + m[0].length - 1;
          }
          if (P.type === 'phone') {
            var digits = val.replace(/\D/g, '');
            if (digits.length < 9 || digits.length > 15) continue;
            if (/^\d{4}[.\-\/]\d{2}[.\-\/]\d{2}$/.test(val.trim())) continue;
            val = val.trim();
            if (val.length < 5) continue;
          }
          if (P.type === 'card' && !luhnDigits(val)) continue;
          if (P.type === 'handle') {
            // must start on a word boundary in the OCR text
            if (s > 0 && /[A-Za-z0-9_.\-]/.test(text[s - 1])) continue;
          }
          cands.push({ type: P.type, val: val, s: s, e: e });
        }
      });
      cands.sort(function (a, b) { return (PRIORITY[a.type] - PRIORITY[b.type]) || (b.val.length - a.val.length); });
      var taken = [];
      cands.forEach(function (c) {
        for (var i = 0; i < taken.length; i++) {
          if (c.s <= taken[i].e && c.e >= taken[i].s) return; // overlaps a stronger hit
        }
        taken.push(c);
        var w1 = null, w2 = null;
        for (var j = c.s; j <= c.e; j++) { var wi = map[j]; if (wi >= 0) { if (w1 === null) w1 = wi; w2 = wi; } }
        if (w1 === null) return;
        var a = L.words[w1], b = L.words[w2];
        var padX = Math.max(3, (b.b - a.y) * 0.25);
        addBox(c.type, c.val, a.x - padX, Math.min(a.y, b.y) - padX, (b.r - a.x) + padX * 2, Math.max(a.b, b.b) - Math.min(a.y, b.y) + padX * 2);
      });
    });
    render(); updateUI();
  }

  // --- faces ---
  var faceModelLoaded = false;
  function detectFaces() {
    if (!window.faceapi) return Promise.resolve();
    var MODEL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.14/model';
    var load = faceModelLoaded ? Promise.resolve() : faceapi.nets.tinyFaceDetector.loadFromUri(MODEL).then(function () { faceModelLoaded = true; });
    return load.then(function () {
      $('#scanDet').textContent = 'looking for faces locally';
      $('#scanBar').style.width = '88%';
      var maxSide = 900;
      var sc = Math.min(1, maxSide / Math.max(state.w, state.h));
      var c = document.createElement('canvas');
      c.width = Math.round(state.w * sc); c.height = Math.round(state.h * sc);
      c.getContext('2d').drawImage(state.img, 0, 0, c.width, c.height);
      return faceapi.detectAllFaces(c, new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.35 })).then(function (dets) {
        dets.forEach(function (d) {
          var b = d.box;
          var x = b.x / sc, y = b.y / sc, w = b.width / sc, h = b.height / sc;
          var growX = w * 0.18, growY = h * 0.18;
          addBox('face', 'face', x - growX, y - growY, w + growX * 2, h + growY * 2 + h * 0.08);
        });
        render(); updateUI();
      });
    });
  }

  // ---------- rendering ----------
  function drawPixelate(src, x, y, w, h) {
    var block = Math.max(10, Math.min(28, Math.round(Math.max(w, h) / 11)));
    var tw = Math.max(1, Math.round(w / block)), th = Math.max(1, Math.round(h / block));
    var tmp = document.createElement('canvas'); tmp.width = tw; tmp.height = th;
    var tctx = tmp.getContext('2d');
    tctx.imageSmoothingEnabled = true;
    tctx.drawImage(src, x, y, w, h, 0, 0, tw, th);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tmp, 0, 0, tw, th, x, y, w, h);
    ctx.imageSmoothingEnabled = true;
  }
  function drawBlur(src, x, y, w, h) {
    var r = Math.max(6, Math.round(Math.min(w, h) / 5));
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    ctx.filter = 'blur(' + r + 'px)';
    // draw oversized so blur does not sample transparent outside the region
    ctx.drawImage(src, x - r * 2, y - r * 2, w + r * 4, h + r * 4, x - r * 2, y - r * 2, w + r * 4, h + r * 4);
    ctx.filter = 'none';
    // second pass for heavy obscuring
    var tmp = document.createElement('canvas'); tmp.width = canvas.width; tmp.height = canvas.height;
    var tc = tmp.getContext('2d');
    tc.filter = 'blur(' + Math.round(r * 1.6) + 'px)';
    tc.drawImage(canvas, x - r * 2, y - r * 2, w + r * 4, h + r * 4, x - r * 2, y - r * 2, w + r * 4, h + r * 4);
    ctx.drawImage(tmp, x, y, w, h, x, y, w, h);
    ctx.restore();
  }

  function render() {
    if (!state.img) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(state.img, 0, 0);
    state.boxes.forEach(function (b) {
      if (!b.on) return;
      if (state.style === 'pixel') drawPixelate(state.img, b.x, b.y, b.w, b.h);
      else drawBlur(state.img, b.x, b.y, b.w, b.h);
    });
    // outlines for all boxes (to help the user see them)
    state.boxes.forEach(function (b) {
      var col = TYPES[b.type] ? TYPES[b.type].color : '#fff';
      ctx.save();
      ctx.lineWidth = Math.max(2, Math.round(Math.max(canvas.width, canvas.height) / 700));
      ctx.strokeStyle = b.on ? col : 'rgba(255,255,255,.55)';
      ctx.setLineDash(b.on ? [] : [8, 6]);
      ctx.strokeRect(b.x + 1, b.y + 1, Math.max(1, b.w - 2), Math.max(1, b.h - 2));
      ctx.restore();
    });
    updateUI();
  }

  function updateUI() {
    var active = state.boxes.filter(function (b) { return b.on; }).length;
    var n = state.boxes.length;
    $('#count').textContent = n ? ('Found ' + n + ' secret' + (n === 1 ? '' : 's')) : (state.busy ? 'Looking…' : 'Found nothing');
    var list = $('#list');
    if (!n) {
      list.innerHTML = '<div class="empty">' + (state.busy ? 'Working…' : 'Nothing sensitive jumped out. You can still drag on the image to cover things yourself.') + '</div>';
    } else {
      list.innerHTML = state.boxes.map(function (b) {
        var t = TYPES[b.type] || { label: b.type, color: '#fff' };
        return '<label class="item' + (b.on ? '' : ' off') + '" data-id="' + b.id + '">' +
          '<input type="checkbox" ' + (b.on ? 'checked' : '') + '>' +
          '<div class="col"><div class="which" style="color:' + t.color + '">' + ESC(t.label) + '</div>' +
          '<div class="val">' + ESC(b.val) + '</div></div></label>';
      }).join('');
    }
    var ready = !state.busy && !!state.img;
    $('#downloadBtn').disabled = !ready;
    $('#copyBtn').disabled = !ready;
    $('#allBtn').disabled = !n || !!state.busy;
  }

  // list interactions
  $('#list').addEventListener('change', function (e) {
    if (e.target.type !== 'checkbox') return;
    var lab = e.target.closest('.item'); if (!lab) return;
    var id = +lab.dataset.id;
    var b = state.boxes.filter(function (x) { return x.id === id; })[0];
    if (!b) return;
    b.on = e.target.checked;
    render();
  });

  // style + faces toggles
  $('#styleSeg').addEventListener('click', function (e) {
    var btn = e.target.closest('button'); if (!btn) return;
    state.style = btn.dataset.style;
    Array.prototype.forEach.call(this.querySelectorAll('button'), function (b) { b.classList.toggle('on', b === btn); });
    render();
  });
  $('#faceSeg').addEventListener('click', function (e) {
    var btn = e.target.closest('button'); if (!btn) return;
    var on = btn.dataset.faces === 'on';
    Array.prototype.forEach.call(this.querySelectorAll('button'), function (b) { b.classList.toggle('on', b === btn); });
    if (on === state.facesOn) return;
    state.facesOn = on;
    if (!on) {
      state.boxes = state.boxes.filter(function (b) { return b.type !== 'face'; });
      render();
    } else if (state.img && !state.busy) {
      setBusy(true, 'Looking for faces…', 'everything stays on this device');
      detectFaces().then(function () { setBusy(false); }).catch(function () { setBusy(false); });
    }
  });

  $('#allBtn').addEventListener('click', function () {
    var anyOn = state.boxes.some(function (b) { return b.on; });
    state.boxes.forEach(function (b) { b.on = !anyOn; });
    render();
  });
  $('#againBtn').addEventListener('click', resetToIntro);

  function resetToIntro() {
    state.img = null; state.boxes = []; state.w = state.h = 0;
    $('#work').classList.remove('on');
    $('#intro').style.display = '';
  }

  // ---------- manual boxes (drag on canvas) ----------
  var drag = null;
  function canvasPos(ev) {
    var r = canvas.getBoundingClientRect();
    var cx = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left;
    var cy = (ev.touches ? ev.touches[0].clientY : ev.clientY) - r.top;
    return { x: cx * (canvas.width / r.width), y: cy * (canvas.height / r.height) };
  }
  canvas.addEventListener('pointerdown', function (ev) {
    if (!state.img) return;
    ev.preventDefault();
    canvas.setPointerCapture(ev.pointerId);
    var p = canvasPos(ev);
    drag = { sx: p.x, sy: p.y, x: p.x, y: p.y };
  });
  canvas.addEventListener('pointermove', function (ev) {
    if (!drag) return;
    var p = canvasPos(ev); drag.x = p.x; drag.y = p.y;
    render();
    var x = Math.min(drag.sx, drag.x), y = Math.min(drag.sy, drag.y), w = Math.abs(drag.x - drag.sx), h = Math.abs(drag.y - drag.sy);
    ctx.save(); ctx.setLineDash([10, 7]); ctx.lineWidth = Math.max(2, canvas.width / 600); ctx.strokeStyle = '#d7ff3f';
    ctx.strokeRect(x, y, w, h); ctx.restore();
  });
  function endDrag() {
    if (!drag) return;
    var x = Math.min(drag.sx, drag.x), y = Math.min(drag.sy, drag.y), w = Math.abs(drag.x - drag.sx), h = Math.abs(drag.y - drag.sy);
    drag = null;
    if (w > 14 && h > 14) { addBox('manual', 'manual cover', x, y, w, h); }
    render();
  }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', function () { drag = null; render(); });

  // ---------- export ----------
  function exportBlob() {
    return new Promise(function (res) { canvas.toBlob(function (b) { res(b); }, 'image/png'); });
  }
  $('#downloadBtn').addEventListener('click', function () {
    exportBlob().then(function (blob) {
      if (!blob) return;
      var a = document.createElement('a');
      var base = (state.name || 'screenshot').replace(/\.[^.]+$/, '');
      a.href = URL.createObjectURL(blob);
      a.download = base + '-clean.png';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    });
  });
  $('#copyBtn').addEventListener('click', function () {
    exportBlob().then(function (blob) {
      if (!blob) return;
      if (navigator.clipboard && window.ClipboardItem) {
        navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
          .then(function () { flash($('#copyBtn'), 'Copied'); })
          .catch(function () { flash($('#copyBtn'), 'Copy blocked — download instead'); });
      } else { flash($('#copyBtn'), 'Download instead'); }
    });
  });
  function flash(el, txt) {
    var old = el.textContent; el.textContent = txt;
    setTimeout(function () { el.textContent = old; }, 1600);
  }

  updateUI();
})();
