import { createHash, createPublicKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
function derLength(n) {
    if (n < 0x80)
        return Buffer.from([n]);
    const bytes = [];
    for (let v = n; v > 0; v >>= 8)
        bytes.unshift(v & 0xff);
    return Buffer.from([0x80 | bytes.length, ...bytes]);
}
function tlv(tag, ...parts) {
    const body = Buffer.concat(parts);
    return Buffer.concat([Buffer.from([tag]), derLength(body.length), body]);
}
const seq = (...parts) => tlv(0x30, ...parts);
/** INTEGER positif, sans zéro de tête superflu. */
function integer(value) {
    let b = value;
    while (b.length > 1 && b[0] === 0 && !(b[1] & 0x80))
        b = b.subarray(1);
    if (b[0] & 0x80)
        b = Buffer.concat([Buffer.from([0]), b]);
    return tlv(0x02, b);
}
function oid(dotted) {
    const [a, b, ...rest] = dotted.split('.').map(Number);
    const bytes = [40 * a + b];
    for (const part of rest) {
        const chunk = [part & 0x7f];
        for (let v = part >> 7; v > 0; v >>= 7)
            chunk.unshift((v & 0x7f) | 0x80);
        bytes.push(...chunk);
    }
    return tlv(0x06, Buffer.from(bytes));
}
/** UTCTime (dates avant 2050, ce qui couvre une session). */
function utcTime(date) {
    const s = date.toISOString().replace(/[-:T]/g, '').slice(2, 14);
    return tlv(0x17, Buffer.from(`${s}Z`, 'ascii'));
}
const ECDSA_WITH_SHA256 = seq(oid('1.2.840.10045.4.3.2'));
const commonName = (cn) => seq(tlv(0x31, seq(oid('2.5.4.3'), tlv(0x0c, Buffer.from(cn, 'utf8')))));
function pem(label, der) {
    const lines = der.toString('base64').match(/.{1,64}/g) ?? [];
    return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
}
export function createSelfSignedCert(options) {
    // Clé fournie (intervenant : elle reste sur son poste) ou neuve (session : jetable).
    const privateKey = options.privateKey ?? generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
    const publicKey = createPublicKey(privateKey);
    const spki = publicKey.export({ type: 'spki', format: 'der' });
    const name = commonName(options.commonName ?? 'velarys-intervention');
    const serial = randomBytes(16);
    serial[0] &= 0x7f;
    const tbs = seq(tlv(0xa0, integer(Buffer.from([2]))), // version v3
    integer(serial), ECDSA_WITH_SHA256, name, seq(utcTime(options.notBefore), utcTime(options.notAfter)), name, spki);
    // Signature ECDSA encodée en DER (défaut de Node pour une clé EC), comme l'attend X.509.
    const signature = sign('sha256', tbs, privateKey);
    const der = seq(tbs, ECDSA_WITH_SHA256, tlv(0x03, Buffer.from([0]), signature));
    return {
        keyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
        certPem: pem('CERTIFICATE', der),
        sha256: createHash('sha256').update(der).digest('hex'),
        spkiSha256: createHash('sha256').update(spki).digest('hex'),
    };
}
/** Empreinte SHA-256 (hexadécimal) de la clé publique SPKI d'un certificat : ce qu'on épingle d'un intervenant. */
export function spkiSha256(publicKey) {
    return createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex');
}
//# sourceMappingURL=x509.js.map