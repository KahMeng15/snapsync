// List DLL imports of a PE file (minimal parser). Usage: node pe-imports.js <file.dll|exe>
const fs = require('fs');
const file = process.argv[2];
const b = fs.readFileSync(file);
const peOff = b.readUInt32LE(0x3c);
const magic = b.readUInt16LE(peOff + 0x18);
const numSections = b.readUInt16LE(peOff + 6);
const optHeaderSize = b.readUInt16LE(peOff + 0x14);
const secStart = peOff + 0x18 + optHeaderSize;
const ddStart = peOff + 0x18 + (magic === 0x20b ? 0x70 : 0x60);
const importRva = b.readUInt32LE(ddStart + 8);

function rvaToOff(rva) {
  for (let i = 0; i < numSections; i++) {
    const s = secStart + i * 40;
    const va = b.readUInt32LE(s + 12), size = b.readUInt32LE(s + 8), raw = b.readUInt32LE(s + 20);
    if (rva >= va && rva < va + size) return raw + (rva - va);
  }
  return null;
}

const names = [];
let off = rvaToOff(importRva);
if (off == null) { console.log('(cannot map rva)'); process.exit(0); }
while (true) {
  const nameRva = b.readUInt32LE(off + 12);
  if (!nameRva) break;
  const nOff = rvaToOff(nameRva);
  let end = nOff;
  while (b[end] !== 0) end++;
  names.push(b.toString('ascii', nOff, end));
  off += 20;
}
console.log(names.join('\n'));
