/*
 * sboard codec (shared by the server and the pad): hashing, base64, the raster run-length codec and the source wire format.
 *
 * A source is an immutable piece of segment content, kept in the segment source buffer under its id:
 *   raster  { t: 'r', w, h, data: Uint8ClampedArray (RGBA, straight alpha) }
 *   object  { t: 'o', mime, name, role, data: Uint8Array }     segObj content or an attachment (role 'segobj' | 'attachment')
 *
 * Wire / storage text of a source:
 *   r:<base64 of RLE raster>                  RLE: "SBR1" u32le w, u32le h, then runs (see rleEncode)
 *   o:<mime>:<name>:<role>:<base64 bytes>      mime / name / role are URI-encoded
 * Ids: "n" + hash of the text (content-addressed NEW sources), "d" + hash of a recipe (derived rasters, see history.js).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SBCodec = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const te = new TextEncoder(), td = new TextDecoder();

  function hashBytes(u8) {
    let h1 = 0x811c9dc5 | 0, h2 = 0x9747b28c | 0;
    for (let i = 0; i < u8.length; i++) {
      const b = u8[i];
      h1 = Math.imul(h1 ^ b, 16777619);
      h2 = Math.imul(h2 ^ b, 0x5bd1e995); h2 ^= h2 >>> 15;
    }
    h1 = Math.imul(h1 ^ (u8.length & 0xffff), 16777619);
    h2 = Math.imul(h2 ^ (u8.length >>> 16), 0x5bd1e995);
    return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
  }
  const hashStr = s => hashBytes(te.encode(String(s)));

  function b64encode(u8) {
    if (typeof Buffer !== 'undefined') return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('base64');
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function b64decode(s) {
    if (typeof Buffer !== 'undefined') { const b = Buffer.from(s, 'base64'); return new Uint8Array(b.buffer, b.byteOffset, b.byteLength); }
    const bin = atob(s), u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  /* ---------------- raster RLE ----------------
     After the 12-byte header the pixels (row-major, 32-bit RGBA) come as runs. Each run starts with a varint n:
       n even: a repeat run of n/2 pixels, followed by that one pixel (4 bytes)
       n odd:  a literal run of (n-1)/2 pixels, followed by their bytes */
  function pushVar(out, n) { while (n >= 0x80) { out.push((n & 0x7f) | 0x80); n = Math.floor(n / 128); } out.push(n); }
  function rleEncode(r) {
    const px = new Uint32Array(r.data.buffer.slice(r.data.byteOffset, r.data.byteOffset + r.w * r.h * 4));
    const out = [0x53, 0x42, 0x52, 0x31];
    const u32 = v => out.push(v & 255, v >>> 8 & 255, v >>> 16 & 255, v >>> 24 & 255);
    u32(r.w); u32(r.h);
    const N = px.length, bytes = new Uint8Array(px.buffer);
    let i = 0;
    while (i < N) {
      let j = i + 1;
      while (j < N && px[j] === px[i]) j++;
      if (j - i >= 3 || j === N && j - i >= 2) { pushVar(out, (j - i) * 2); for (let k = 0; k < 4; k++) out.push(bytes[i * 4 + k]); i = j; continue; }
      // literal: until a repeat of 3 starts
      let e = i + 1;
      while (e < N && !(e + 2 < N && px[e] === px[e + 1] && px[e] === px[e + 2])) e++;
      pushVar(out, (e - i) * 2 + 1);
      for (let k = i * 4; k < e * 4; k++) out.push(bytes[k]);
      i = e;
    }
    return Uint8Array.from(out);
  }
  function rleDecode(u8) {
    if (u8[0] !== 0x53 || u8[1] !== 0x42 || u8[2] !== 0x52 || u8[3] !== 0x31) throw new Error('not an sboard raster');
    const rd = o => (u8[o] | u8[o + 1] << 8 | u8[o + 2] << 16 | u8[o + 3] << 24) >>> 0;
    const w = rd(4), h = rd(8);
    if (w * h > 1 << 28) throw new Error('raster too large');
    const data = new Uint8ClampedArray(w * h * 4);
    let p = 12, o = 0;
    while (p < u8.length && o < data.length) {
      let n = 0, mul = 1, b;
      do { b = u8[p++]; n += (b & 0x7f) * mul; mul *= 128; } while (b & 0x80);
      const cnt = Math.floor(n / 2);
      if (n % 2 === 0) {
        const a = u8[p], bb = u8[p + 1], c = u8[p + 2], d = u8[p + 3]; p += 4;
        for (let k = 0; k < cnt && o < data.length; k++) { data[o++] = a; data[o++] = bb; data[o++] = c; data[o++] = d; }
      } else { data.set(u8.subarray(p, p + cnt * 4), o); p += cnt * 4; o += cnt * 4; }
    }
    return { t: 'r', w, h, data };
  }

  function encodeSource(s) {
    if (s.t === 'r') return 'r:' + b64encode(rleEncode(s));
    if (s.t === 'o') return 'o:' + [s.mime, s.name, s.role || 'segobj'].map(encodeURIComponent).join(':') + ':' + b64encode(s.data);
    throw new Error('bad source');
  }
  function decodeSource(text) {
    text = String(text);
    if (text.startsWith('r:')) return rleDecode(b64decode(text.slice(2)));
    if (text.startsWith('o:')) {
      const p = text.split(':');
      if (p.length < 5) throw new Error('bad object source');
      return { t: 'o', mime: decodeURIComponent(p[1]), name: decodeURIComponent(p[2]), role: decodeURIComponent(p[3]), data: b64decode(p.slice(4).join(':')) };
    }
    throw new Error('bad source text');
  }
  const newSourceId = text => 'n' + hashStr(text);
  const utf8 = { encode: s => te.encode(s), decode: u8 => td.decode(u8) };
  return { hashBytes, hashStr, b64encode, b64decode, rleEncode, rleDecode, encodeSource, decodeSource, newSourceId, utf8 };
});
