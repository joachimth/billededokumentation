// Læser optagelsestid og position fra billedets EXIF. Virker for både JPEG og HEIC,
// fordi begge formater har en TIFF-blok efter teksten "Exif\0\0".
const HEAD = 256 * 1024;

export async function readExif(file) {
  try {
    const head = new Uint8Array(await file.slice(0, HEAD).arrayBuffer());
    let found = parse(head);
    const jpeg = head[0] === 0xff && head[1] === 0xd8;
    // I HEIC kan blokken ligge hvor som helst i filen.
    if (!found && !jpeg && file.size > HEAD) found = parse(new Uint8Array(await file.arrayBuffer()));
    return found ?? {};
  } catch (err) {
    console.warn('EXIF kunne ikke læses', err);
    return {};
  }
}

function parse(bytes) {
  for (let i = bytes.indexOf(0x45); i >= 0 && i < bytes.length - 14; i = bytes.indexOf(0x45, i + 1)) {
    if (bytes[i + 1] !== 0x78 || bytes[i + 2] !== 0x69 || bytes[i + 3] !== 0x66 || bytes[i + 4] || bytes[i + 5]) continue;
    const order = String.fromCharCode(bytes[i + 6], bytes[i + 7]);
    if (order === 'II' || order === 'MM') return parseTiff(new DataView(bytes.buffer, bytes.byteOffset + i + 6), order === 'II');
  }
  return null;
}

function parseTiff(view, little) {
  const u16 = (at) => view.getUint16(at, little);
  const u32 = (at) => view.getUint32(at, little);

  const directory = (at) => {
    const tags = new Map();
    for (let i = 0, n = u16(at); i < n; i++) {
      const entry = at + 2 + i * 12;
      tags.set(u16(entry), entry);
    }
    return tags;
  };
  const text = (entry) => {
    const length = u32(entry + 4);
    const at = length > 4 ? u32(entry + 8) : entry + 8;
    let s = '';
    for (let i = 0; i < length; i++) {
      const c = view.getUint8(at + i);
      if (!c) break;
      s += String.fromCharCode(c);
    }
    return s;
  };
  const degrees = (entry) => {
    const at = u32(entry + 8);
    const [d, m, s] = [0, 8, 16].map((o) => u32(at + o) / (u32(at + o + 4) || 1));
    return d + m / 60 + s / 3600;
  };

  const result = {};
  const main = directory(u32(4));
  if (main.has(0x8769)) {
    const exif = directory(u32(main.get(0x8769) + 8));
    // DateTimeOriginal. Feltet DateTime i hovedblokken kan være en senere redigering og bruges ikke.
    const match = exif.has(0x9003) && /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(text(exif.get(0x9003)));
    if (match && match[1] !== '0000') result.taken = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}`;
  }
  if (main.has(0x8825)) {
    const gps = directory(u32(main.get(0x8825) + 8));
    if ([1, 2, 3, 4].every((tag) => gps.has(tag))) {
      const lat = degrees(gps.get(2)) * (text(gps.get(1)) === 'S' ? -1 : 1);
      const lon = degrees(gps.get(4)) * (text(gps.get(3)) === 'W' ? -1 : 1);
      if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat || lon)) result.gps = [+lat.toFixed(6), +lon.toFixed(6)];
    }
  }
  return result;
}
