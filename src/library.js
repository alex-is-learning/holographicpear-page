const TAGS = window.TAGS, POSTS = window.POSTS;
POSTS.forEach(p => { p.s = p.p.join('\n').toLowerCase(); });
const list = document.getElementById('list'), count = document.getElementById('count'), more = document.getElementById('more');
const state = { q: '', tag: null, sort: 'likes', replies: false, shown: 40 };

const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const linkify = s => esc(s).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>');
const day = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function matches() {
  const words = state.q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = POSTS.filter(p => (state.replies || !p.r) && (state.tag === null || p.t.includes(state.tag)) && words.every(w => p.s.includes(w)));
  if (state.sort === 'likes') hits.sort((a, b) => b.l - a.l);
  else hits.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0) * (state.sort === 'old' ? 1 : -1));
  return hits;
}

function card(p) {
  const chips = p.t.map(t => `<span class="chip c-${TAGS[t][1]}">${esc(TAGS[t][0])}</span>`).join('');
  return `<article class="lp ${p.c}"><div class="lptext clamp">${p.p.map(linkify).join('<hr>')}</div>` +
    `<div class="lpmeta"><span>♥ ${p.l.toLocaleString('en-GB')}</span><span>${day(p.d)}</span>${chips}` +
    `<a href="https://x.com/Pear_with_legs/status/${p.i}">on X ↗</a></div></article>`;
}

function render() {
  const hits = matches();
  list.innerHTML = hits.slice(0, state.shown).map(card).join('');
  count.textContent = hits.length.toLocaleString('en-GB') + (hits.length === 1 ? ' post' : ' posts');
  more.hidden = hits.length <= state.shown;
  list.querySelectorAll('.lptext').forEach(t => {
    if (t.scrollHeight <= t.clientHeight + 4) { t.classList.remove('clamp'); return; }
    const b = document.createElement('button');
    b.textContent = 'read all';
    b.onclick = () => { t.classList.remove('clamp'); b.remove(); };
    t.nextElementSibling.prepend(b);
  });
}

const tagBox = document.getElementById('tags');
TAGS.forEach(([name, stage], i) => {
  const n = POSTS.filter(p => !p.r && p.t.includes(i)).length;
  const b = document.createElement('button');
  b.className = 'tagbtn ' + stage;
  b.textContent = name + ' ' + n;
  b.onclick = () => {
    state.tag = state.tag === i ? null : i;
    state.shown = 40;
    tagBox.querySelectorAll('.tagbtn').forEach(x => x.classList.toggle('on', x === b && state.tag === i));
    render();
  };
  tagBox.append(b);
});
document.getElementById('q').addEventListener('input', e => { state.q = e.target.value; state.shown = 40; render(); });
document.getElementById('sort').addEventListener('change', e => { state.sort = e.target.value; render(); });
document.getElementById('replies').addEventListener('change', e => { state.replies = e.target.checked; render(); });
more.addEventListener('click', () => { state.shown += 60; render(); });
render();
