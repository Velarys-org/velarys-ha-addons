import { type ReplyKey, type ReplyVerifyFailure, type WebAuthnAssertion } from './reply-signature.js';
/**
 * Intervenants autorisés sur un hub (contrat 0.6.0), signés par une passkey de gérant.
 *
 * Le hub fait lui-même respecter la liste : son relais n'accepte que les connexions qui présentent
 * (TLS mutuel) une clé listée ici. La liste n'a de valeur que signée par une passkey de gérant
 * épinglée dans l'add-on : un central compromis ne peut ni ajouter quelqu'un, ni rejouer une liste
 * plus ancienne (le hub refuse toute liste émise avant celle qu'il applique).
 *
 * Depuis le contrat 0.8.0 (`velarys.technicians/2`), la liste nomme aussi **le tunnel** du hub : le
 * hub ne lance `cloudflared` qu'avec un jeton de ce tunnel-là. Sans cela, un central compromis
 * pouvait remettre, pendant une session ouverte par le client, le jeton d'un tunnel à lui, routé
 * droit vers Home Assistant, sans Access ni relais. `null` : pas de tunnel (central de développement),
 * le hub n'en lance alors aucun.
 */
export declare const TECHNICIAN_LIST_KIND = "velarys.technicians/2";
export interface Technician {
    id: string;
    /** Prénom affiché au client (« Julien, de Velarys »). */
    name: string;
    /** SHA-256 hexadécimal de la clé publique SPKI de l'intervenant (certificat client de `yarn connect`). */
    spkiSha256: string;
}
export interface TechnicianListStatement {
    v: 2;
    kind: typeof TECHNICIAN_LIST_KIND;
    hubId: string;
    /** Identifiant du tunnel Cloudflare du hub, le seul dont le hub acceptera un jeton ; `null` = aucun. */
    tunnelId: string | null;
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
/**
 * Identifiant du tunnel que désigne un jeton de connecteur `cloudflared` : du JSON en base64,
 * `{"a": compte, "t": tunnel, "s": secret}`. `null` si le jeton n'a pas cette forme.
 */
export declare function tunnelIdOfToken(token: string): string | null;
/** Le jeton remis désigne-t-il bien le tunnel nommé par la liste signée ? */
export declare function tokenMatchesTunnel(token: string, tunnelId: string | null): boolean;
