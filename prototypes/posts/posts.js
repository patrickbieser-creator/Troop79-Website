/* Posts prototype — shared helpers. Vanilla, no build. */
(function () {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function param(name, fallback) {
    var v = new URLSearchParams(location.search).get(name);
    return v == null ? fallback : v;
  }

  function setParam(name, value) {
    var u = new URL(location.href);
    u.searchParams.set(name, value);
    history.replaceState(null, '', u);
  }

  /* Prototype-chrome segmented control: a real radio group so arrow keys work. */
  function seg(el, name, options, current, onChange) {
    el.classList.add('pc-seg');
    el.setAttribute('role', 'radiogroup');
    el.innerHTML = options.map(function (o) {
      return '<label><input type="radio" name="' + name + '" value="' + esc(o.value) + '"' +
        (o.value === current ? ' checked' : '') + '><span>' + esc(o.label) + '</span></label>';
    }).join('');
    el.addEventListener('change', function (e) {
      if (e.target.name === name) onChange(e.target.value);
    });
  }

  /* Public chrome: utility bar, masthead, nav — copied from prototypes/news-cms. */
  function publicChrome(active, dateLine) {
    var links = [
      ['home', 'Home', 'home.html'],
      ['posts', 'News &amp; Events', 'post-page.html'],
      ['calendar', 'Calendar', '#'],
      ['advancement', 'Advancement', '#'],
      ['library', 'Library', '#'],
      ['about', 'About &amp; Join', '#']
    ];
    return '' +
      '<div class="utility-bar"><div class="utility-inner">' +
        '<span class="utility-date">' + esc(dateLine) + '</span>' +
        '<div class="utility-links"><a href="#">Milwaukee, WI</a><a href="#">Members Login</a></div>' +
      '</div></div>' +
      '<header class="masthead"><div class="masthead-inner">' +
        '<div class="masthead-logo"><a href="home.html" aria-label="Troop 79 home"><img src="../../assets/images/troop-79-logo.png" alt=""></a></div>' +
        '<div class="masthead-wordmark"><p class="site-name">Scout Troop 79</p><p class="site-sub">Milwaukee, Wisconsin &middot; Est. 2022</p></div>' +
        '<div class="masthead-rule" aria-hidden="true"></div>' +
        '<p class="masthead-tagline">Prepared. Courageous.<br>Ready for anything.</p>' +
      '</div></header>' +
      '<nav class="main-nav" aria-label="Main"><div class="nav-inner"><ul class="nav-links">' +
        links.map(function (l) {
          return '<li><a href="' + l[2] + '"' + (l[0] === active ? ' aria-current="page"' : '') + '>' + l[1] + '</a></li>';
        }).join('') +
      '</ul></div></nav>';
  }

  /* Admin chrome: top bar + section bar (prototypes/admin-home). */
  function adminChrome(activeSection) {
    var secs = ['Home', 'Posts', 'Calendar', 'Advancement', 'Roster', 'Money', 'Library', 'Site'];
    return '' +
      '<header class="topbar"><div class="topbar-inner">' +
        '<a class="brand" href="admin-posts-list.html">Troop 79 <span>Leader Workspace</span></a>' +
        '<span class="who">Patrick Bieser &middot; <a href="home.html" style="color:#fff">View site</a></span>' +
      '</div></header>' +
      '<nav class="secbar" aria-label="Admin sections"><div class="secbar-inner">' +
        secs.map(function (s) {
          var href = s === 'Posts' ? 'admin-posts-list.html' : '#';
          return '<a href="' + href + '"' + (s === activeSection ? ' aria-current="page"' : '') + '>' + s + '</a>';
        }).join('') +
      '</div></nav>';
  }

  /* Small accessible dialog: focus moves in, Esc / Cancel closes, focus returns. */
  function dialog(opts) {
    var opener = document.activeElement;
    var scrim = document.createElement('div');
    scrim.className = 'scrim';
    scrim.innerHTML =
      '<div class="dialog' + (opts.wide ? ' wide' : '') + '" role="alertdialog" aria-modal="true" aria-labelledby="dlgH" aria-describedby="dlgB">' +
        '<h2 id="dlgH">' + esc(opts.title) + '</h2>' +
        '<div id="dlgB">' + opts.bodyHtml + '</div>' +
        '<div class="bar"><button type="button" class="btn" data-x="cancel">' + esc(opts.cancel || 'Cancel') + '</button>' +
        '<button type="button" class="btn ' + (opts.danger ? 'danger solid' : 'primary') + '" data-x="ok">' + esc(opts.ok) + '</button></div>' +
      '</div>';
    document.body.appendChild(scrim);
    var cancelBtn = scrim.querySelector('[data-x=cancel]');
    cancelBtn.focus();
    /* onOk(dialogEl) runs while the dialog is still in the DOM so it can read its fields; returning
       false keeps the dialog open (a second step, like Delete's dry run, redraws the body itself). */
    function close(ok) {
      if (ok && opts.onOk && opts.onOk(scrim.querySelector('.dialog')) === false) return;
      document.removeEventListener('keydown', onKey);
      scrim.remove();
      if (opener && opener.focus && document.contains(opener)) opener.focus();
      if (ok && opts.after) opts.after();
    }
    function onKey(e) {
      if (e.key === 'Escape') close(false);
      if (e.key === 'Tab') { // simple focus trap between the two buttons
        var b = scrim.querySelectorAll('button');
        b = scrim.querySelectorAll('button:not(:disabled), input, select, textarea');
        if (e.shiftKey && document.activeElement === b[0]) { e.preventDefault(); b[b.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === b[b.length - 1]) { e.preventDefault(); b[0].focus(); }
      }
    }
    document.addEventListener('keydown', onKey);
    scrim.addEventListener('click', function (e) {
      if (e.target === scrim) close(false);
      var x = e.target.getAttribute && e.target.getAttribute('data-x');
      if (x) close(x === 'ok');
    });
  }

  /* Menu button: toggles a sibling .menu, closes on outside click / Esc. */
  function menuButton(btn, menu) {
    function set(open) {
      btn.setAttribute('aria-expanded', String(open));
      menu.hidden = !open;
      if (open) { var f = menu.querySelector('button:not(:disabled)'); if (f) f.focus(); }
    }
    btn.addEventListener('click', function (e) { e.stopPropagation(); set(menu.hidden); });
    document.addEventListener('click', function (e) { if (!menu.contains(e.target)) set(false); });
    menu.addEventListener('keydown', function (e) { if (e.key === 'Escape') { set(false); btn.focus(); } });
    return set;
  }

  window.PC = { esc: esc, param: param, setParam: setParam, seg: seg, publicChrome: publicChrome, adminChrome: adminChrome, dialog: dialog, menuButton: menuButton };
})();
