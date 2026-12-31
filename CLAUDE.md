# Holographic Pear: the protocol site

This repo is the site of Holographic Pear (@Pear_with_legs on X). This file calls him "the owner". The site is a plain wiki: a side list of all articles, and one page for each article. One Markdown file in `articles/` is one article. `home.md` is the first page. The first articles hold only his own posts, word for word.

## Rules

1. Never write text in the owner's voice. Text outside a quote block is text that the owner wrote, or dictated in the chat. If he asks for a draft, write the draft in the chat. Put it in a file only after he says yes.
2. A quotation of a post is a quote block with a source line (format below). Its words must be one continuous run of that post. Do not correct a typo, do not join two runs, and do not cut words from the middle. For two runs of one post, write two quote blocks.
3. A heading is a label. Keep it short and plain.
4. Run the build and the check before each commit. If one of them reports a fault, do not commit.
5. The site is unlisted. Do not remove the `X-Robots-Tag` header in `vercel.json` or the robots tag in `tools/build.py` unless the owner asks.

## Commands

Python 3.9 or later. There are no packages to install.

| To do this | Run |
|---|---|
| Build the site into `site/` | `python3 tools/build.py` |
| Prove each quotation on the pages | `python3 tools/check_quotes.py` |
| Find posts | `python3 tools/find.py sleep` |
| Read one whole post or thread | `python3 tools/find.py --id <id>` |
| Get the quote block for a part of a post | `python3 tools/find.py --id <id> --from "<first words>" --to "<last words>"` |
| Look at the site | `open site/index.html` |

The build exits with 1 and names the file if a quote block is not exact, if a group is unknown, or if a source line has no link.

## An article file

```markdown
---
title: Feldenkrais
group: sensitivity
order: 1
---

## What it is

> Slow, low effort. Half the effort you're using, then half it again, you're still probably using too much effort.
>
> — [11 Dec 2026](https://x.com/Pear_with_legs/status/2131420136263323699)

## Watch out

*Nothing in the posts yet.*
```

- `group` is one of: `foundations`, `sensitivity`, `building`, `clearing`, `metta and jhana`. The group gives the colour of the article and its place in the list.
- `order` is a number: the place of the article in its group. The numbers start again at 1 in each group.
- The file name is the address. `articles/sleep.md` becomes `/sleep` on the site.
- The four standard headings are "What it is", "How to do it", "What changed" and "Watch out". Other headings are possible. An article with no headings is possible.
- To link to another article, use its file name: `[Metta](metta)`. The build gives the link the address of the page.
- A part with no passage holds the line `*Nothing in the posts yet.*`. The page shows that part as a gap.
- A quote block that has no source line is a normal quote, for example words of another person. The build does not check it.

## Add an article from his posts

1. Run `python3 tools/find.py <words>` and read the hits. The search finds only the exact words, so also search for related words (for sleep: melatonin, CPAP, insomnia). Add `--replies` to include his replies to other people, and `--limit 40` for more hits. If the same post is there two times, use the one with more likes.
2. Make `articles/<name>.md` with the top block. Copy the quote blocks that you want from the output of `tools/find.py`.
3. To use a part of a post, run `tools/find.py` with `--id`, `--from` and `--to`. It prints the quote block for that run. Do not type the words of a post by hand.
4. Run the build and the check. Open `site/<name>.html`.
5. Commit and push to `main`.

## Where things are

| Path | What it holds |
|---|---|
| `articles/` | The articles. Edit these. |
| `home.md` | The first page (the path). Markdown with a `title` in the top block. Its lines are the owner's words from his messages, so they are not quote blocks. A line `[PLACEHOLDER — …]` marks a link that he has not given yet. The numbers of its four steps take the colours of four groups, by position, in `src/style.css` (`.home ol > li:nth-child`). |
| `ROADMAP.md` | Things that could come next. The foot of each page links to it. Add an idea as a new heading. |
| `src/` | The look (`style.css`), the side list (`side.js`), the search of the page with all posts (`library.js`) and his profile picture (`pear.jpg`). |
| `data/map.json`, `data/journey.json` | Not on the site now. Claims of the form "X is needed for Y" and dated points, each with a post id and a quote. |
| `data/items.json` | His posts, one item for each post or thread. Made by `tools/prep.py`. Do not edit. |
| `source/community-archive/pear_tweets.json` | The raw export of his posts from the public Community Archive. |
| `tools/posts.py` | The one function that writes a quote block (`md_quote`) and the one that proves it (`found`). |
| `tools/vendor/markdown2.py` | The Markdown library (MIT licence). Do not edit. |
| `site/` | The built pages. Not in git. |
| `checks/` | The scripts that take screenshots of the pages at two window sizes. The pictures go to `checks-out/`. Needs Node and a Chrome. Not necessary for an article change. |

## The side list

Each article shows in the side list under its group, by `order`. The line "Last changed" takes the date of the last commit. The link "See what changed" beside it goes to the commits page of the repo on GitHub, and the link "See the roadmap" in the foot of each page goes to `ROADMAP.md` there. The pencil "Edit this page" under each title opens the Markdown file of that page in the editor of GitHub. A person with no write access gets a copy of the repo there and sends the change as a pull request. All three use the address in `REPO` in `tools/build.py`. If the repo moves to another account, change that address.

## Newer posts

`data/items.json` holds his posts up to 29 December 2026. `tools/pull_posts.py` brings newer posts from the Community Archive, which gets his posts from his own upload. It needs `python3 -m pip install duckdb`. After it, run `python3 tools/prep.py`, then the build and the check.

## How the site publishes

Vercel runs `python3 tools/build.py` on each push to `main` and serves `site/` (settings in `vercel.json`). If the build reports a fault, the push does not publish and the earlier version stays.
