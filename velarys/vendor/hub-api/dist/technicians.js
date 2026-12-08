import { createHash } from 'node:crypto';
import { verifyAssertion } from './reply-signature.js';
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
export const TECHNICIAN_LIST_KIND = 'velarys.technicians/2';
/** Forme canonique : clés dans un ordre fixe, intervenants triés par identifiant. */
export function canonicalTechnicianList(s) {
    const technicians = [...s.technicians]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((t) => ({ id: t.id, name: t.name, spkiSha256: t.spkiSha256.toLowerCase() }));
    return JSON.stringify({ v: s.v, kind: s.kind, hubId: s.hubId, tunnelId: s.tunnelId, issuedAt: s.issuedAt, technicians });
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
    if (s.v !== 2 || s.kind !== TECHNICIAN_LIST_KIND || !Array.isArray(s.technicians))
        return { ok: false, reason: 'bad_client_data' };
    if (s.tunnelId !== null && typeof s.tunnelId !== 'string')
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
/**
 * Identifiant du tunnel que désigne un jeton de connecteur `cloudflared` : du JSON en base64,
 * `{"a": compte, "t": tunnel, "s": secret}`. `null` si le jeton n'a pas cette forme.
 */
export function tunnelIdOfToken(token) {
    try {
        const json = JSON.parse(Buffer.from(token.trim(), 'base64').toString('utf8'));
        return typeof json.t === 'string' && json.t.length > 0 ? json.t.toLowerCase() : null;
    }
    catch {
        return null;
    }
}
/** Le jeton remis désigne-t-il bien le tunnel nommé par la liste signée ? */
export function tokenMatchesTunnel(token, tunnelId) {
    if (!tunnelId)
        return false;
    return tunnelIdOfToken(token) === tunnelId.toLowerCase();
}
//# sourceMappingURL=technicians.js.map