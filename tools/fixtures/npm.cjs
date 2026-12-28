'use strict';

const fs = require('node:fs');

fs.appendFileSync('events', process.argv.slice(2).join(' ') + '\n');
if (process.argv[2] === 'watch') {
  // Rebuilds whenever the file "edit" changes; a build of "broken" fails.
  const read = () => fs.existsSync('edit') ? fs.readFileSync('edit', 'utf8') : '';
  let last = read();
  const rebuild = () => {
    const text = read();
    console.log('\nbuild started...');
    setTimeout(() => {
      if (text.includes('broken')) return console.error('Build failed with 1 error:\n\n\x1b[31m[PARSE_ERROR] \x1b[0mUnexpected token\n    at parse (/tool/parser.js:1:2)');
      fs.appendFileSync('events', 'built ' + text + '\n');
      console.log('built in 300ms.');
    }, 300);
  };
  rebuild();
  setInterval(() => {
    const text = read();
    if (text !== last) {
      last = text;
      rebuild();
    }
  }, 50);
} else {
  if (fs.existsSync('slow-build')) {
    fs.appendFileSync('events', 'slow build\n');
    setInterval(() => {}, 1000);
    return;
  }
  if (fs.existsSync('broken-pack')) {
    console.error('\x1b[31mInvalid pack\x1b[39m\n    at compile (/tool/packs.js:1:2)');
    process.exit(3);
  }
  fs.mkdirSync('output with spaces', { recursive: true });
}
