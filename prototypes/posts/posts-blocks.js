/* Posts prototype — article body rendering + media picker.
   A small stand-in for lib/article-body/ArticleBody.tsx (react-markdown + remark-article-blocks) and
   news/_components/media-picker.tsx. Token grammar copied from lib/article-body/tokens.ts:
     {{gallery: url1::alt1 | url2::alt2}}   {{gallerylink: url | caption | coverUrl}}   {{video: url | caption}}
   Single images are plain markdown: ![alt](url "caption"). Tables are GFM pipe tables. */
(function () {
  'use strict';
  var esc = PC.esc;

  /* The prototype has no real photos: every media URL maps to one of the brand gradients. */
  var PH = ['ph-1', 'ph-2', 'ph-3', 'ph-5'];
  function ph(url) { var h = 0; for (var i = 0; i < url.length; i++) h = (h * 31 + url.charCodeAt(i)) >>> 0; return PH[h % PH.length]; }

  var MEDIA = [
    { url: 'https://cdn.troop-79.com/2026/hat-interest-meeting.jpg', alt: 'Scouts looking at a trail map of Wild Basin' },
    { url: 'https://cdn.troop-79.com/2027/thunder-lake-camp.jpg', alt: 'Tents above Thunder Lake at dawn' },
    { url: 'https://cdn.troop-79.com/2027/ouzel-falls.jpg', alt: 'The crew in rain gear at Ouzel Falls' },
    { url: 'https://cdn.troop-79.com/2027/trail-ridge-elk.jpg', alt: 'Elk crossing Trail Ridge Road' },
    { url: 'https://cdn.troop-79.com/2027/mount-alice-saddle.jpg', alt: 'Two scouts at the Mount Alice saddle' },
    { url: 'https://cdn.troop-79.com/2027/shakedown-3.jpg', alt: 'Full packs on the Ice Age Trail' },
    { url: 'https://cdn.troop-79.com/2027/bear-lake.jpg', alt: '' },
    { url: 'https://cdn.troop-79.com/2026/long-lake-cabins.jpg', alt: 'Cabins at Long Lake in snow' },
    { url: 'https://cdn.troop-79.com/2026/wreath-pickup.jpg', alt: 'Wreaths stacked in the church lot' },
    { url: 'https://cdn.troop-79.com/2026/christmas-party.jpg', alt: '' },
    { url: 'https://cdn.troop-79.com/2026/fall-camporee-gateway.jpg', alt: 'The patrol gateway at Fall Camporee' },
    { url: 'https://cdn.troop-79.com/2026/eagle-samuel.jpg', alt: 'Samuel R. receiving his Eagle medal' }
  ];

  function inline(s) {
    return esc(s)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>');
  }
  function editBtn(b, type, opts) {
    return opts && opts.edit ? '<button type="button" class="blockEditBtn" data-edit-type="' + type + '" data-start="' + b.start + '" data-end="' + b.end + '" aria-label="Edit this ' + type + '">Edit</button>' : '';
  }

  /* Split the source into blank-line separated blocks, keeping each block's exact character span
     so the preview's Edit button can re-splice it (MarkdownEditorHandle.replaceRange). */
  function blocks(src) {
    var out = [], re = /[^\n](?:[\s\S]*?)(?=\n\s*\n|$)/g, m;
    while ((m = re.exec(src))) { out.push({ text: m[0], start: m.index, end: m.index + m[0].length }); }
    return out;
  }

  function token(b, opts) {
    var m = /^\{\{\s*(gallery|gallerylink|video)\s*:\s*([\s\S]*)\}\}$/i.exec(b.text.trim());
    if (!m) return null;
    var type = m[1].toLowerCase(), raw = m[2].trim();
    var wrap = function (inner) { return '<div class="' + (opts && opts.edit ? 'blockEditable' : '') + '">' + editBtn(b, type, opts) + inner + '</div>'; };
    if (type === 'gallery') {
      var imgs = raw.split('|').map(function (e) { var p = e.trim().split('::'); return { url: (p[0] || '').trim(), alt: (p[1] || '').trim() }; }).filter(function (i) { return i.url; });
      var shown = imgs.slice(0, 6);
      return wrap('<p class="content-gallery-label">Photos &middot; ' + imgs.length + '</p><div class="galleryGrid">' +
        shown.map(function (i, n) {
          var more = n === 5 && imgs.length > 6;
          return '<div class="' + ph(i.url) + (more ? ' more' : '') + '" role="img" aria-label="' + esc(i.alt) + '">' + (more ? '+' + (imgs.length - 5) : '') + '</div>';
        }).join('') + '</div>');
    }
    if (type === 'gallerylink') {
      var g = raw.split('|').map(function (x) { return x.trim(); });
      var src = /photos\.app\.goo\.gl|photos\.google/.test(g[0]) ? 'Google Photos' : /facebook/.test(g[0]) ? 'Facebook' : 'Photo Album';
      return wrap('<a class="glCard" href="' + esc(g[0]) + '"><div class="cover ' + ph(g[2] || g[0]) + '"><span>' + src + '</span></div><div class="body">' + (g[1] ? '<p style="margin:0 0 8px">' + inline(g[1]) + '</p>' : '') + '<span class="cta">View the full album on ' + src + ' &rarr;</span></div></a>');
    }
    var v = raw.split('|').map(function (x) { return x.trim(); });
    return wrap('<div class="videoEmbed" role="img" aria-label="Video: ' + esc(v[1] || v[0]) + '"><span class="playBtn" aria-hidden="true"></span><span>' + esc(/youtu/.test(v[0]) ? 'YouTube' : /vimeo/.test(v[0]) ? 'Vimeo' : 'Video') + '</span></div>' + (v[1] ? '<p class="figcap">' + inline(v[1]) + '</p>' : ''));
  }

  function render(src, opts) {
    return blocks(src || '').map(function (b) {
      var t = b.text.trim(), tok = token(b, opts);
      if (tok) return tok;
      var img = /^!\[([^\]]*)\]\((\S+)(?:\s+"([^"]*)")?\)$/.exec(t);
      if (img) return '<figure class="' + (opts && opts.edit ? 'blockEditable' : '') + '">' + editBtn(b, 'image', opts) + '<div class="fig ' + ph(img[2]) + '" role="img" aria-label="' + esc(img[1]) + '"></div>' + (img[3] ? '<figcaption class="figcap">' + inline(img[3]) + '</figcaption>' : '') + '</figure>';
      if (/^### /.test(t)) return '<h3>' + inline(t.slice(4)) + '</h3>';
      if (/^## /.test(t)) return '<h2>' + inline(t.slice(3)) + '</h2>';
      if (/^- /.test(t)) return '<ul>' + t.split('\n').map(function (l) { return '<li>' + inline(l.replace(/^- /, '')) + '</li>'; }).join('') + '</ul>';
      if (/^\|/.test(t)) {
        var rows = t.split('\n').filter(function (l) { return !/^\|\s*-/.test(l); }).map(function (l) { return l.replace(/^\||\|$/g, '').split('|').map(function (c) { return c.trim(); }); });
        return '<table><thead><tr>' + rows[0].map(function (c) { return '<th>' + inline(c) + '</th>'; }).join('') + '</tr></thead><tbody>' +
          rows.slice(1).map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + inline(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>';
      }
      return '<p>' + inline(t).replace(/\n/g, '<br>') + '</p>';
    }).join('');
  }

  /* ── Media picker ─────────────────────────────────────────────────
     Same shape as today's: "Select an Image" / "Select Photos for Gallery", tabs Browse Existing ·
     Upload New, newest 60 + search, alt text required, drag-drop upload resized in the browser with a
     keep-original option. */
  function picker(opts) {
    var multi = opts.mode === 'multi';
    var state = { tab: 'browse', q: '', sel: [], uploads: [], tried: false };
    var opener = document.activeElement;
    var scrim = document.createElement('div');
    scrim.className = 'scrim';
    document.body.appendChild(scrim);

    function all() { return state.uploads.concat(MEDIA); }
    function missingAlt() { return state.sel.filter(function (u) { var m = all().filter(function (x) { return x.url === u; })[0]; return m && !m.alt.trim(); }); }

    function draw() {
      var list = MEDIA.filter(function (m) { return !state.q || (m.url + ' ' + m.alt).toLowerCase().indexOf(state.q.toLowerCase()) > -1; });
      var one = !multi && state.sel[0] ? all().filter(function (x) { return x.url === state.sel[0]; })[0] : null;
      var bad = state.tried ? missingAlt() : [];
      scrim.innerHTML = '<div class="mp" role="dialog" aria-modal="true" aria-labelledby="mpTitle">' +
        '<div class="mp-head"><h2 id="mpTitle">' + (multi ? 'Select Photos for Gallery' : 'Select an Image') + '</h2><button class="mp-close" type="button" aria-label="Close media picker" data-x="close">&times;</button></div>' +
        '<div class="tabs" role="tablist"><button type="button" role="tab" class="tab" aria-selected="' + (state.tab === 'browse') + '" data-tab="browse">Browse Existing</button><button type="button" role="tab" class="tab" aria-selected="' + (state.tab === 'upload') + '" data-tab="upload">Upload New</button></div>' +
        (state.tab === 'browse'
          ? '<div style="margin-top:10px"><label class="sr-only" for="mpQ">Search photos</label><input id="mpQ" class="input" type="search" placeholder="Search by filename or description…" value="' + esc(state.q) + '"></div>' +
            '<div class="mp-grid">' + list.map(function (m) {
              var on = state.sel.indexOf(m.url) > -1;
              return '<button type="button" class="mp-tile ' + ph(m.url) + '" data-pick="' + esc(m.url) + '" aria-pressed="' + on + '" aria-label="' + esc(m.url.split('/').pop()) + ': ' + esc(m.alt || 'missing alt text') + '">' + (m.alt ? '' : '<span class="noalt">No alt</span>') + '</button>';
            }).join('') + '</div><p class="hint" style="margin:0 0 8px">Newest 60 shown. Search finds older ones.</p>' +
            (one ? '<div class="field' + (bad.length ? ' bad' : '') + '"><label class="label" for="mpAlt">Alt text</label><input id="mpAlt" class="input" data-alt="' + esc(one.url) + '" placeholder="Describe this photo for screen readers…" value="' + esc(one.alt) + '"' + (bad.length ? ' aria-invalid="true"' : '') + '></div>' : '')
          : '<div class="mp-drop" id="mpDrop" tabindex="0" role="button" aria-label="Upload photos: click or drag and drop"><strong>Drag photos here, or click to browse</strong><span>JPG, PNG, WEBP, or GIF, up to 12&nbsp;MB each.</span><input type="file" id="mpFile" accept="image/*" multiple hidden></div>' +
            '<label class="check" style="margin:8px 0"><input type="checkbox" checked> <span>Resize in the browser before upload <span class="muted">(untick to keep the original)</span></span></label>' +
            state.uploads.map(function (u) {
              var b = state.tried && !u.alt.trim();
              return '<div class="mp-up"><span class="thumb ' + ph(u.url) + '"></span><div style="flex:1"><div style="font-size:12px;font-weight:600">' + esc(u.url.split('/').pop()) + ' <span class="muted">Uploaded and selected</span></div><input class="input" data-alt="' + esc(u.url) + '" placeholder="Alt text (required)…" value="' + esc(u.alt) + '"' + (b ? ' aria-invalid="true" style="outline:2px solid var(--admin-danger)"' : '') + '></div></div>';
            }).join('')) +
        '<div class="mp-foot"><span class="muted">' + state.sel.length + ' selected' + (bad.length ? ' &middot; <span class="problem" role="alert">Can\'t insert yet: ' + bad.length + ' photo' + (bad.length > 1 ? 's need' : ' needs') + ' alt text</span>' : '') + '</span>' +
        '<span><button type="button" class="btn" data-x="close">Cancel</button> <button type="button" class="btn primary" data-x="insert"' + (state.sel.length ? '' : ' disabled title="Pick a photo first"') + '>Insert' + (multi && state.sel.length ? ' ' + state.sel.length : '') + '</button></span></div></div>';
    }
    function close() { document.removeEventListener('keydown', onKey); scrim.remove(); if (opener && opener.focus) opener.focus(); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    function addFiles(names) {
      names.forEach(function (n) {
        var u = { url: 'https://cdn.troop-79.com/2027/' + n.toLowerCase().replace(/[^a-z0-9.]+/g, '-'), alt: '' };
        state.uploads.unshift(u);
        if (multi) state.sel.push(u.url); else state.sel = [u.url];
      });
      draw();
    }
    scrim.addEventListener('click', function (e) {
      var t = e.target.closest('[data-x],[data-tab],[data-pick],#mpDrop');
      if (e.target === scrim) return close();
      if (!t) return;
      if (t.getAttribute('data-x') === 'close') return close();
      if (t.hasAttribute('data-tab')) { state.tab = t.getAttribute('data-tab'); return draw(); }
      if (t.id === 'mpDrop') { if (e.target.id !== 'mpFile') document.getElementById('mpFile').click(); return; }
      if (t.hasAttribute('data-pick')) {
        var u = t.getAttribute('data-pick'), i = state.sel.indexOf(u);
        if (multi) { if (i > -1) state.sel.splice(i, 1); else state.sel.push(u); } else state.sel = i > -1 ? [] : [u];
        draw(); var again = scrim.querySelector('[data-pick="' + u + '"]'); if (again) again.focus(); return;
      }
      if (t.getAttribute('data-x') === 'insert') {
        state.tried = true;
        if (missingAlt().length) { draw(); var f = scrim.querySelector('[aria-invalid]') || scrim.querySelector('[data-alt]'); if (f) f.focus(); return; }
        var chosen = state.sel.map(function (u) { return all().filter(function (x) { return x.url === u; })[0]; });
        close(); opts.onInsert(chosen);
      }
    });
    scrim.addEventListener('input', function (e) {
      if (e.target.id === 'mpQ') { state.q = e.target.value; var pos = e.target.selectionStart; draw(); var q = document.getElementById('mpQ'); q.focus(); q.setSelectionRange(pos, pos); }
      var a = e.target.getAttribute('data-alt');
      if (a) all().forEach(function (m) { if (m.url === a) m.alt = e.target.value; });
    });
    scrim.addEventListener('change', function (e) { if (e.target.id === 'mpFile') addFiles([].map.call(e.target.files, function (f) { return f.name; })); });
    scrim.addEventListener('dragover', function (e) { var d = document.getElementById('mpDrop'); if (d) { e.preventDefault(); d.classList.add('over'); } });
    scrim.addEventListener('dragleave', function () { var d = document.getElementById('mpDrop'); if (d) d.classList.remove('over'); });
    scrim.addEventListener('drop', function (e) { e.preventDefault(); var fs = e.dataTransfer && e.dataTransfer.files; addFiles(fs && fs.length ? [].map.call(fs, function (f) { return f.name; }) : ['dropped-photo.jpg']); });
    document.addEventListener('keydown', onKey);
    draw();
    var first = scrim.querySelector('.mp-close'); if (first) first.focus();
  }

  window.PB = { render: render, picker: picker, ph: ph, MEDIA: MEDIA };
})();
