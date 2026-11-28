// SPDX-License-Identifier: MIT
//
// Shared keybox verification for check-keybox.cjs / install-keybox.cjs.
//
// Play Integrity pins Google's *genuine* attestation root PUBLIC KEY, so a chain
// is acceptable only when its root's SubjectPublicKeyInfo hash matches a
// published Google root key, every link carries a valid signature, and the root
// is validly self-signed.  Pinning the root *certificate fingerprint* is wrong:
// Google ships multiple root-cert generations (different serial/validity) sharing
// one key pair — the hardware root f92009e853b6b045 exists as both serial
// F1C172A699EAF51D (2022-2042, fp CE:DB:1C:B6...) and serial D50FF25BA3F2D6B3
// (2019-2034, fp 1E:F1:A0:4B...).  Factory keyboxes chain to the older cert, so an
// fp-pin falsely rejects them.  The subject string alone is also not enough: a
// forger can copy "serialNumber=f92009e853b6b045" onto a self-signed cert bearing
// their OWN key, but then the self-signature will not verify under Google's
// public key — the SPKI pin plus the self-signed check rejects that.

const { execFileSync } = require('child_process');
const crypto = require('crypto');

// SHA-256 of the SubjectPublicKeyInfo DER of Google's genuine attestation roots
// (android.googleapis.com/attestation/root): the RSA hardware root
// (serialNumber=f92009e853b6b045) and the EC root (CN=Key Attestation CA1).
const GENUINE_ROOT_SPKI256 = new Set([
  'feb2ea7551ee316ed4bb443c8293b884dbfdea40b603ee3e4f4a897e4580fbae',
  '3ee44512a1af2beb39c889490c60ea3f82e43f5d5a5532f5ab9419f676cd07ec',
]);

function spkiSha256(cert) {
  const der = cert.publicKey.export({ type: 'spki', format: 'der' });
  return crypto.createHash('sha256').update(der).digest('hex');
}

function curl(url, proxy) {
  const args = ['-sL', '-m', '60', '--tlsv1.2', '-A', 'keylens-verify'];
  if (proxy) args.push('-x', proxy);
  args.push(url);
  return execFileSync('curl', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function certsFromPem(pem) {
  const der = pem.replace(/-----(BEGIN|END) CERTIFICATE-----/g, '').replace(/\s+/g, '');
  return new crypto.X509Certificate(Buffer.from(der, 'base64'));
}

// Extend the pin set with whatever Google currently publishes (handles root
// rotation).  Network failure is non-fatal: the hardcoded pins still apply.
function liveRootSpki(proxy) {
  const spkis = new Set();
  try {
    const arr = JSON.parse(curl('https://android.googleapis.com/attestation/root', proxy));
    for (const pem of arr) {
      try {
        spkis.add(spkiSha256(certsFromPem(pem)));
      } catch {}
    }
  } catch {}
  return spkis;
}

function parseKeybox(xml) {
  const blocks = [...xml.matchAll(/<Key\s+algorithm="([^"]+)">([\s\S]*?)<\/Key>/g)];
  return blocks.map(([, algorithm, body]) => {
    const keyPem = (body.match(/<PrivateKey[^>]*>([\s\S]*?)<\/PrivateKey>/) || [])[1] || '';
    const certPem = [...body.matchAll(/<Certificate(?:\s+[^>]*)?>([\s\S]*?)<\/Certificate>/g)].map((m) => m[1]);
    const certs = certPem.map(certsFromPem);
    return { algorithm, keyPem, certs };
  });
}

function verifyBlock(block, rootSpkiPins) {
  const { algorithm, keyPem, certs } = block;
  const res = {
    algorithm,
    certCount: certs.length,
    keyMatches: false,
    chainValid: false,
    rootSelfSigned: false,
    rootFp: '',
    rootSpki: '',
    googleRoot: false,
    notAfter: 0,
    serials: [],
  };
  if (certs.length === 0) return res;
  const leaf = certs[0];
  const root = certs[certs.length - 1];
  res.notAfter = Date.parse(leaf.validTo);
  res.serials = certs.map((c) => c.serialNumber);
  res.rootFp = root.fingerprint256;
  res.rootSpki = spkiSha256(root);

  try {
    const lines = keyPem.split('\n').map((l) => l.trim()).filter(Boolean);
    res.keyMatches = leaf.checkPrivateKey(crypto.createPrivateKey(lines.join('\n') + '\n'));
  } catch {
    res.keyMatches = false;
  }

  let chainValid = true;
  for (let i = 0; i + 1 < certs.length; i++) {
    try {
      if (!certs[i].verify(certs[i + 1].publicKey)) chainValid = false;
    } catch {
      chainValid = false;
    }
  }
  res.chainValid = chainValid;
  try {
    res.rootSelfSigned = root.verify(root.publicKey);
  } catch {
    res.rootSelfSigned = false;
  }

  res.googleRoot = chainValid && res.rootSelfSigned && rootSpkiPins.has(res.rootSpki);
  return res;
}

// Returns { blocks, googleRoot, notAfter, rootSpkiPins, liveFetch }.
function verifyKeybox(xml, { proxy } = {}) {
  const live = liveRootSpki(proxy);
  const rootSpkiPins = new Set([...GENUINE_ROOT_SPKI256, ...live]);
  const blocks = parseKeybox(xml).map((b) => verifyBlock(b, rootSpkiPins));
  const googleRoot = blocks.some((b) => b.googleRoot);
  const notAfter = blocks.reduce((m, b) => Math.max(m, b.notAfter), 0);
  return { blocks, googleRoot, notAfter, rootSpkiPins, liveFetch: live.size > 0 };
}

// Check serials against Google's public revocation list.  Returns
// { checked, revoked:[serials], total } ; checked=false when the list could not
// be fetched (network).  The public list is partial — Play also keeps a private
// CRL — so a clean result here is necessary but not sufficient.
function checkRevocation(serials, proxy) {
  let entries;
  try {
    entries = JSON.parse(curl('https://android.googleapis.com/attestation/status', proxy)).entries || {};
  } catch {
    return { checked: false, revoked: [], total: 0 };
  }
  const lower = new Set(Object.keys(entries).map((k) => k.toLowerCase()));
  const revoked = serials.filter((s) => lower.has(String(s).toLowerCase()));
  return { checked: true, revoked, total: Object.keys(entries).length };
}

module.exports = {
  GENUINE_ROOT_SPKI256,
  spkiSha256,
  parseKeybox,
  verifyKeybox,
  verifyBlock,
  checkRevocation,
  liveRootSpki,
};