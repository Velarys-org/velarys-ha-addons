import { type ReplyKey, type ReplyVerifyFailure, type WebAuthnAssertion } from './reply-signature.js';
/**
 * Intervenants autorisés sur un hub (contrat 0.6.0), signés par une passkey de gérant.
 *
 * Le hub fait lui-même respecter la liste : son relais n'accepte que les connexions qui présentent
 * (TLS mutuel) une clé listée ici. La liste n'a de valeur que signée par une passkey de gérant
 * épinglée dans l'add-on : un central compromis ne peut ni ajouter quelqu'un, ni rejouer une liste
 * plus ancienne (le hub refuse toute liste émise avant celle qu'il applique).
 */
export declare const TECHNICIAN_LIST_KIND = "velarys.technicians/1";
export interface Technician {
    id: string;
    /** Prénom affiché au client (« Julien, de Velarys »). */
    name: string;
    /** SHA-256 hexadécimal de la clé publique SPKI de l'intervenant (certificat client de `yarn connect`). */
    spkiSha256: string;
}
export interface TechnicianListStatement {
    v: 1;
    kind: typeof TECHNICIAN_LIST_KIND;
    hubId: string;
    issuedAt: string;
    technicians: Technician[];
}
export interface SignedTechnicianList {
    statement: TechnicianListStatement;
    assertion: WebAuthnAssertion;
}
/** Forme canonique : clés dans un ordre fixe, intervenants triés par identifiant. */
export declare function canonicalTechnicianList(s: TechnicianListStatement): string;
export declare function technicianListChallenge(s: TechnicianListStatement): string;
export type TechnicianListFailure = ReplyVerifyFailure | 'not_manager' | 'stale';
/**
 * Vérifie une liste pour ce hub. `appliedIssuedAt` : date de la liste déjà appliquée ; une liste
 * plus ancienne est refusée (rejeu), la même est acceptée (renvoi à chaque battement).
 */
export declare function verifyTechnicianList(signed: SignedTechnicianList, keys: readonly ReplyKey[], expected: {
    hubId: string;
    appliedIssuedAt?: string | null;
}): {
    ok: true;
    key: ReplyKey;
} | {
    ok: false;
    reason: TechnicianListFailure;
};
