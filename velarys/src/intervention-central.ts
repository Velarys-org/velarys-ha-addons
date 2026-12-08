import {
  HUB_PATHS,
  INTERVENTION_CLOSE_SCHEMA_V1,
  INTERVENTION_OPEN_SCHEMA_V1,
  interventionActivityKind,
  PINNED_REPLY_KEYS,
  SignedTechnicianListSchema,
  verifyTechnicianList,
  type SignedTechnicianList,
  type Technician,
  interventionPasswordKind,
  privateKeyFromPem,
  sealText,
  signInterventionStatement,
  type InterventionCloseRequest,
  type InterventionCloseResponse,
  type InterventionOpenRequest,
  type InterventionOpenResponse,
} from '@velarys/hub-api';
import type { SessionCert } from './cert.js';
import { signedPost } from './central.js';
import type { HubIdentity } from './identity.js';
import type { SessionRecord } from './intervention.js';
import { log } from './log.js';
import { resolveReplyKeys, resolveSealKey } from './tickets.js';
import Value from 'typebox/value';

/**
 * Ce que le hub dit au central d'une intervention (contrat 0.6.0) : la preuve de l'accord du client
 * à l'ouverture, puis la fin. Le mot de passe du compte de maintenance part scellé pour le central,
 * l'empreinte du certificat de la session part signée par la clé du hub : le poste de Velarys la
 * vérifie lui-même, avec la clé du hub qu'il a épinglée à sa première connexion (`yarn connect`).
 */
export interface CentralReporterDeps {
  centralUrl: string;
  loadIdentity(): Promise<HubIdentity | null>;
  post?: typeof signedPost;
  fetchImpl?: typeof fetch;
}

export function centralReporter(deps: CentralReporterDeps) {
  const post = deps.post ?? signedPost;

  async function enrolled(): Promise<HubIdentity> {
    const identity = await deps.loadIdentity();
    if (!identity || identity.revokedAt) throw new Error('hub non enrôlé auprès du central');
    return identity;
  }

  return {
    /** Lève si le central n'a pas enregistré l'accord : la session est alors annulée. */
    async opened(info: {
      session: SessionRecord;
      password: string;
      cert: SessionCert;
      note: string;
    }): Promise<{ tunnelToken: string | null; ticketId: string }> {
      const identity = await enrolled();
      const sealKey = await resolveSealKey(deps.centralUrl, deps.fetchImpl);
      if (!sealKey.ok) throw new Error(`clé de scellement indisponible (${sealKey.error})`);
      const privateKey = privateKeyFromPem(identity.privateKeyPem);
      const { session } = info;
      const body: InterventionOpenRequest = {
        schema: INTERVENTION_OPEN_SCHEMA_V1,
        sessionId: session.id,
        level: 'admin',
        openedAt: session.openedAt,
        expiresAt: session.expiresAt,
        durationSec: session.durationSec as InterventionOpenRequest['durationSec'],
        openedBy: session.openedByHash,
        relay: {
          certSha256: session.certSha256,
          signature: signInterventionStatement(privateKey, {
            hubId: identity.hubId,
            sessionId: session.id,
            certSha256: session.certSha256,
            expiresAt: session.expiresAt,
          }),
        },
        sealedPassword: await sealText(sealKey.value, info.password, identity.hubId, interventionPasswordKind(session.id)),
        // Premier message du fil de l'intervention, scellé comme une demande de type `intervention`.
        sealedNote: await sealText(sealKey.value, info.note, identity.hubId, 'intervention'),
      };
      const res = await post<InterventionOpenResponse>(deps.centralUrl, HUB_PATHS.interventionOpen, body, {
        privateKey,
        keyId: identity.hubId,
      });
      if (res.kind === 'ok') return { tunnelToken: res.body.tunnel?.token ?? null, ticketId: res.body.ticketId };
      throw new Error(res.kind === 'rejected' ? `${res.error}: ${res.message}` : `central injoignable: ${res.detail}`);
    },

    /**
     * Liste d'intervenants reçue avec la réponse au battement : appliquée seulement si elle est signée
     * par une passkey de gérant épinglée (production) ou connue du central de test, pour ce hub, et pas
     * plus ancienne que celle en vigueur. Renvoie la liste à appliquer, ou `null`.
     */
    async technicians(
      raw: unknown,
      appliedIssuedAt: string | null,
    ): Promise<{ issuedAt: string; tunnelId: string | null; technicians: Technician[] } | null> {
      if (raw === undefined || raw === null) return null;
      if (!Value.Check(SignedTechnicianListSchema, raw)) {
        log.warning('Liste d’intervenants hors contrat, ignorée');
        return null;
      }
      const signed = raw as SignedTechnicianList;
      if (signed.statement.issuedAt === appliedIssuedAt) return null; // déjà appliquée
      const identity = await enrolled();
      const keys = PINNED_REPLY_KEYS[deps.centralUrl] ?? (await resolveReplyKeys(deps.centralUrl, deps.fetchImpl));
      const verdict = verifyTechnicianList(signed, keys, { hubId: identity.hubId, appliedIssuedAt });
      if (!verdict.ok) {
        log.warning('Liste d’intervenants refusée', { reason: verdict.reason });
        return null;
      }
      return { issuedAt: signed.statement.issuedAt, tunnelId: signed.statement.tunnelId?.toLowerCase() ?? null, technicians: signed.statement.technicians };
    },

    /**
     * Lève si la fin n'a pas été remise (à renvoyer plus tard). Une session inconnue du central est
     * réglée. Le relevé d'activité part avec elle, scellé pour le central.
     */
    async closed(session: SessionRecord): Promise<void> {
      const identity = await enrolled();
      let sealedActivity: InterventionCloseRequest['sealedActivity'];
      if (session.activity?.length) {
        const sealKey = await resolveSealKey(deps.centralUrl, deps.fetchImpl);
        if (sealKey.ok) {
          sealedActivity = await sealText(sealKey.value, JSON.stringify(session.activity), identity.hubId, interventionActivityKind(session.id));
        }
      }
      const body: InterventionCloseRequest = {
        schema: INTERVENTION_CLOSE_SCHEMA_V1,
        sessionId: session.id,
        closedAt: session.closedAt ?? new Date().toISOString(),
        reason: session.closeReason ?? 'restart',
        firstConnectedAt: session.firstConnectedAt,
        ...(session.connectedBy?.length ? { connectedBy: session.connectedBy } : {}),
        ...(session.connectedTechnicianIds?.length ? { connectedTechnicianIds: session.connectedTechnicianIds } : {}),
        ...(sealedActivity ? { sealedActivity } : {}),
      };
      const res = await post<InterventionCloseResponse>(deps.centralUrl, HUB_PATHS.interventionClose, body, {
        privateKey: privateKeyFromPem(identity.privateKeyPem),
        keyId: identity.hubId,
      });
      if (res.kind === 'ok') return;
      if (res.kind === 'rejected' && res.error === 'unknown_session') return;
      throw new Error(res.kind === 'rejected' ? `${res.error}: ${res.message}` : `central injoignable: ${res.detail}`);
    },
  };
}
