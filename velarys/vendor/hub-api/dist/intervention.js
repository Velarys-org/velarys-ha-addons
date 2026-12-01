import { sign, verify } from 'node:crypto';
export function canonicalInterventionStatement(s) {
    return ['velarys.intervention/1', s.hubId, s.sessionId, s.certSha256.toLowerCase(), s.expiresAt].join('\n');
}
/** Signature Ed25519 de la déclaration, en base64url (86 caractères). */
export function signInterventionStatement(privateKey, s) {
    return sign(null, Buffer.from(canonicalInterventionStatement(s), 'utf8'), privateKey).toString('base64url');
}
export function verifyInterventionStatement(publicKey, s, signature) {
    try {
        return verify(null, Buffer.from(canonicalInterventionStatement(s), 'utf8'), publicKey, Buffer.from(signature, 'base64url'));
    }
    catch {
        return false;
    }
}
/** `kind` HPKE (données associées) du relevé d'activité de la session. */
export const interventionActivityKind = (sessionId) => `intervention-activity:${sessionId}`;
/** `kind` HPKE (données associées) du mot de passe de la session : l'enveloppe ne s'ouvre qu'ici. */
export const interventionPasswordKind = (sessionId) => `intervention-password:${sessionId}`;
//# sourceMappingURL=intervention.js.map