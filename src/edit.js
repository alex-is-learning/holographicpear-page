// The editor in the site. side.js loads this file only in a browser that holds an edit key.
// The pencil then opens the page for editing in place. The save service (/api/edit) gives the page as blocks of Markdown, each with its HTML.
// A block is edited in place only if this file can write its Markdown back exactly (the test is in mount). Any other block shows as Markdown text.
// A passage (a quote of a post) is locked: it can move or go, but its words cannot change.
(function () {
  const KEY = localStorage.getItem('editKey');
  const main = document.querySelector('main'), pencil = document.querySelector('a.edit');
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = 'edit.css';
  document.head.appendChild(css);
  let S = null, list, bar, statusEl, faultsEl, linkRow, titleEl, groupEl, orderEl, savedRange = null, linkA = null, removed = null;

  // After a save, this browser loads the page again. For a moment the host can still give the version from before the save.
  // The page then loads one more time, 5 times at most, until it shows the saved version.
  const want = (sessionStorage.getItem('edWant') || '').split(' '), have = document.querySelector('meta[name=commit]');
  if (want[0]) {
    if (!have || have.content === want[0] || +want[1] >= 5) sessionStorage.removeItem('edWant');
    else { sessionStorage.setItem('edWant', want[0] + ' ' + (+want[1] + 1)); setTimeout(() => { if (!S) location.reload(); }, 2000); }
  }

  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const button = (cls, text, title) => { const b = el('button', cls, text); b.type = 'button'; if (title) { b.title = title; b.setAttribute('aria-label', title); } return b; };
  const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');

  function api(method, body, query) {
    return fetch('/api/edit' + (query || ''), {
      method: method, cache: 'no-store', headers: { 'X-Edit-Key': KEY, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    }).then(r => r.json().then(d => ({ status: r.status, data: d }), () => ({ status: r.status, data: { error: 'The save service gave no answer (' + r.status + ').' } })),
      () => ({ status: 0, data: { error: 'No connection to the save service.' } }));
  }

  // ---------- HTML of a block back to Markdown

  const escText = t => t.replace(/\u00a0/g, ' ').replace(/\n/g, '').replace(/([\\`*_])/g, '\\$1').replace(/&(?=[#\w]+;)/g, '&amp;').replace(/<(?=[a-zA-Z\/!?])/g, '&lt;');
  const kindOf = n => n.nodeType !== 1 ? '' : /^(STRONG|B)$/.test(n.tagName) ? 'b' : /^(EM|I)$/.test(n.tagName) ? 'i' : '';
  const WORD = /[\p{L}\p{N}*_>]/u;

  // Tidies a copy of a block before it becomes Markdown: two bold parts in a row become one, bold in bold becomes one, an empty part goes.
  function neat(node, root) {
    root = root || node;
    node.normalize();
    let c = node.firstChild;
    while (c) {
      const next = c.nextSibling, k = kindOf(c), prev = c.previousSibling;
      if (c.nodeType === 1) {
        let inside = false;
        for (let p = c.parentNode; k && p && p !== root.parentNode; p = p.parentNode) if (kindOf(p) === k) inside = true;
        if (inside) { while (c.firstChild) node.insertBefore(c.firstChild, c); c.remove(); return neat(node, root); }
        if (k && prev && kindOf(prev) === k) { while (c.firstChild) prev.appendChild(c.firstChild); c.remove(); neat(prev, root); }
        else if (k && !c.textContent && !c.querySelector('br')) c.remove();
        else neat(c, root);
      }
      c = next;
    }
    node.normalize();
    return node;
  }

  // Bold and italic are ** and * in Markdown. Where those marks do not work (inside a word, or next to another mark), the HTML tag is written.
  function mark(c, inner, out) {
    const m = inner.match(/^(\s*)([\s\S]*?)(\s*)$/), b = kindOf(c) === 'b', next = c.nextSibling;
    if (!m[2]) return inner;
    const nested = c.querySelector('strong,b,em,i') || c.parentNode.closest('strong,b,em,i');
    const before = m[1] ? ' ' : out.slice(-1), after = m[3] || !next ? ' ' : next.nodeType === 3 ? next.nodeValue.slice(0, 1) : kindOf(next) ? '*' : ' ';
    const marks = !nested && !WORD.test(before) && !WORD.test(after), t = b ? 'strong' : 'em', k = b ? '**' : '*';
    return m[1] + (marks ? k + m[2] + k : '<' + t + '>' + m[2] + '</' + t + '>') + m[3];
  }

  function inline(node, strict) {
    let out = '';
    node.childNodes.forEach(c => {
      if (c.nodeType === 3) { out += escText(c.nodeValue); return; }
      if (c.nodeType !== 1 || c.classList.contains('ed-ctl')) return;
      const tag = c.tagName;
      if (tag === 'BR') { out += '\n'; return; }
      const inner = inline(c, strict);
      if (kindOf(c)) out += mark(c, inner, out);
      else if (tag === 'A' && c.getAttribute('href')) out += inner ? '[' + inner + '](' + c.getAttribute('href') + ')' : '';
      else if (strict) throw new Error('a part that this editor does not write: ' + tag);
      else out += (tag === 'DIV' || tag === 'P' ? '\n' : '') + inner;
    });
    return out;
  }

  // Words at the start of a line that Markdown reads as a heading, a list or a quote get a backslash, so that they stay words.
  const tidy = md => md.replace(/[ \t]+\n/g, '\n').replace(/^\s+|\s+$/g, '')
    .replace(/^(#{1,6}|[-+]|>)(?=\s|$)/gm, '\\$1').replace(/^>/gm, '\\>').replace(/^(\d+)\.(?=\s)/gm, '$1\\.').replace(/^(=+|-{2,})$/gm, '\\$1').replace(/^\[(?=[^\]\n]*\]:)/gm, '\\[');

  function listMd(root, strict, mark) {
    const ordered = root.tagName === 'OL', items = [].slice.call(root.children);
    if (items.some(li => li.tagName !== 'LI')) throw new Error('a list with other parts');
    const loose = items.some(li => [].some.call(li.children, c => c.tagName === 'P'));
    const first = parseInt(root.getAttribute('start'), 10) || 1;
    let n = 0;
    const rows = [];
    items.forEach(li => {
      let paras;
      if (loose) {
        if (strict && [].some.call(li.childNodes, c => c.nodeType === 1 ? c.tagName !== 'P' : c.nodeValue.trim())) throw new Error('a list item with other parts');
        paras = [].filter.call(li.children, c => c.tagName === 'P').map(p => tidy(inline(p, strict)));
      } else paras = [tidy(inline(li, strict))];
      paras = paras.filter(Boolean).map(p => p.replace(/\n/g, '\n    '));
      if (paras.length) rows.push((ordered ? (first + n++) + '. ' : mark + ' ') + paras.join('\n\n    '));
    });
    return rows.join(loose ? '\n\n' : '\n');
  }

  function toMd(blk, strict) {
    const body = blk.firstChild, p = blk._piece;
    if (blk._mode === 'lock' || blk._mode === 'gap') return p.src;
    if (blk._mode === 'raw') return body.firstChild.value.replace(/\s+$/, '');
    if (p.kind === 'heading') {
      const t = escText(body.firstChild.textContent.replace(/\s+/g, ' ').trim()).replace(/#+$/, m => m.replace(/#/g, '\\#')).replace(/\\\\$/, '&#92;');
      return t ? '#'.repeat(blk._level) + ' ' + t : '';
    }
    const root = neat(body.firstChild.cloneNode(true));
    if (p.kind === 'list') return listMd(root, strict, blk._mark);
    const md = tidy(inline(root, strict));
    return !md && blk._wasGap ? p.src : md;
  }

  // ---------- blocks

  function editable(e, plain) {
    e.contentEditable = plain ? 'plaintext-only' : 'true';
    if (e.contentEditable !== (plain ? 'plaintext-only' : 'true')) e.contentEditable = 'true';
    e.spellcheck = true;
    return e;
  }

  function leaves(blk) {
    const root = blk.firstChild.firstChild;
    if (blk._piece.kind !== 'list') return [root];
    const out = [];
    [].forEach.call(root.children, li => { const ps = [].filter.call(li.children, c => c.tagName === 'P'); if (ps.length) out.push.apply(out, ps); else out.push(li); });
    return out;
  }

  function controls(blk) {
    const c = el('div', 'ed-ctl');
    c.contentEditable = 'false';
    [['up', '↑', 'Move up'], ['down', '↓', 'Move down'], ['add', '+', 'Add a block below'], ['del', '×', 'Remove']].forEach(b => {
      const x = button('', b[1], b[2]);
      x.dataset.act = b[0];
      c.appendChild(x);
    });
    blk.appendChild(c);
  }

  function raw(blk, why) {
    blk._mode = 'raw';
    blk.dataset.mode = 'raw';
    const body = blk.firstChild, t = el('textarea', 'ed-raw');
    body.textContent = '';
    t.value = blk._piece.src;
    t.rows = Math.max(2, blk._piece.src.split('\n').length);
    t.spellcheck = false;
    body.appendChild(t);
    if (why) body.appendChild(el('p', 'ed-why', why));
  }

  function mount(piece, i) {
    const blk = el('div', 'blk'), body = el('div', 'ed-body'), kind = piece.kind;
    blk._piece = piece;
    blk._i = i;
    blk.dataset.kind = kind;
    blk.appendChild(body);
    if (kind === 'passage') {
      blk._mode = 'lock';
      body.innerHTML = piece.html;
      body.title = 'A quote of a post. The words stay as he wrote them. You can move it or remove it.';
    } else if (kind === 'gap') {
      blk._mode = 'gap';
      body.appendChild(el('p', 'gap', 'Nothing in the posts yet. Click to write here.'));
    } else if (kind === 'text' || kind === 'heading' || kind === 'list') {
      blk._mode = 'wys';
      body.innerHTML = piece.html.trim();
      try {
        const root = body.firstChild, want = { text: ['P'], heading: ['H2', 'H3'], list: ['OL', 'UL'] }[kind];
        if (body.childNodes.length !== 1 || want.indexOf(root.tagName) < 0) throw new Error('more than one part');
        blk._level = kind === 'heading' ? +root.tagName[1] : 0;
        blk._mark = kind === 'list' ? piece.src[0] : '';
        if (toMd(blk, true) !== piece.src) throw new Error('not the same Markdown');
        leaves(blk).forEach(l => editable(l, kind === 'heading'));
      } catch (e) { raw(blk); }
    } else raw(blk, piece.fault ? 'This quote does not pass the check: ' + piece.fault : '');
    controls(blk);
    return blk;
  }

  function fresh(kind) {
    const html = { text: '<p></p>', heading: '<h2></h2>', list: '<ul><li></li></ul>' }[kind];
    const blk = el('div', 'blk'), body = el('div', 'ed-body');
    blk._piece = { src: '', sep: '\n\n', kind: kind };
    blk._i = -1;
    blk._mode = 'wys';
    blk._level = 2;
    blk._mark = '-';
    blk.dataset.kind = kind;
    body.innerHTML = html;
    blk.appendChild(body);
    leaves(blk).forEach(l => editable(l, kind === 'heading'));
    controls(blk);
    return blk;
  }

  // ---------- the caret

  function caret(node, atEnd) {
    node.focus();
    const r = document.createRange();
    r.selectNodeContents(node);
    r.collapse(!atEnd);
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(r);
  }
  const empty = node => !node.textContent.trim();
  function atStart(leaf) {
    const s = getSelection();
    if (!s.rangeCount || !s.isCollapsed) return false;
    const r = document.createRange();
    r.selectNodeContents(leaf);
    r.setEnd(s.anchorNode, s.anchorOffset);
    return !r.toString() && !r.cloneContents().querySelector('br');
  }
  function cutTail(leaf) {
    const s = getSelection(), frag = document.createDocumentFragment();
    if (!s.rangeCount) return frag;
    const r = s.getRangeAt(0);
    r.deleteContents();
    const tail = document.createRange();
    tail.selectNodeContents(leaf);
    tail.setStart(r.endContainer, r.endOffset);
    return tail.extractContents();
  }
  const blockOf = node => node && node.nodeType === 1 ? node.closest('.blk') : node && node.parentElement && node.parentElement.closest('.blk');
  const leafOf = node => { const e = node && (node.nodeType === 1 ? node : node.parentElement); return e && e.closest('[contenteditable="true"], [contenteditable="plaintext-only"]'); };
  function focusBlock(blk, atEnd) {
    if (!blk) return;
    if (blk._mode === 'wys') { const l = leaves(blk); caret(atEnd ? l[l.length - 1] : l[0], atEnd); } else if (blk._mode === 'raw') blk.querySelector('textarea').focus();
  }
  function after(blk, kind, frag) {
    const b = fresh(kind);
    list.insertBefore(b, blk ? blk.nextSibling : null);
    if (frag) leaves(b)[0].appendChild(frag);
    focusBlock(b);
    return b;
  }

  // ---------- keys

  // While a save is on its way, and after it, the page takes no change: words typed then would not be in the saved file.
  const frozen = () => !!S && !!(S.busy || S.saved);
  let adds = [];                                   // requests for a passage that have no answer yet
  function hold(on) { [groupEl, orderEl].forEach(x => { if (x) x.disabled = on; }); document.body.classList.toggle('ed-busy', on); }

  function between(e, leaf) {
    const s = getSelection(), up = e.key === 'ArrowUp';
    if (!s.rangeCount || !s.isCollapsed || e.shiftKey || e.metaKey || e.altKey || e.ctrlKey) return;
    const r = s.getRangeAt(0).getClientRects()[0], box = leaf.getBoundingClientRect(), line = parseFloat(getComputedStyle(leaf).lineHeight) || 26;
    if (r && (up ? r.top - box.top : box.bottom - r.bottom) > line * 0.8) return;       // not on the first or the last line
    const all = [].slice.call(main.querySelectorAll('[contenteditable="true"], [contenteditable="plaintext-only"]')), to = all[all.indexOf(leaf) + (up ? -1 : 1)];
    if (to) { e.preventDefault(); caret(to, up); }
  }

  function onKey(e) {
    if (frozen()) { if (!e.metaKey && !e.ctrlKey) e.preventDefault(); return; }
    const leaf = leafOf(e.target), blk = blockOf(e.target);
    if (leaf && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { between(e, leaf); return; }
    if (!leaf || !blk || blk._mode !== 'wys') return;
    const kind = blk._piece.kind, inItem = kind === 'list', li = inItem && leaf.closest('li'), loose = inItem && leaf.tagName === 'P';
    if (e.key === 'Enter' && e.shiftKey && kind === 'heading') { e.preventDefault(); return; }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (kind === 'heading') { after(blk, 'text'); return; }
      if (kind === 'text') { after(blk, 'text', cutTail(leaf)); return; }
      const root = li.parentNode;
      const second = loose && leaf !== li.querySelector('p');
      if (empty(leaf) && (second || !li.textContent.trim())) {
        if (second) {            // an empty second line of an item: start the next item
          leaf.remove();
          const item = el('li'), p = editable(el('p'));
          item.appendChild(p);
          root.insertBefore(item, li.nextSibling);
          caret(p);
        } else {                                                 // an empty item: leave the list
          li.remove();
          after(blk, 'text');
          if (!root.children.length) blk.remove();
        }
        return;
      }
      const tail = cutTail(leaf);
      if (loose) { const p = editable(el('p')); p.appendChild(tail); li.insertBefore(p, leaf.nextSibling); caret(p); } else {
        const item = editable(el('li'));
        item.appendChild(tail);
        root.insertBefore(item, li.nextSibling);
        caret(item);
      }
      return;
    }
    if (e.key === 'Backspace' && atStart(leaf)) {
      const prev = blk.previousElementSibling;
      if (inItem) {
        if (!empty(leaf)) return;
        e.preventDefault();
        const all = leaves(blk), k = all.indexOf(leaf), root = li.parentNode;
        if (loose && li.querySelectorAll('p').length > 1) leaf.remove(); else li.remove();
        if (!root.children.length) { blk.remove(); focusBlock(prev, true); } else caret(leaves(blk)[Math.max(0, k - 1)], true);
        return;
      }
      if (kind === 'text' && prev && prev._mode === 'wys' && prev._piece.kind === 'text') {
        e.preventDefault();
        const target = leaves(prev)[0], mark = document.createTextNode('');
        target.appendChild(mark);
        while (leaf.firstChild) target.appendChild(leaf.firstChild);
        blk.remove();
        const r = document.createRange();
        r.setStart(mark, 0);
        r.collapse(true);
        target.focus();
        getSelection().removeAllRanges();
        getSelection().addRange(r);
      } else if (empty(leaf)) { e.preventDefault(); blk.remove(); focusBlock(prev, true); }
    }
  }

  function onPaste(e) {
    if (!leafOf(e.target)) return;
    e.preventDefault();
    if (frozen()) return;
    document.execCommand('insertText', false, (e.clipboardData.getData('text/plain') || '').replace(/\s*\n\s*/g, ' '));
  }

  // ---------- add, move, remove

  function addRow(anchor) {
    const row = el('div', 'ed-add');
    row.contentEditable = 'false';
    [['text', 'Text'], ['heading', 'Heading'], ['list', 'List'], ['passage', 'Passage from a post']].forEach(k => {
      const b = button('', k[1]);
      b.onclick = () => {
        if (frozen()) return;
        const at = anchor || list.lastElementChild;
        if (anchor) row.remove();
        if (k[0] === 'passage') picker(at); else after(at, k[0]);
      };
      row.appendChild(b);
    });
    return row;
  }

  function onClick(e) {
    const act = e.target.dataset && e.target.dataset.act, blk = blockOf(e.target);
    list.querySelectorAll('.blk.sel').forEach(b => b.classList.remove('sel'));   // a tap selects a block, so that its buttons show on a phone
    if (!blk || frozen()) return;
    blk.classList.add('sel');
    if (!act) {
      if (blk._mode === 'gap') {                                 // a gap becomes a place to write
        blk._mode = 'wys';
        blk._wasGap = true;
        blk._piece = Object.assign({}, blk._piece, { kind: 'text' });
        blk.dataset.kind = 'text';
        blk.firstChild.innerHTML = '<p></p>';
        leaves(blk).forEach(l => editable(l));
        focusBlock(blk);
      }
      return;
    }
    const row = blk.nextElementSibling && blk.nextElementSibling.classList.contains('ed-add') && blk.nextElementSibling;
    if (row) row.remove();
    if (act === 'add') { if (!row) list.insertBefore(addRow(blk), blk.nextSibling); return; }
    const prev = blk.previousElementSibling, next = blk.nextElementSibling;
    if (act === 'up' && prev) list.insertBefore(blk, prev);
    if (act === 'down' && next) list.insertBefore(next, blk);
    if (act === 'del') {
      removed = { blk: blk, next: next };
      blk.remove();
      status('Removed. ');
      const undo = el('a', '', 'Put it back');
      undo.href = '#';
      undo.onclick = ev => { ev.preventDefault(); list.insertBefore(removed.blk, removed.next && removed.next.parentNode === list ? removed.next : null); status(''); };
      statusEl.appendChild(undo);
    }
  }

  // ---------- passage from a post

  function picker(anchor) {
    const old = document.querySelector('.ed-pick');
    if (old) old.remove();
    const box = el('div', 'ed-pick'), head = el('div', 'ed-pickhead'), q = el('input'), close = button('', 'Close'), out = el('div', 'ed-posts');
    q.type = 'text';
    q.placeholder = 'Search his posts';
    head.appendChild(q);
    head.appendChild(close);
    box.appendChild(head);
    box.appendChild(el('p', 'ed-hint', 'Select words in a post to take only that part.'));
    box.appendChild(out);
    document.body.appendChild(box);
    close.onclick = () => box.remove();
    box.onkeydown = e => { if (e.key === 'Escape') box.remove(); };
    const day = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    function show() {
      const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
      const hits = window.POSTS.filter(p => words.every(w => p.s.indexOf(w) > -1)).sort((a, b) => b.l - a.l).slice(0, 40);
      out.textContent = '';
      if (!hits.length) out.appendChild(el('p', 'ed-hint', 'No post has these words.'));
      hits.forEach(p => {
        const card = el('div', 'ed-post'), text = el('div', 'ed-posttext'), foot = el('div', 'ed-postfoot'), add = button('', 'Add this post');
        p.p.forEach((part, k) => { if (k) text.appendChild(el('hr')); text.appendChild(el('div', '', part)); });
        foot.appendChild(el('span', '', day(p.d) + (p.r ? ', a reply' : '') + ', ♥ ' + p.l));
        foot.appendChild(add);
        card.appendChild(text);
        card.appendChild(foot);
        out.appendChild(card);
        const chosen = () => { const s = getSelection(); return s.rangeCount && !s.isCollapsed && text.contains(s.anchorNode) && text.contains(s.focusNode) ? s.toString() : ''; };
        add.onmousedown = e => e.preventDefault();
        card.onmouseup = card.onkeyup = card.ontouchend = () => setTimeout(() => { add.textContent = chosen() ? 'Add the selected words' : 'Add this post'; }, 0);
        add.onclick = () => {
          if (frozen()) return;
          add.disabled = true;
          const asked = api('POST', { action: 'quote', id: p.i, text: chosen() }).then(r => {
            adds = adds.filter(a => a !== asked);
            add.disabled = false;
            if (r.status !== 200) { add.textContent = r.data.error; return false; }
            const blk = mount(r.data.piece, -1);
            list.insertBefore(blk, anchor && anchor.parentNode === list ? anchor.nextSibling : null);
            anchor = blk;
            add.textContent = 'Added';
            blk.scrollIntoView({ block: 'nearest' });
            return true;
          });
          adds.push(asked);
        };
      });
    }
    function ready() { window.POSTS.forEach(p => { p.s = p.s || p.p.join('\n').toLowerCase(); }); q.oninput = show; show(); q.focus(); }
    if (window.POSTS) ready(); else { const s = el('script'); s.src = 'posts.js'; s.onload = ready; document.body.appendChild(s); }
  }

  // ---------- the bar: bold, italic, link, save

  function status(text, bad) { statusEl.textContent = text; statusEl.classList.toggle('bad', !!bad); }
  function faults(items) {
    faultsEl.textContent = '';
    faultsEl.hidden = !items.length;
    items.forEach(f => faultsEl.appendChild(el('p', '', f)));
  }
  function format(cmd) {
    const s = getSelection(), leaf = s.rangeCount && leafOf(s.anchorNode);
    if (leaf && leaf.contentEditable === 'true' && !frozen()) document.execCommand(cmd);
  }
  function linkStart() {
    const s = getSelection(), leaf = s.rangeCount && leafOf(s.anchorNode);
    if (!leaf || leaf.contentEditable !== 'true' || frozen()) return;
    savedRange = s.getRangeAt(0).cloneRange();
    const a = (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement).closest('a');
    linkA = a && leaf.contains(a) ? a : null;
    linkRow.hidden = false;
    linkRow.firstChild.value = a ? a.getAttribute('href') : '';
    linkRow.firstChild.focus();
  }
  function linkDone() {
    const url = linkRow.firstChild.value.trim().replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29');
    if (/^(javascript|data|vbscript):/i.test(url)) { status('This address cannot be a link.', true); return; }
    linkRow.hidden = true;
    if (!savedRange || frozen()) return;
    if (linkA) {                                   // the caret was in a link: change its address, or take the link away and keep its words
      if (url) linkA.setAttribute('href', url); else linkA.replaceWith.apply(linkA, [].slice.call(linkA.childNodes));
      linkA = savedRange = null;
      return;
    }
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(savedRange);
    if (!url) document.execCommand('unlink');
    else if (savedRange.collapsed) { const a = el('a', '', url); a.setAttribute('href', url); savedRange.insertNode(a); } else document.execCommand('createLink', false, url);
    savedRange = null;
  }

  function topMd() {
    const title = titleEl.textContent.replace(/\s+/g, ' ').trim();
    if (!S.path) return '---\ntitle: ' + title + '\ngroup: ' + groupEl.value + '\norder: ' + (orderEl.value || 99) + '\n---';
    let src = S.top.src;
    const set = (k, v) => { const re = new RegExp('^' + k + ':.*$', 'm'); src = re.test(src) ? src.replace(re, () => k + ': ' + v) : src.replace(/\n---$/, () => '\n' + k + ': ' + v + '\n---'); };
    if (title !== (S.meta.title || '')) set('title', title);
    if (groupEl && groupEl.value !== S.meta.group) set('group', groupEl.value);
    if (orderEl && orderEl.value !== (S.meta.order || '')) set('order', orderEl.value || 99);
    return src;
  }

  function serialise() {
    const blks = [].filter.call(list.children, b => b.classList.contains('blk')), out = [];
    let same = blks.length === S.count;
    blks.forEach((b, k) => {
      const md = toMd(b, false);
      if (b._i !== k) same = false;
      if (md.trim()) out.push({ md: md, sep: b._piece.sep }); else same = false;
    });
    let text = topMd() + (out.length ? (same ? S.top.sep : '\n\n') : '\n');
    out.forEach((o, k) => { text += o.md + (same ? o.sep : k < out.length - 1 ? '\n\n' : '\n'); });
    return text;
  }

  function save() {
    if (S.busy) return;
    if (adds.length) {                             // a passage is on its way: it goes into this save
      S.busy = true;
      hold(true);
      status('Saving…');
      Promise.all(adds).then(got => {
        S.busy = false;
        hold(false);
        if (got.every(Boolean)) save(); else status('Not saved: a passage did not arrive. Add it again, or save without it.', true);
      });
      return;
    }
    const title = titleEl.textContent.trim(), path = S.path || 'articles/' + slug(title) + '.md';
    faults([]);
    if (!title || path === 'articles/.md') { status('Give the page a title first.', true); titleEl.focus(); return; }
    if (S.path && serialise() === S.first) { status('Nothing changed.'); return; }
    const content = serialise();
    S.busy = true;
    hold(true);
    status('Saving…');
    api('POST', { action: 'save', path: path, sha: S.sha, content: content }).then(r => {
      S.busy = false;
      hold(false);
      if (r.status !== 200) { status(r.data.error || 'Not saved.', true); faults(r.data.faults || []); return; }
      if (!r.data.commit) { status('Nothing changed.'); return; }
      S.saved = true;
      document.body.classList.add('ed-saved');
      main.querySelectorAll('[contenteditable]').forEach(e => { e.contentEditable = 'false'; });
      main.querySelectorAll('textarea, select, input').forEach(e => { e.disabled = true; });
      status('Saved. The site shows it in about a minute, and this page then loads again.');
      wait(r.data.commit, S.path ? location.pathname : slug(title) + '.html', 0);
    });
  }

  function wait(commit, url, n) {
    if (n > 60) { status('Saved. Load the page again in a minute to see it.'); return; }
    setTimeout(() => fetch(url, { cache: 'no-store' }).then(r => r.ok ? r.text() : '').then(t => {
      const m = t.match(/<meta name="commit" content="([^"]*)"/);
      if (m && m[1] === commit) { sessionStorage.setItem('edWant', commit + ' 0'); location.href = url; } else wait(commit, url, n + 1);
    }, () => wait(commit, url, n + 1)), 3000);
  }

  // ---------- open a page

  function start(d) {
    S = { path: d.path, sha: d.sha || null, meta: d.meta || {}, top: d.pieces[0], count: d.pieces.length - 1 };
    document.body.classList.add('editing');
    main.textContent = '';
    bar = el('div', 'ed-bar');
    const b = button('ed-b', 'B', 'Bold'), i = button('ed-i', 'I', 'Italic'), l = button('ed-l', 'Link', 'Link'), cancel = button('ed-cancel', 'Cancel'), ok = button('ed-save', 'Save');
    statusEl = el('span', 'ed-status');
    statusEl.setAttribute('role', 'status');
    [b, i, l].forEach(x => { x.onmousedown = e => e.preventDefault(); });
    b.onclick = () => format('bold');
    i.onclick = () => format('italic');
    l.onclick = linkStart;
    cancel.onclick = () => location.reload();
    ok.onclick = save;
    [b, i, l, statusEl, cancel, ok].forEach(x => bar.appendChild(x));
    linkRow = el('div', 'ed-link');
    linkRow.hidden = true;
    const url = el('input'), names = el('datalist'), set = button('', 'Set the link');
    url.placeholder = 'A web address, or the name of an article';
    url.setAttribute('list', 'ed-names');
    names.id = 'ed-names';
    document.querySelectorAll('.side .grp:not(.other) a.item').forEach(a => { const o = el('option'); o.value = a.getAttribute('href').replace(/\.html$/, ''); o.label = a.textContent; names.appendChild(o); });
    url.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); linkDone(); } };
    set.onclick = linkDone;
    [url, names, set].forEach(x => linkRow.appendChild(x));
    faultsEl = el('div', 'ed-faults');
    faultsEl.hidden = true;
    titleEl = editable(el('h1', '', S.meta.title || ''), true);
    titleEl.dataset.ph = 'Title';
    titleEl.onkeydown = e => { if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); focusBlock(list.firstElementChild); } };
    main.addEventListener('beforeinput', e => { if (frozen()) e.preventDefault(); }, true);
    [bar, linkRow, faultsEl, titleEl].forEach(x => main.appendChild(x));
    groupEl = orderEl = null;
    if (d.path !== 'home.md') {
      const meta = el('p', 'meta ed-meta'), lab = el('label', '', 'Place in its group ');
      groupEl = el('select');
      d.groups.forEach(g => { const o = el('option', '', g[0].toUpperCase() + g.slice(1)); o.value = g; groupEl.appendChild(o); });
      groupEl.value = S.meta.group || d.groups[0];
      orderEl = el('input');
      orderEl.type = 'number';
      orderEl.min = 1;
      orderEl.value = S.meta.order || '';
      lab.appendChild(orderEl);
      meta.appendChild(groupEl);
      meta.appendChild(lab);
      main.appendChild(meta);
    }
    list = el('div', 'ed-blocks');
    d.pieces.slice(1).forEach((p, k) => list.appendChild(mount(p, k)));
    main.appendChild(list);
    main.appendChild(addRow(null));
    list.addEventListener('keydown', onKey);
    list.addEventListener('paste', onPaste);
    list.addEventListener('click', onClick);
    document.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 's' && S && !S.saved) { e.preventDefault(); save(); } });
    S.first = serialise();
    window.__editor = { serialise: serialise, state: S };
    if (!d.path) titleEl.focus();
    scrollTo(0, 0);
  }

  function open(path) {
    pencil.classList.add('busy');
    api('GET', null, '?path=' + encodeURIComponent(path)).then(r => {
      pencil.classList.remove('busy');
      if (r.status === 401) { localStorage.removeItem('editKey'); location.href = pencil.href; return; }
      if (r.status !== 200) { const old = pencil.querySelector('.ed-note'); if (old) old.remove(); pencil.appendChild(el('span', 'ed-note', ' ' + r.data.error)); return; }
      start(r.data);
    });
  }

  window.addEventListener('beforeunload', e => { if (S && !S.saved && serialise() !== S.first) { e.preventDefault(); e.returnValue = ''; } });
  if (pencil) pencil.addEventListener('click', e => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); if (!S) open(pencil.dataset.path); });

  // The side list: a line that says that editing is on, and a link for a new article.
  const wip = document.querySelector('.side .wip'), other = document.querySelector('.side .grp.other');
  if (wip && other) {
    const on = el('p', 'wip ed-on', 'Editing is on in this browser. '), off = el('a', '', 'Turn it off'), add = el('a', 'item ed-new', '+ New article');
    off.href = add.href = '#';
    off.onclick = e => { e.preventDefault(); localStorage.removeItem('editKey'); location.reload(); };
    add.onclick = e => {
      e.preventDefault();
      if (S) return;
      api('GET', null, '?new=1').then(r => { if (r.status === 200) start(r.data); else if (r.status === 401) { localStorage.removeItem('editKey'); location.reload(); } });
    };
    on.appendChild(off);
    wip.after(on);
    other.appendChild(add);
  }
})();
