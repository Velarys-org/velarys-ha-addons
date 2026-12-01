import { type KeyObject } from 'node:crypto';
/**
 * Déclaration signée d'une session d'intervention (contrat 0.6.0).
 *
 * Le hub chiffre la session lui-même : il présente un certificat TLS jetable, et c'est l'empreinte
 * SHA-256 de ce certificat que le poste de Velarys épingle. Pour que ni le tunnel ni le central ne
 * puissent substituer leur propre certificat, le hub signe cette empreinte avec sa clé
 * d'enrôlement Ed25519 ; le poste de Velarys vérifie la signature avec la clé publique du hub avant
 * de se connecter. La déclaration lie le hub, la session, le certificat et l'échéance.
 */
export interface InterventionStatement {
    hubId: string;
    sessionId: string;
    /** SHA-256 du certificat DER, hexadécimal minuscule. */
    certSha256: string;
    /** Échéance de la session, ISO 8601. */
    expiresAt: string;
}
export declare function canonicalInterventionStatement(s: InterventionStatement): string;
/** Signature Ed25519 de la déclaration, en base64url (86 caractères). */
export declare function signInterventionStatement(privateKey: KeyObject, s: InterventionStatement): string;
export declare function verifyInterventionStatement(publicKey: KeyObject, s: InterventionStatement, signature: string): boolean;
/** `kind` HPKE (données associées) du relevé d'activité de la session. */
export declare const interventionActivityKind: (sessionId: string) => string;
/** `kind` HPKE (données associées) du mot de passe de la session : l'enveloppe ne s'ouvre qu'ici. */
export declare const interventionPasswordKind: (sessionId: string) => string;
