import { createHash } from 'node:crypto';
import { verifyAssertion } from './reply-signature.js';
/**
 * Intervenants autorisés sur un hub (contrat 0.6.0), signés par une passkey de gérant.
 *
 * Le hub fait lui-même respecter la liste : son relais n'accepte que les connexions qui présentent
 * (TLS mutuel) une clé listée ici. La liste n'a de valeur que signée par une passkey de gérant
 * épinglée dans l'add-on : un central compromis ne peut ni ajouter quelqu'un, ni rejouer une liste
 * plus ancienne (le hub refuse toute liste émise avant celle qu'il applique).
 */
export const TECHNICIAN_LIST_KIND = 'velarys.technicians/1';
/** Forme canonique : clés dans un ordre fixe, intervenants triés par identifiant. */
export function canonicalTechnicianList(s) {
    const technicians = [...s.technicians]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((t) => ({ id: t.id, name: t.name, spkiSha256: t.spkiSha256.toLowerCase() }));
    return JSON.stringify({ v: s.v, kind: s.kind, hubId: s.hubId, issuedAt: s.issuedAt, technicians });
}
export function technicianListChallenge(s) {
    return createHash('sha256').update(canonicalTechnicianList(s)).digest('base64url');
}
/**
 * Vérifie une liste pour ce hub. `appliedIssuedAt` : date de la liste déjà appliquée ; une liste
 * plus ancienne est refusée (rejeu), la même est acceptée (renvoi à chaque battement).
 */
export function verifyTechnicianList(signed, keys, expected) {
    const s = signed.statement;
    if (s.v !== 1 || s.kind !== TECHNICIAN_LIST_KIND || !Array.isArray(s.technicians))
        return { ok: false, reason: 'bad_client_data' };
    if (s.hubId !== expected.hubId)
        return { ok: false, reason: 'wrong_target' };
    if (expected.appliedIssuedAt && Date.parse(s.issuedAt) < Date.parse(expected.appliedIssuedAt))
        return { ok: false, reason: 'stale' };
    const verdict = verifyAssertion(signed.assertion, keys, technicianListChallenge(s));
    if (!verdict.ok)
        return verdict;
    if (!verdict.key.manager)
        return { ok: false, reason: 'not_manager' };
    return verdict;
}
//# sourceMappingURL=technicians.js.map