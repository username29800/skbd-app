#!/usr/bin/env node
'use strict';
// Builds the input end into ONE self-contained html file: public/index.html (every script inlined)
const fs = require('fs');
const path = require('path');
const src = path.join(__dirname, 'client', 'index.src.html');
const out = path.join(__dirname, 'public', 'index.html');
function build() {
  const html = fs.readFileSync(src, 'utf8').replace(/<script src="([^"]+)"><\/script>/g, (m, rel) => {
    const code = fs.readFileSync(path.join(path.dirname(src), rel), 'utf8').replace(/<\/script/gi, '<\\/script');
    return `<script>/* ${path.basename(rel)} */\n${code}\n</script>`;
  });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, html);
  return html;
}
if (require.main === module) { const html = build(); console.log(`built ${path.relative(__dirname, out)} (${(html.length / 1024).toFixed(1)} KiB)`); }
module.exports = { build };
