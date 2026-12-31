// The side list: open on a wide window, closed on a phone. The box narrows the list to the article names that hold the typed letters.
(function () {
  var nav = document.getElementById('nav'), find = document.getElementById('find');
  if (matchMedia('(min-width: 861px)').matches) nav.open = true;
  var on = nav.querySelector('.on');
  if (on && nav.open) on.scrollIntoView({ block: 'nearest' });
  find.addEventListener('input', function () {
    var s = find.value.trim().toLowerCase();
    nav.querySelector('.item').hidden = nav.querySelector('.item').textContent.toLowerCase().indexOf(s) < 0;
    nav.querySelectorAll('.grp').forEach(function (g) {
      var any = false;
      g.querySelectorAll('a').forEach(function (a) {
        var hit = a.textContent.toLowerCase().indexOf(s) > -1;
        a.hidden = !hit;
        any = any || hit;
      });
      g.hidden = !any;
    });
  });
})();

// A browser that holds an edit key loads the editor. The key arrives one time, at the end of an address: /#key=...
// The save service confirms the key before the browser stores it. With no key, this part does nothing and no editor code loads.
(function () {
  function editor() {
    var go = function () { var s = document.createElement('script'); s.src = 'edit.js'; document.body.appendChild(s); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
  }
  try {
    var m = location.hash.match(/^#key=([\w-]{20,})$/), has = function () { return !!localStorage.getItem('editKey'); };
    if (!m) { if (has()) editor(); return; }
    history.replaceState(null, '', location.pathname + location.search);
    fetch('/api/edit?check=1', { headers: { 'X-Edit-Key': m[1] }, cache: 'no-store' }).then(function (r) {
      if (r.status === 200) localStorage.setItem('editKey', m[1]);
      else if (!has()) document.addEventListener('DOMContentLoaded', function () {
        var p = document.createElement('p'), w = document.querySelector('.side .wip');
        p.className = 'wip';
        p.textContent = 'This edit link does not work any more.';
        if (w) w.after(p);
      });
      if (has()) editor();
    }, function () { if (has()) editor(); });
  } catch (e) {}
})();
