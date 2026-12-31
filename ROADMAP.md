# Roadmap

This is a draft right now. If it's useful, here's what could come next.

## Come up on Google

Right now the site tells search engines not to list it. Turn that off, and it can come up when someone googles the Feldenkrais method, with the article pages coming up too.

To do it: take out the `X-Robots-Tag` header in `vercel.json` and the robots tag in `tools/build.py`, then add a sitemap and a short description for each page.

## Edit right on the page

Right now the pencil on each page opens that page's file on GitHub, and you edit the Markdown there. Better would be to edit in place: see the whole post and change lines as they look on the page.
