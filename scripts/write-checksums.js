'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..'), directory = path.join(root, 'dist');
const files = fs.readdirSync(directory).filter(file => file !== 'SHA256SUMS.txt' && !file.endsWith('.sha256')).sort();
const lines = files.map(file => `${crypto.createHash('sha256').update(fs.readFileSync(path.join(directory, file))).digest('hex')}  ${file}`);
fs.writeFileSync(path.join(directory, 'SHA256SUMS.txt'), lines.join('\n') + '\n');
console.log('Wrote checksums for ' + files.length + ' release files.');
