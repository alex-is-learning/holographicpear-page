# Holographic Pear: the protocol site

A plain wiki made from the posts of Holographic Pear (@Pear_with_legs). One Markdown file in `articles/` is one article on the site. `home.md` is the first page. The site is at https://holographicpear-seed.vercel.app (a draft, not listed in search engines). Each page has a side list of all articles: an article shows there under its `group`, at the place of its `order`.

## Change an article

On the site, click "Edit this page" (the pencil under the title).

- **With an edit link.** Open your edit link one time in a browser. From then on, the pencil in that browser opens the page for editing right on the site: click in a line and write. "Save" publishes the change in about a minute. "+ New article" in the side list starts a new page.
- **Without an edit link.** The pencil opens the file of that page on GitHub. Change it there and commit, and the site shows the change in about a minute.

You can also edit the file in `articles/` on your computer: each change on the `main` branch publishes by itself.

- Lines that start with `>` and end with a date link are a quotation of a post. The build refuses a change if those words are not exactly in that post. In the editor on the site a quotation is locked: you can move it, remove it, or add one from the posts ("Passage from a post"), whole or only the words that you select.
- All other text in the file is yours. Write what you want there.
- `*Nothing in the posts yet.*` marks a part that has no post yet. Replace it with your own text, or with a quotation.

## Add an article with Claude

Open this folder in Claude Code and say what you want. For example: "Add an article on sleep from my posts." The file `CLAUDE.md` gives Claude the rules, the file format and the commands.

## What could come next

See `ROADMAP.md`. The foot of each page links to it.

## Build it on your own computer

```
python3 tools/build.py
python3 tools/check_quotes.py
open site/index.html
```

Python 3.9 or later. No packages to install.

## The editor on the site

The edit link is the site address with a key at the end: `https://holographicpear-seed.vercel.app/#key=<key>`. Treat it as a password. The host (Vercel) holds two settings for it, and neither is in this repo:

- `EDIT_KEY`: the key, or more than one with a comma between them. To end a link, remove its key and deploy again.
- `GITHUB_TOKEN`: a fine-grained GitHub token for this one repo with "Contents: Read and write". The site saves with it.

To try the editor on your own computer, run `python3 tools/serve.py` and open the address that it prints. `CLAUDE.md` has the detail.

## The visitor counter

The build can add GoatCounter, a visitor counter with no cookies. It is off until the host has the site code of a GoatCounter account in the variable `GOATCOUNTER`. When it is on, it does not count a browser that has an edit key. To keep the visits of another browser of yours out of the count, open https://holographicpear-seed.vercel.app/#toggle-goatcounter one time in that browser.

## Where the posts come from

His own upload to the Community Archive (community-archive.org), export of 30 December 2026. `tools/pull_posts.py` brings newer posts.
