#!/bin/bash
# From the Mac: send a copy of the repo to the machine with the ssh name `box`, run checks/editor.mjs there, bring the pictures and report.json back to checks-out/editor/.
REPO=$(cd "$(dirname "$0")/.." && pwd)
DEST=${DEST:-builds/pear-site-editor-check}
ssh box "mkdir -p ~/$DEST/clean && cd ~/$DEST && rm -rf out && { [ -d node_modules/puppeteer-core ] || npm i --silent puppeteer-core; }" || exit 2
rsync -a --delete --exclude .git --exclude site --exclude checks-out --exclude .vercel --exclude __pycache__ "$REPO/" box:$DEST/clean/ &&
  rsync -a "$REPO/checks/editor.mjs" box:$DEST/ || exit 2
ssh box "cd ~/$DEST && CHROME=\$(command -v google-chrome || command -v chromium || command -v chromium-browser) node editor.mjs"
RC=$?
mkdir -p "$REPO/checks-out/editor" && rsync -a --delete box:$DEST/out/ "$REPO/checks-out/editor/"
exit $RC
