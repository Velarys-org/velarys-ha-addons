import { createSelfSignedCert, type SessionCert } from '@velarys/hub-api';

/**
 * Certificat TLS jetable d'une session d'intervention : ECDSA P-256, auto-signé, valable le temps
 * de la session. Aucune autorité de certification : le poste de Velarys n'accepte que l'empreinte
 * SHA-256 de ce certificat précis, que le hub signe avec sa clé d'enrôlement. Le chiffrement se
 * termine donc ici, sur le hub, et pas chez le transporteur du tunnel. L'encodage X.509 vit dans le
 * contrat (`x509.ts`), partagé avec le poste des intervenants.
 */
export type { SessionCert };

export function createSessionCert(options: { notBefore: Date; notAfter: Date; commonName?: string }): SessionCert {
  return createSelfSignedCert(options);
}
