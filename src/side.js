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
