import Type from 'typebox';
import { HEARTBEAT_INTERVAL_MAX_SEC, HEARTBEAT_INTERVAL_MIN_SEC, HEARTBEAT_SCHEMA_V1, INTERVENTION_CLOSE_SCHEMA_V1, INTERVENTION_DURATIONS_SEC, INTERVENTION_OPEN_SCHEMA_V1, REPLY_TEMPLATES, TICKET_MESSAGE_SCHEMA_V1, TICKET_SCHEMA_V1, } from './constants.js';
import { SEAL_ALG } from './seal.js';
/** Clé publique Ed25519 du hub, au format JWK (RFC 8037). */
export const Ed25519PublicJwk = Type.Object({
    kty: Type.Literal('OKP'),
    crv: Type.Literal('Ed25519'),
    x: Type.String({ minLength: 43, maxLength: 43, pattern: '^[A-Za-z0-9_-]+$' }),
}, { additionalProperties: false });
const Version = Type.String({ maxLength: 64 });
const NullableVersion = Type.Union([Version, Type.Null()]);
/** Code d'enrôlement tel que saisi : lettres et chiffres, tirets et espaces tolérés. */
export const EnrollmentCode = Type.String({ minLength: 8, maxLength: 64 });
export const EnrollRequest = Type.Object({
    code: EnrollmentCode,
    publicKeyJwk: Ed25519PublicJwk,
    hub: Type.Object({
        name: Type.String({ minLength: 1, maxLength: 128 }),
        arch: Type.String({ maxLength: 32 }),
        haVersion: NullableVersion,
        osVersion: NullableVersion,
        agentVersion: Version,
    }, { additionalProperties: false }),
}, { additionalProperties: false });
export const EnrollResponse = Type.Object({
    hubId: Type.String(),
    heartbeatIntervalSec: Type.Integer(),
});
/**
 * Identifiant technique (domaine d'intégration, slug d'add-on, clé de réparation, raison du
 * Supervisor) : minuscules, chiffres, `_ . -`. Jamais de texte libre, où traîneraient des noms de
 * personnes, d'appareils ou d'emplacements.
 */
const Code = Type.String({ minLength: 1, maxLength: 64, pattern: '^[a-z0-9_.-]+$' });
const NullableDate = Type.Union([Type.String({ format: 'date-time' }), Type.Null()]);
const strict = { additionalProperties: false };
/** Mise à jour disponible d'un composant suivi par le Supervisor. */
export const HealthUpdate = Type.Object({
    component: Type.Union([Type.Literal('core'), Type.Literal('os'), Type.Literal('supervisor'), Type.Literal('addon')]),
    /** Slug de l'add-on, pour `addon` seulement. */
    slug: Type.Optional(Code),
    version: Version,
    latest: Version,
}, strict);
/** États d'une intégration en échec ; une intégration chargée ne remonte pas. */
export const IntegrationFailure = Type.Union([
    Type.Literal('setup_error'),
    Type.Literal('setup_retry'),
    Type.Literal('migration_error'),
    Type.Literal('failed_unload'),
]);
/**
 * Résumé de santé du hub (contrat 0.3.0). Des codes, des versions, des dates et des comptes : jamais
 * de titre d'intégration, d'`entity_id`, de nom d'appareil, d'emplacement de sauvegarde ni de
 * journal. L'add-on rapporte, le central juge : aucun seuil ici.
 *
 * Chaque sous-bloc vaut `null` quand sa lecture a échoué, et `probeErrors` dit lesquelles : le
 * central distingue « inconnu » de « tout va bien ».
 */
export const HealthV1 = Type.Object({
    collectedAt: Type.String({ format: 'date-time' }),
    updates: Type.Union([
        Type.Object({
            items: Type.Array(HealthUpdate, { maxItems: 64 }),
            /** Autres mises à jour disponibles (HACS, firmwares Zigbee…) : un compte seulement. */
            otherCount: Type.Integer({ minimum: 0 }),
        }, strict),
        Type.Null(),
    ]),
    backup: Type.Union([
        Type.Object({
            /** Dernière sauvegarde automatique réussie. */
            lastSuccessAt: NullableDate,
            /** Dernière tentative de sauvegarde automatique, réussie ou non. */
            lastAttemptAt: NullableDate,
            /** La dernière tentative a échoué. */
            lastAttemptFailed: Type.Union([Type.Boolean(), Type.Null()]),
            /** Au moins une destination hors du hub (cloud, NAS…), sans dire laquelle. */
            offHubCopy: Type.Union([Type.Boolean(), Type.Null()]),
        }, strict),
        Type.Null(),
    ]),
    disk: Type.Union([
        Type.Object({ totalGb: Type.Number({ minimum: 0 }), freeGb: Type.Number({ minimum: 0 }) }, strict),
        Type.Null(),
    ]),
    integrations: Type.Union([
        Type.Array(Type.Object({ domain: Code, state: IntegrationFailure }, strict), { maxItems: 64 }),
        Type.Null(),
    ]),
    /** Réparations signalées par HA, hors Spook et hors liste « génériques » de l'add-on. */
    repairs: Type.Union([
        Type.Array(Type.Object({
            domain: Code,
            /** `translation_key` de la réparation, jamais son `issue_id` (qui peut citer une entité). */
            key: Code,
            severity: Type.Union([Type.Literal('critical'), Type.Literal('error'), Type.Literal('warning')]),
        }, strict), { maxItems: 64 }),
        Type.Null(),
    ]),
    /** Centre de résolution du Supervisor : raisons d'« unhealthy » et d'« unsupported ». */
    system: Type.Union([
        Type.Object({ unhealthy: Type.Array(Code, { maxItems: 32 }), unsupported: Type.Array(Code, { maxItems: 32 }) }, strict),
        Type.Null(),
    ]),
    probeErrors: Type.Array(Code, { maxItems: 16 }),
}, strict);
/**
 * Battement de cœur, version 1. Uniquement de l'état technique : jamais de présence, de caméra,
 * de serrure ni de calendrier (cadrage du 16/11/2026).
 */
export const HeartbeatV1 = Type.Object({
    schema: Type.Literal(HEARTBEAT_SCHEMA_V1),
    sentAt: Type.String({ format: 'date-time' }),
    agent: Type.Object({ version: Version }, { additionalProperties: false }),
    ha: Type.Object({
        /** `false` = l'API de Home Assistant ne répond pas, alors que l'add-on et le Supervisor tournent. */
        reachable: Type.Boolean(),
        version: NullableVersion,
    }, { additionalProperties: false }),
    supervisor: Type.Object({
        version: NullableVersion,
        healthy: Type.Union([Type.Boolean(), Type.Null()]),
    }, { additionalProperties: false }),
    os: Type.Object({ version: NullableVersion }, { additionalProperties: false }),
    host: Type.Object({ uptimeSec: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]) }, { additionalProperties: false }),
    /**
     * Réglages de l'add-on lui-même, ceux de son onglet Info (contrat 0.2.0). Facultatif : absent =
     * inconnu (agent 0.1.4 et antérieurs) ; `null` = le Supervisor n'a pas répondu.
     */
    addon: Type.Optional(Type.Object({
        /** « Chien de garde » : le Supervisor relance l'add-on s'il s'arrête. */
        watchdog: Type.Union([Type.Boolean(), Type.Null()]),
        /** « Mise à jour automatique » de l'add-on (pas celle de HA ni de l'OS). */
        autoUpdate: Type.Union([Type.Boolean(), Type.Null()]),
        /** « Lancer au démarrage » : `auto` = l'add-on repart avec la machine. */
        boot: Type.Union([Type.Literal('auto'), Type.Literal('manual'), Type.Null()]),
    }, { additionalProperties: false })),
    /**
     * Résumé de santé (contrat 0.3.0). Facultatif : absent = agent antérieur, ou relevé pas encore
     * fait depuis le démarrage.
     */
    health: Type.Optional(HealthV1),
    /**
     * Intervention à distance (contrat 0.6.0) : une session est-elle ouverte, jusqu'à quand, Velarys
     * y est-il connecté. Facultatif : absent = agent antérieur.
     */
    intervention: Type.Optional(Type.Object({
        active: Type.Boolean(),
        until: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
        connected: Type.Boolean(),
        /** Date de la liste d'intervenants que le hub applique ; `null` = aucune. */
        techniciansIssuedAt: Type.Optional(Type.Union([Type.String({ format: 'date-time' }), Type.Null()])),
        /**
         * Intervenants connectés en ce moment au relais (contrat 0.7.0), par leur identifiant dans la
         * liste signée. Facultatif : absent = agent antérieur.
         */
        connectedTechnicians: Type.Optional(Type.Array(Type.String({ format: 'uuid' }), { maxItems: 20 })),
    }, { additionalProperties: false })),
}, { additionalProperties: false });
export const HeartbeatResponse = Type.Object({
    accepted: Type.Literal(true),
    nextIntervalSec: Type.Integer({
        minimum: HEARTBEAT_INTERVAL_MIN_SEC,
        maximum: HEARTBEAT_INTERVAL_MAX_SEC,
    }),
    /**
     * Le tunnel de maintenance de ce hub est-il prêt (contrat 0.6.0) ? Le panneau n'offre
     * l'intervention qu'à cette condition. Un état, pas une commande : rien ne s'ouvre sans le client.
     */
    interventionAvailable: Type.Optional(Type.Boolean()),
    /**
     * Intervenants autorisés sur ce hub, signés par une passkey de gérant (contrat 0.6.0). Le hub ne
     * l'applique qu'après avoir vérifié la signature contre les passkeys épinglées.
     */
    technicians: Type.Optional(Type.Unknown()),
});
export const HealthResponse = Type.Object({
    status: Type.Literal('ok'),
    heartbeatSchemas: Type.Array(Type.String()),
});
/**
 * Demandes du hub (contrat 0.4.0) : assistance ou évolution. Le texte libre du client ne circule que
 * scellé pour le central (`seal.ts`) ; rien de libre ne redescend vers le hub, qui ne reçoit que des
 * statuts choisis dans une liste fermée.
 */
export const TicketKind = Type.Union([Type.Literal('assistance'), Type.Literal('evolution'), Type.Literal('intervention')]);
/**
 * Ce qu'un hub peut créer par la route des demandes. Une demande `intervention` (contrat 0.6.0) naît
 * seulement de l'ouverture d'une intervention, dont elle porte le fil de messages.
 */
export const TicketCreateKind = Type.Union([Type.Literal('assistance'), Type.Literal('evolution')]);
export const TicketStatus = Type.Union([Type.Literal('new'), Type.Literal('in_progress'), Type.Literal('closed')]);
/** Issue d'une demande close : réalisée ou écartée (évolution surtout, une assistance close vaut `done`). */
export const TicketOutcome = Type.Union([Type.Literal('done'), Type.Literal('declined'), Type.Null()]);
const B64u = (min, max) => Type.String({ minLength: min, maxLength: max, pattern: '^[A-Za-z0-9_-]+$' });
export const SealedText = Type.Object({
    kid: B64u(16, 16),
    enc: B64u(43, 43),
    /** 2 000 caractères de 4 octets au pire, plus l'étiquette GCM, en base64url. */
    ct: B64u(22, 10_752),
}, strict);
export const TicketCreateRequest = Type.Object({ schema: Type.Literal(TICKET_SCHEMA_V1), kind: TicketCreateKind, sealed: SealedText }, strict);
/**
 * Message du fil d'une demande, tel que le hub le reçoit (contrat 0.5.0) :
 * - du client : l'identifiant seul, le hub a gardé le texte ;
 * - de Velarys, message type : un code de liste fermée, le hub affiche son propre texte ;
 * - de Velarys, texte libre : scellé pour la clé de réponse de ce hub, et signé par passkey à
 *   l'intérieur (`SignedReply`). Le hub ne l'affiche que si la signature est valide.
 */
export const TicketMessage = Type.Union([
    Type.Object({ id: Type.String({ format: 'uuid' }), author: Type.Literal('client'), createdAt: Type.String({ format: 'date-time' }) }, strict),
    Type.Object({
        id: Type.String({ format: 'uuid' }),
        author: Type.Literal('velarys'),
        createdAt: Type.String({ format: 'date-time' }),
        template: Type.Unsafe(Type.Union(REPLY_TEMPLATES.map((t) => Type.Literal(t)))),
    }, strict),
    Type.Object({
        id: Type.String({ format: 'uuid' }),
        author: Type.Literal('velarys'),
        createdAt: Type.String({ format: 'date-time' }),
        sealed: Type.Object({ kid: B64u(16, 16), enc: B64u(43, 43), ct: B64u(22, 16_384) }, strict),
    }, strict),
]);
/** Ce que le hub sait d'une demande : jamais le texte (il le garde de son côté), jamais de note. */
export const TicketSummary = Type.Object({
    id: Type.String({ format: 'uuid' }),
    kind: TicketKind,
    status: TicketStatus,
    outcome: TicketOutcome,
    createdAt: Type.String({ format: 'date-time' }),
    updatedAt: Type.String({ format: 'date-time' }),
    /** Fil (contrat 0.5.0), renvoyé seulement au hub qui a donné sa clé de réponse. */
    messages: Type.Optional(Type.Array(TicketMessage, { maxItems: 200 })),
}, strict);
export const TicketCreateResponse = Type.Object({ ticket: TicketSummary }, strict);
/**
 * Corps de la liste, signé par le hub qui demande les siennes. `replyKey` (contrat 0.5.0) : clé
 * publique X25519 du hub, pour que le central lui scelle les réponses libres ; sa présence demande
 * aussi le fil des messages. La signature du hub empêche le tunnel de la remplacer.
 */
export const TicketListRequest = Type.Object({ replyKey: Type.Optional(Type.Object({ kid: B64u(16, 16), publicKey: B64u(43, 43) }, strict)) }, strict);
export const TicketListResponse = Type.Object({ tickets: Type.Array(TicketSummary, { maxItems: 50 }) }, strict);
export const TicketMessageCreateRequest = Type.Object({ schema: Type.Literal(TICKET_MESSAGE_SCHEMA_V1), ticketId: Type.String({ format: 'uuid' }), sealed: SealedText }, strict);
export const TicketMessageCreateResponse = Type.Object({
    message: Type.Object({ id: Type.String({ format: 'uuid' }), author: Type.Literal('client'), createdAt: Type.String({ format: 'date-time' }) }, strict),
}, strict);
/** Passkeys de signature des réponses, lues seulement hors production (épinglées sinon). */
export const ReplyKeysResponse = Type.Object({
    keys: Type.Array(Type.Object({
        credentialId: B64u(16, 1024),
        alg: Type.Union([Type.Literal(-7), Type.Literal(-8)]),
        publicKey: B64u(40, 512),
        rpIdHash: B64u(43, 43),
        originHash: B64u(43, 43),
        manager: Type.Optional(Type.Boolean()),
    }, strict), { maxItems: 16 }),
}, strict);
/**
 * Intervention à distance (contrat 0.6.0). L'ouverture est la preuve de l'accord du client, gardée
 * par Velarys (le journal de HA ne garde que 10 jours et le client peut l'effacer) : quand, combien
 * de temps, à quel niveau, et par quel compte HA, en empreinte seulement. Le mot de passe du compte de
 * maintenance n'y circule que scellé pour le central.
 */
const Hex64 = Type.String({ minLength: 64, maxLength: 64, pattern: '^[0-9a-f]+$' });
export const InterventionLevel = Type.Literal('admin');
/** `velarys` : Velarys a signalé la fin dans le fil (message type `intervention_done`), le hub a fermé. */
export const InterventionCloseReason = Type.Union([
    Type.Literal('expired'),
    Type.Literal('customer'),
    Type.Literal('restart'),
    Type.Literal('velarys'),
]);
export const InterventionOpenRequest = Type.Object({
    schema: Type.Literal(INTERVENTION_OPEN_SCHEMA_V1),
    /** Choisi par le hub ; la déclaration signée le lie à ce hub. */
    sessionId: Type.String({ format: 'uuid' }),
    level: InterventionLevel,
    openedAt: Type.String({ format: 'date-time' }),
    expiresAt: Type.String({ format: 'date-time' }),
    // Écrite en clair (pas par `map`) pour que le type statique reste l'union des trois durées.
    durationSec: Type.Union([Type.Literal(INTERVENTION_DURATIONS_SEC[0]), Type.Literal(INTERVENTION_DURATIONS_SEC[1]), Type.Literal(INTERVENTION_DURATIONS_SEC[2])]),
    /** Empreinte de l'identifiant HA de la personne qui a autorisé ; `null` = inconnue. */
    openedBy: Type.Union([Hex64, Type.Null()]),
    relay: Type.Object({
        certSha256: Hex64,
        /** Signature Ed25519 de la déclaration (`intervention.ts`), base64url. */
        signature: B64u(86, 86),
    }, strict),
    /** Mot de passe du compte de maintenance, scellé pour le central. */
    sealedPassword: SealedText,
    /**
     * Premier message du fil lié à l'intervention : ce que le client attend, ou une phrase par défaut
     * s'il n'a rien écrit. Scellé pour le central comme une demande de type `intervention`.
     */
    sealedNote: SealedText,
}, strict);
export const InterventionOpenResponse = Type.Object({
    sessionId: Type.String({ format: 'uuid' }),
    /** Demande de type `intervention` créée pour la session : son fil sert aux messages. */
    ticketId: Type.String({ format: 'uuid' }),
    /** Jeton du connecteur du tunnel de ce hub ; `null` = central de développement, sans tunnel. */
    tunnel: Type.Union([Type.Object({ token: Type.String({ minLength: 20, maxLength: 4096 }) }, strict), Type.Null()]),
}, strict);
/**
 * Ce qu'a fait le compte de maintenance pendant la session, relevé par le relais du hub : pages
 * chargées, sections ouvertes, actions ; `request` et `ws` sont le détail technique, masqué par défaut.
 * Visible par le client (panneau) et par Velarys (central, scellé).
 */
export const InterventionActivityEvent = Type.Object({
    at: Type.String({ format: 'date-time' }),
    /** Prénom de l'intervenant dont la connexion a produit l'événement. */
    by: Type.Optional(Type.String({ maxLength: 40 })),
    kind: Type.Union([Type.Literal('page'), Type.Literal('section'), Type.Literal('action'), Type.Literal('request'), Type.Literal('ws')]),
    label: Type.String({ maxLength: 200 }),
    detail: Type.Optional(Type.String({ maxLength: 300 })),
}, strict);
export const InterventionActivity = Type.Array(InterventionActivityEvent, { maxItems: 1000 });
export const InterventionCloseRequest = Type.Object({
    schema: Type.Literal(INTERVENTION_CLOSE_SCHEMA_V1),
    sessionId: Type.String({ format: 'uuid' }),
    closedAt: Type.String({ format: 'date-time' }),
    reason: InterventionCloseReason,
    firstConnectedAt: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
    /** Prénoms des intervenants qui se sont connectés pendant la session. */
    connectedBy: Type.Optional(Type.Array(Type.String({ maxLength: 40 }), { maxItems: 20 })),
    /** Identifiants des mêmes intervenants dans la liste signée (contrat 0.7.0). */
    connectedTechnicianIds: Type.Optional(Type.Array(Type.String({ format: 'uuid' }), { maxItems: 20 })),
    /** Relevé de la session (`InterventionActivity` en JSON), scellé pour le central. */
    sealedActivity: Type.Optional(Type.Object({ kid: B64u(16, 16), enc: B64u(43, 43), ct: B64u(22, 1_000_000) }, strict)),
}, strict);
export const InterventionCloseResponse = Type.Object({ closed: Type.Literal(true) }, strict);
/** Clé publique de scellement du central. Lue seulement hors production : en production, elle est épinglée. */
export const SealKeyResponse = Type.Object({ alg: Type.Literal(SEAL_ALG), kid: B64u(16, 16), publicKey: B64u(43, 43) }, strict);
/** Erreurs typées : l'add-on agit selon `error`, jamais selon le message. */
export const HubErrorCode = Type.Union([
    Type.Literal('invalid_request'),
    Type.Literal('invalid_signature'),
    Type.Literal('unknown_hub'),
    Type.Literal('revoked'),
    Type.Literal('replayed'),
    Type.Literal('code_invalid'),
    Type.Literal('code_used'),
    Type.Literal('code_expired'),
    Type.Literal('key_already_enrolled'),
    Type.Literal('unsupported_schema'),
    // Demandes (contrat 0.4.0)
    Type.Literal('tickets_disabled'),
    Type.Literal('unknown_seal_key'),
    Type.Literal('undecryptable'),
    Type.Literal('message_too_long'),
    Type.Literal('rate_limited'),
    // Fil des demandes (contrat 0.5.0)
    Type.Literal('unknown_ticket'),
    Type.Literal('ticket_closed'),
    // Intervention à distance (contrat 0.6.0)
    Type.Literal('intervention_unavailable'),
    Type.Literal('invalid_relay_signature'),
    Type.Literal('unknown_session'),
]);
export const HubError = Type.Object({
    error: HubErrorCode,
    message: Type.String(),
});
/** Liste signée d'intervenants (`technicians.ts`), telle qu'elle voyage. */
export const SignedTechnicianListSchema = Type.Object({
    statement: Type.Object({
        v: Type.Literal(2),
        kind: Type.Literal('velarys.technicians/2'),
        hubId: Type.String({ format: 'uuid' }),
        /** Contrat 0.8.0 : le tunnel du hub, seul dont il acceptera un jeton ; `null` = aucun. */
        tunnelId: Type.Union([Type.String({ format: 'uuid' }), Type.Null()]),
        issuedAt: Type.String({ format: 'date-time' }),
        technicians: Type.Array(Type.Object({
            id: Type.String({ format: 'uuid' }),
            name: Type.String({ minLength: 1, maxLength: 40 }),
            spkiSha256: Type.String({ minLength: 64, maxLength: 64, pattern: '^[0-9a-f]+$' }),
        }, strict), { maxItems: 20 }),
    }, strict),
    assertion: Type.Object({
        credentialId: B64u(16, 1024),
        authenticatorData: B64u(48, 4096),
        clientDataJSON: B64u(32, 8192),
        signature: B64u(32, 1024),
    }, strict),
}, strict);
//# sourceMappingURL=schemas.js.map