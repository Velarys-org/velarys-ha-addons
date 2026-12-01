import { type KeyObject } from 'node:crypto';
/**
 * Certificat X.509 auto-signé (contrat 0.6.0), partagé par le hub et le poste de Velarys :
 * - côté hub, le certificat jetable d'une session d'intervention ;
 * - côté intervenant, le certificat client présenté au relais (TLS mutuel), dont la clé reste sur son poste.
 *
 * Certificat TLS jetable d'une session d'intervention : ECDSA P-256, auto-signé, valable le temps
 * de la session. Aucune autorité de certification : le poste de Velarys n'accepte que l'empreinte
 * SHA-256 de ce certificat précis, que le hub signe avec sa clé d'enrôlement. Le chiffrement se
 * termine donc ici, sur le hub, et pas chez le transporteur du tunnel.
 *
 * Encodé en DER à la main (quelques primitives ASN.1) plutôt qu'avec une bibliothèque : Node sait
 * lire un X.509 mais pas en créer, et ce dépôt évite les dépendances dans le chemin de sécurité.
 */
export interface SessionCert {
    keyPem: string;
    certPem: string;
    /** SHA-256 du certificat DER, en hexadécimal minuscule : ce que le poste de Velarys épingle. */
    sha256: string;
    /** SHA-256 de la clé publique SPKI : ce qui identifie un intervenant, quel que soit son certificat. */
    spkiSha256: string;
}
export declare function createSelfSignedCert(options: {
    notBefore: Date;
    notAfter: Date;
    commonName?: string;
    privateKey?: KeyObject;
}): SessionCert;
/** Empreinte SHA-256 (hexadécimal) de la clé publique SPKI d'un certificat : ce qu'on épingle d'un intervenant. */
export declare function spkiSha256(publicKey: KeyObject): string;
