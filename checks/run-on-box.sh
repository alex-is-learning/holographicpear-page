#!/bin/bash
# The builder's own wrapper. From the Mac: send site/ to the machine with the ssh name `box`, take the screenshots there, bring them back to checks-out/.
REPO=$(cd "$(dirname "$0")/.." && pwd)
DEST=${DEST:-builds/pear-site-check}
ssh box "mkdir -p ~/$DEST && cd ~/$DEST && rm -rf site out && { [ -d node_modules/puppeteer-core ] || npm i --silent puppeteer-core; }" || exit 2
rsync -a --exclude .vercel "$REPO/site/" box:$DEST/site/ && rsync -a "$REPO/checks/shots.mjs" box:$DEST/ || exit 2
ssh box "cd ~/$DEST && CHROME=\$(command -v google-chrome || command -v chromium || command -v chromium-browser) node shots.mjs \$HOME/$DEST/site \$HOME/$DEST/out"
RC=$?
mkdir -p "$REPO/checks-out" && rsync -a --delete --exclude editor/ box:$DEST/out/ "$REPO/checks-out/"
exit $RC
