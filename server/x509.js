'use strict';
/*
 * A local certificate authority for the output end's HTTPS, with no tool beyond node itself (no openssl needed, so it
 * works the same on Windows).
 *
 *   data/tls/ca.crt      the sboard local CA's certificate (public): install it once on each device, and every
 *                        certificate this server makes is trusted there (also served at /ca.crt)
 *   data/tls/ca-key.pem  the CA's private key (stays on the server, mode 0600)
 *   data/tls/cert.pem    the server certificate, issued by the CA for every name and address the server answers on
 *   data/tls/key.pem     its key
 *
 * The server certificate is made again (by the same CA, so devices need nothing new) when its names change (a new LAN
 * address, SB_TLS_HOSTS) or it nears its end. Certificates are X.509 v3, RSA 2048, SHA-256, written here in DER.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

/* ---------------- DER ---------------- */
function len(n) {
  if (n < 0x80) return Buffer.from([n]);
  const b = []; while (n) { b.unshift(n & 0xff); n >>>= 8; }
  return Buffer.from([0x80 | b.length].concat(b));
}
const tlv = (tag, ...parts) => { const body = Buffer.concat(parts.map(p => Buffer.isBuffer(p) ? p : Buffer.from(p))); return Buffer.concat([Buffer.from([tag]), len(body.length), body]); };
const seq = (...p) => tlv(0x30, ...p);
const set = (...p) => tlv(0x31, ...p);
const intBytes = b => { b = Buffer.from(b); let k = 0; while (k < b.length - 1 && b[k] === 0) k++; b = b.subarray(k); return tlv(0x02, b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b); };
const int = n => { const b = []; do { b.unshift(n & 0xff); n = Math.floor(n / 256); } while (n); return intBytes(Buffer.from(b)); };
function oid(s) {
  const p = s.split('.').map(Number), out = [40 * p[0] + p[1]];
  for (const n of p.slice(2)) { const b = [n & 0x7f]; let v = Math.floor(n / 128); while (v) { b.unshift(0x80 | (v & 0x7f)); v = Math.floor(v / 128); } out.push(...b); }
  return tlv(0x06, Buffer.from(out));
}
const utf8 = s => tlv(0x0c, Buffer.from(s, 'utf8'));
const bool = v => tlv(0x01, Buffer.from([v ? 0xff : 0]));
const octets = b => tlv(0x04, b);
const bits = (b, unused) => tlv(0x03, Buffer.from([unused || 0]), b);
const explicit = (n, inner) => tlv(0xa0 + n, inner);
function time(d) { // UTCTime until 2049, GeneralizedTime after (RFC 5280)
  const z = n => String(n).padStart(2, '0');
  const t = `${z(d.getUTCMonth() + 1)}${z(d.getUTCDate())}${z(d.getUTCHours())}${z(d.getUTCMinutes())}${z(d.getUTCSeconds())}Z`;
  const y = d.getUTCFullYear();
  return y < 2050 ? tlv(0x17, Buffer.from(String(y).slice(2) + t)) : tlv(0x18, Buffer.from(y + t));
}
const name = cn => seq(set(seq(oid('2.5.4.3'), utf8(cn))), set(seq(oid('2.5.4.10'), utf8('sboard'))));
const ext = (id, critical, value) => critical ? seq(oid(id), bool(true), octets(value)) : seq(oid(id), octets(value));
const SHA256_RSA = seq(oid('1.2.840.113549.1.1.11'), tlv(0x05));
const keyId = pub => crypto.createHash('sha1').update(pub.export({ type: 'spki', format: 'der' })).digest();

/** names (DNS) and addresses (IP) -> the subjectAltName extension value */
function altNames(hosts) {
  const items = [];
  for (const h of hosts) {
    if (require('net').isIPv4(h)) items.push(tlv(0x87, Buffer.from(h.split('.').map(Number))));
    else if (require('net').isIPv6(h)) {
      const full = h.includes('::') ? (() => { const [a, b] = h.split('::'); const A = a ? a.split(':') : [], B = b ? b.split(':') : []; return A.concat(Array(8 - A.length - B.length).fill('0'), B); })() : h.split(':');
      items.push(tlv(0x87, Buffer.from(full.flatMap(x => { const v = parseInt(x || '0', 16); return [v >> 8, v & 0xff]; }))));
    } else items.push(tlv(0x82, Buffer.from(h, 'ascii')));
  }
  return seq(...items);
}

/** one certificate: o = { cn, days, ca (bool), hosts, pub, signKey, issuerCn, issuerPub } -> PEM */
function certificate(o) {
  const serial = crypto.randomBytes(16); serial[0] &= 0x7f; serial[0] |= 0x01;
  const now = Date.now(), from = new Date(now - 3600e3), to = new Date(now + o.days * 86400e3);
  const exts = [ext('2.5.29.14', false, octets(keyId(o.pub)))]; // subjectKeyIdentifier
  if (o.ca) {
    exts.push(ext('2.5.29.19', true, seq(bool(true), int(0)))); // basicConstraints: a CA, no CA under it
    exts.push(ext('2.5.29.15', true, bits(Buffer.from([0x06]), 1))); // keyUsage: keyCertSign, cRLSign
  } else {
    exts.push(ext('2.5.29.35', false, seq(tlv(0x80, keyId(o.issuerPub))))); // authorityKeyIdentifier
    exts.push(ext('2.5.29.19', true, seq())); // basicConstraints: not a CA
    exts.push(ext('2.5.29.15', true, bits(Buffer.from([0xa0]), 5))); // keyUsage: digitalSignature, keyEncipherment
    exts.push(ext('2.5.29.37', false, seq(oid('1.3.6.1.5.5.7.3.1')))); // extKeyUsage: serverAuth
    exts.push(ext('2.5.29.17', false, altNames(o.hosts))); // subjectAltName
  }
  const tbs = seq(explicit(0, int(2)), intBytes(serial), SHA256_RSA, name(o.issuerCn || o.cn), seq(time(from), time(to)), name(o.cn),
    o.pub.export({ type: 'spki', format: 'der' }), explicit(3, seq(...exts)));
  const sig = crypto.sign('sha256', tbs, o.signKey);
  const der = seq(tbs, SHA256_RSA, bits(sig));
  return '-----BEGIN CERTIFICATE-----\n' + der.toString('base64').match(/.{1,64}/g).join('\n') + '\n-----END CERTIFICATE-----\n';
}
const newKey = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const pemKey = k => k.export({ type: 'pkcs8', format: 'pem' });

/** the names and addresses this server answers on: localhost, this machine's name, its LAN addresses, SB_TLS_HOSTS */
function serverHosts(extra) {
  const hn = os.hostname().toLowerCase().replace(/[^a-z0-9.-]/g, '');
  const ips = Object.values(os.networkInterfaces()).flat().filter(n => n && !n.internal && (n.family === 'IPv4' || n.family === 4)).map(n => n.address);
  const list = ['localhost', '127.0.0.1', '::1'].concat(hn ? [hn, hn.includes('.') ? null : hn + '.local'] : [], ips, extra || []);
  return Array.from(new Set(list.filter(Boolean).map(s => String(s).trim().toLowerCase()).filter(s => /^[a-z0-9.:*-]{1,253}$/.test(s))));
}

/**
 * The local CA and the server certificate in dir (made or renewed as needed) -> { key, cert, ca, made, files }.
 * hosts: the names the certificate covers (serverHosts()).
 */
function ensureLocalCA(dir, hosts) {
  fs.mkdirSync(dir, { recursive: true });
  const f = n => path.join(dir, n), files = { ca: f('ca.crt'), caKey: f('ca-key.pem'), cert: f('cert.pem'), key: f('key.pem'), hosts: f('hosts.json') };
  const made = [];
  let caCert = null, caKey = null;
  try { caCert = new crypto.X509Certificate(fs.readFileSync(files.ca)); caKey = crypto.createPrivateKey(fs.readFileSync(files.caKey)); if (!caCert.ca || new Date(caCert.validTo) < new Date(Date.now() + 30 * 86400e3)) caCert = null; } catch (e) { caCert = null; }
  if (!caCert) { // a new CA: every device installs it once
    const k = newKey();
    const pem = certificate({ cn: `sboard local CA (${os.hostname()})`, days: 3650, ca: true, pub: k.publicKey, signKey: k.privateKey });
    fs.writeFileSync(files.caKey, pemKey(k.privateKey), { mode: 0o600 });
    fs.writeFileSync(files.ca, pem);
    caCert = new crypto.X509Certificate(pem); caKey = k.privateKey; made.push('ca');
  }
  // the server certificate: issued by this CA, for exactly these names, and not near its end
  let ok = false;
  try {
    const c = new crypto.X509Certificate(fs.readFileSync(files.cert));
    const had = JSON.parse(fs.readFileSync(files.hosts, 'utf8'));
    ok = c.checkIssued(caCert) && c.verify(caCert.publicKey) && new Date(c.validTo) > new Date(Date.now() + 30 * 86400e3) && fs.existsSync(files.key)
      && hosts.every(h => had.includes(h));
  } catch (e) { ok = false; }
  if (!ok) {
    const k = newKey();
    const pem = certificate({ cn: hosts[0] || 'localhost', days: 397, hosts, pub: k.publicKey, signKey: caKey, issuerCn: caCert.subject.split('\n').find(l => l.startsWith('CN=')).slice(3), issuerPub: caCert.publicKey });
    fs.writeFileSync(files.key, pemKey(k.privateKey), { mode: 0o600 });
    fs.writeFileSync(files.cert, pem);
    fs.writeFileSync(files.hosts, JSON.stringify(hosts));
    made.push('cert');
  }
  return { key: fs.readFileSync(files.key), cert: fs.readFileSync(files.cert), ca: fs.readFileSync(files.ca), made, files };
}
/** the CA certificate in DER (what /ca.crt serves: Windows, Android and iOS open it as a certificate to install) */
const caDer = pem => Buffer.from(String(pem).replace(/-----[^-]+-----|\s/g, ''), 'base64');

module.exports = { ensureLocalCA, serverHosts, certificate, caDer };
