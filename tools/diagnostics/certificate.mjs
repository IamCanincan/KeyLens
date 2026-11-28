import { execFile } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { mkdtemp, unlink, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { readBoundedFile } from './input.mjs';

const execute = promisify(execFile);

function parseCertificates(bytes) {
  const text = bytes.toString('latin1').trim();
  if (!text.startsWith('-----BEGIN')) {
    const certificate = new X509Certificate(bytes);
    if (!certificate.raw.equals(bytes)) throw new Error('Unexpected data after DER certificate.');
    return [certificate];
  }
  const block = /-----BEGIN CERTIFICATE-----\s+([A-Za-z0-9+/=\r\n]+)\s+-----END CERTIFICATE-----/g;
  const certificates = [];
  let end = 0;
  for (const match of text.matchAll(block)) {
    if (text.slice(end, match.index).trim() || certificates.length >= 32) throw new Error('Invalid certificate bundle.');
    const encoded = match[1].replace(/[\r\n]/g, '');
    const der = Buffer.from(encoded, 'base64');
    if (der.toString('base64') !== encoded) throw new Error('Invalid PEM encoding.');
    const certificate = new X509Certificate(der);
    if (!certificate.raw.equals(der)) throw new Error('Unexpected data in PEM certificate.');
    certificates.push(certificate);
    end = match.index + match[0].length;
  }
  if (!certificates.length || text.slice(end).trim()) throw new Error('Invalid certificate bundle.');
  return certificates;
}

async function readCertificates(path, label) {
  const bytes = await readBoundedFile(path, label);
  try {
    return parseCertificates(bytes);
  } catch {
    throw new Error(`${label} must contain a DER certificate or up to 32 public PEM certificates.`);
  }
}

async function runVerify(args) {
  try {
    await execute('openssl', args, { timeout: 10_000, windowsHide: true, maxBuffer: 32_768 });
    return { status: 'verified' };
  } catch (error) {
    const verification = /^error (\d+) at (\d+) depth lookup: ([^\r\n]+)/m.exec(error.stderr || '');
    if (verification) {
      const [, code, depth, message] = verification;
      return { status: 'failed', code: Number(code), depth: Number(depth), message };
    }
    const reason = error.code === 'ENOENT' ? 'openssl_unavailable' : 'openssl_failed';
    return { status: 'not_checked', reason };
  }
}

async function verifyCertificates(certificates, roots, now, crl) {
  const directory = await mkdtemp(join(tmpdir(), 'keylens-cert-'));
  const leaf = join(directory, 'leaf.pem');
  const trusted = join(directory, 'trusted.pem');
  const intermediates = join(directory, 'intermediates.pem');
  const crlFile = join(directory, 'revocations.pem');
  try {
    await writeFile(leaf, certificates[0].toString());
    await writeFile(trusted, roots.map(cert => cert.toString()).join(''));
    const args = ['verify', '-attime', String(Math.floor(now / 1000)), '-trusted', trusted];
    if (certificates.length > 1) {
      await writeFile(intermediates, certificates.slice(1).map(cert => cert.toString()).join(''));
      args.push('-untrusted', intermediates);
    }
    const pathValidation = await runVerify([...args, leaf]);
    if (!crl) return { pathValidation, revocation: { status: 'not_checked' } };
    if (pathValidation.status !== 'verified') {
      return { pathValidation, revocation: { status: 'not_checked', reason: 'path_not_verified' } };
    }
    await writeFile(crlFile, crl);
    const result = await runVerify([...args, '-CRLfile', crlFile, '-crl_check', '-crl_check_all', leaf]);
    let status = 'undetermined';
    if (result.status === 'verified') status = 'verified';
    else if (result.code === 23) status = 'revoked'; // X509_V_ERR_CERT_REVOKED
    return { pathValidation, revocation: { ...result, status } };
  } finally {
    for (const path of [leaf, trusted, intermediates, crlFile]) {
      await unlink(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
    await rmdir(directory);
  }
}

export async function inspectCertificates(path, rootPath, crlPath) {
  if (crlPath && !rootPath) throw new Error('CRL checking requires --roots.');
  const certificates = await readCertificates(path, 'Certificate input');
  const now = Date.now();
  const chain = certificates.map(certificate => {
    const { subject, issuer, validFrom, validTo, fingerprint256, ca } = certificate;
    const validity = now < Date.parse(validFrom) ? 'not_yet_valid' : now > Date.parse(validTo) ? 'expired' : 'current';
    return { subject, issuer, valid_from: validFrom, valid_to: validTo, validity, fingerprint_sha256: fingerprint256, is_ca: ca };
  });
  let pathValidation = { status: 'not_checked', reason: 'no_trust_roots' };
  let revocation = { status: 'not_checked' };
  if (rootPath) {
    const roots = await readCertificates(rootPath, 'Trust roots');
    const crl = crlPath ? await readBoundedFile(crlPath, 'CRL input') : undefined;
    ({ pathValidation, revocation } = await verifyCertificates(certificates, roots, now, crl));
  }
  return { schema_version: 1, checked_at: new Date(now).toISOString(), certificates: chain,
    path_validation: pathValidation, revocation };
}
