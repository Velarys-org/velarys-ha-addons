import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { ActivityLog, CLIENT_DEFAULT_KINDS, CLIENT_KINDS, createTap, type ActivityEvent } from './activity.js';
import { createSessionCert, type SessionCert } from './cert.js';
import type { HaActions, HaLocale } from './ha-actions.js';
import { log } from './log.js';
import { INTERVENTION_FILE } from './paths.js';
import { tokenMatchesTunnel, type Technician } from '@velarys/hub-api';
import type { AuthorizedPeer, Relay } from './relay.js';
import type { Tunnel, TunnelState } from './tunnel.js';

/**
 * Intervention à distance, ouverte par le client depuis le panneau, au niveau administrateur.
 *
 * Ouverture : sauvegarde de HA (point de retour), certificat jetable, relais TLS, compte « Velarys
 * maintenance » activé avec un mot de passe neuf. Fermeture, à l'échéance ou par le client : relais
 * arrêté, compte désactivé (ses jetons meurent aussitôt). Au démarrage de l'agent, le compte est
 * toujours désactivé et une session restée ouverte est close : rien ne survit à un redémarrage.
 */
export const DURATIONS_SEC = [3600, 4 * 3600, 24 * 3600] as const;
const HISTORY_MAX = 10;
const DONE_POLL_MS = 10_000;
/** Longueur maximale de la note du client, comme un message de demande. */
export const NOTE_MAX_CHARS = 2000;
const RETRY_DISABLE_MS = 60_000;

/** `velarys` : Velarys a posté « intervention terminée » dans le fil, le hub a fermé lui-même. */
export type CloseReason = 'expired' | 'customer' | 'restart' | 'velarys';
export type Phase = 'idle' | 'opening' | 'active' | 'closing';
export type InterventionError =
  | 'not_available'
  | 'busy'
  | 'invalid_duration'
  | 'note_too_long'
  | 'not_active'
  | 'backup_failed'
  | 'relay_failed'
  | 'account_failed'
  | 'account_conflict'
  | 'central_failed'
  /** Le jeton de tunnel remis par le central ne désigne pas le tunnel signé par le gérant. */
  | 'tunnel_mismatch';

export interface SessionRecord {
  id: string;
  openedAt: string;
  expiresAt: string;
  durationSec: number;
  /** Nom affiché de l'utilisateur HA qui a ouvert la session : reste sur ce boîtier. */
  openedByName: string | null;
  /** Empreinte de son identifiant HA : c'est elle qui part au central comme preuve de l'accord. */
  openedByHash: string | null;
  certSha256: string;
  backupName: string;
  firstConnectedAt: string | null;
  closedAt: string | null;
  closeReason: CloseReason | null;
  /** Demande `intervention` créée par le central : son fil porte les messages des deux côtés. */
  ticketId?: string | null;
  /** Ce qu'a fait le compte de maintenance, relevé par le relais (`activity.ts`). */
  activity?: ActivityEvent[];
  /** Prénoms des intervenants qui se sont connectés (TLS mutuel du relais). */
  connectedBy?: string[];
  /** Les mêmes, par identifiant dans la liste signée : le central date ainsi leur dernière utilisation. */
  connectedTechnicianIds?: string[];
}

/** Ce que le panneau reçoit d'une session : sans le relevé, demandé à part, mais avec son compte (pages et sections). */
export type SessionSummary = Omit<SessionRecord, 'activity'> & { activityCount: number };

const summary = (s: SessionRecord): SessionSummary => {
  const { activity, ...rest } = s;
  return { ...rest, activityCount: (activity ?? []).filter((e) => CLIENT_DEFAULT_KINDS.includes(e.kind)).length };
};

export interface InterventionStore {
  /** Identifiant HA du compte de maintenance, pour le retrouver sans se fier au seul nom. */
  accountUserId: string | null;
  active: SessionRecord | null;
  history: SessionRecord[];
  /** Dernière réponse du central : le tunnel de ce hub est-il prêt ? Gardée pour l'après-redémarrage. */
  available: boolean;
  /** Fins de session pas encore remises au central, renvoyées au battement suivant. */
  unreported: SessionRecord[];
  /**
   * Intervenants autorisés, d'après la dernière liste signée par une passkey de gérant et vérifiée
   * sur ce hub. `null` = aucune liste : le relais refuse toute connexion.
   */
  /**
   * Liste en vigueur, déjà vérifiée. `tunnelId` (contrat 0.8.0) : le seul tunnel dont un jeton sera
   * accepté ; absent pour une liste de l'ancien format, qui n'offre plus l'intervention.
   */
  technicians?: TechnicianListState | null;
}

export interface TechnicianListState {
  issuedAt: string;
  tunnelId?: string | null;
  technicians: Technician[];
}

const emptyStore = (): InterventionStore => ({ accountUserId: null, active: null, history: [], available: false, unreported: [], technicians: null });

export interface SessionView extends SessionSummary {
  connected: boolean;
  /** Intervenants connectés en ce moment. */
  connectedNow: string[];
}

/** Ce que le panneau affiche. */
export interface InterventionStatus {
  available: boolean;
  phase: Phase;
  session: SessionView | null;
  history: SessionSummary[];
  /** Échec de la dernière ouverture, effacé à la suivante. */
  error: InterventionError | null;
  /** Connecteur du tunnel pendant la session ; `none` = pas de tunnel (central de développement). */
  tunnel: TunnelState | 'none';
  durations: readonly number[];
}

export type InterventionResult = { ok: true; value: InterventionStatus } | { ok: false; error: InterventionError };

export interface Opener {
  id: string | null;
  name: string | null;
}

export interface InterventionDeps {
  ha: HaActions;
  startRelay(
    cert: SessionCert,
    hooks: {
      /** TLS mutuel : l'intervenant de cette clé, s'il est sur la liste signée. */
      authorize: (spkiSha256: string) => AuthorizedPeer | null;
      onConnect: (peer: AuthorizedPeer | null) => void;
      tap: (peer: AuthorizedPeer | null) => (chunk: Buffer) => void;
    },
  ): Promise<Relay>;
  /**
   * Le tunnel de ce hub est-il prêt ? Par défaut, la dernière réponse du central au battement
   * (`setAvailability`) ; remplaçable pour les essais.
   */
  available?(): boolean;
  loadStore?(): Promise<InterventionStore>;
  saveStore?(store: InterventionStore): Promise<void>;
  /**
   * Après l'ouverture locale, avant de prévenir le client : transmettre la session à Velarys (mot
   * de passe, empreinte). Un échec annule la session : pas d'accès sans preuve de l'accord.
   */
  onOpened?(info: {
    session: SessionRecord;
    password: string;
    cert: SessionCert;
    /** Ce que le client attend, ou une phrase par défaut : le premier message du fil. */
    note: string;
  }): Promise<{ tunnelToken: string | null; ticketId?: string } | void>;
  /** Connecteur du tunnel de maintenance, lancé avec le jeton remis par le central (`tunnel.ts`). */
  startTunnel?(token: string): Tunnel;
  /** Garder sur le hub le premier message du fil (le central ne renvoie jamais le texte du client). */
  onTicket?(ticketId: string, text: string, createdAt: string): Promise<void>;
  /**
   * Velarys a-t-il signalé la fin dans le fil (message type `intervention_done`) ? Interrogé toutes
   * les 10 s pendant la session ; vrai = le hub ferme lui-même.
   */
  velarysDone?(session: SessionRecord): Promise<boolean>;
  /** Remettre la fin au central ; une erreur la garde pour un renvoi au battement suivant. */
  onClosed?(session: SessionRecord): Promise<void>;
  now?(): Date;
}

export async function loadInterventionStore(file = INTERVENTION_FILE): Promise<InterventionStore> {
  try {
    const data = JSON.parse(await readFile(file, 'utf8')) as Partial<InterventionStore>;
    return { ...emptyStore(), ...data };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyStore();
    throw error;
  }
}

export async function saveInterventionStore(store: InterventionStore, file = INTERVENTION_FILE): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await writeFile(tmp, `${JSON.stringify(store, null, 2)}\n`);
  await rename(tmp, file);
}

const MESSAGES = {
  fr: {
    title: 'Intervention Velarys',
    backup: (when: string) => `Velarys, avant intervention du ${when}`,
    opened: (by: string | null, until: string) =>
      `Accès ouvert à Velarys jusqu’à ${until}${by ? `, autorisé par ${by}` : ''}. Pour l’arrêter avant : panneau Velarys, « Terminer maintenant ».`,
    logOpened: (by: string | null, until: string) => `intervention autorisée jusqu’à ${until}${by ? ` par ${by}` : ''}`,
    connected: (name: string | null, since: string, until: string) =>
      `${name ? `${name}, de Velarys,` : 'Velarys'} est connecté depuis ${since}. L’accès se coupe tout seul à ${until}.`,
    logConnected: (name: string | null) => (name ? `${name}, de Velarys, s’est connecté` : 'Velarys s’est connecté'),
    closed: (at: string) => `Intervention terminée à ${at}. L’accès de Velarys est coupé.`,
    closedByVelarys: (at: string) => `Velarys a terminé l’intervention à ${at}. Son accès est coupé. Ses explications sont dans le panneau Velarys.`,
    logClosed: {
      expired: 'intervention terminée (durée écoulée)',
      customer: 'intervention arrêtée par le client',
      restart: 'intervention close au redémarrage de l’add-on',
      velarys: 'intervention terminée par Velarys',
    },
    defaultNote: (duration: string) => `Intervention à distance autorisée pour ${duration}, sans précision.`,
    duration: { 3600: '1\u00a0heure', 14400: '4\u00a0heures', 86400: '24\u00a0heures' } as Record<number, string>,
  },
  en: {
    title: 'Velarys intervention',
    backup: (when: string) => `Velarys, before intervention on ${when}`,
    opened: (by: string | null, until: string) =>
      `Velarys has access until ${until}${by ? `, allowed by ${by}` : ''}. To stop it earlier: Velarys panel, “End now”.`,
    logOpened: (by: string | null, until: string) => `intervention allowed until ${until}${by ? ` by ${by}` : ''}`,
    connected: (name: string | null, since: string, until: string) =>
      `${name ? `${name}, from Velarys,` : 'Velarys'} has been connected since ${since}. Access ends on its own at ${until}.`,
    logConnected: (name: string | null) => (name ? `${name}, from Velarys, connected` : 'Velarys connected'),
    closed: (at: string) => `Intervention ended at ${at}. Velarys no longer has access.`,
    closedByVelarys: (at: string) => `Velarys finished the intervention at ${at} and no longer has access. Details are in the Velarys panel.`,
    logClosed: {
      expired: 'intervention ended (time is up)',
      customer: 'intervention stopped by the customer',
      restart: 'intervention closed when the add-on restarted',
      velarys: 'intervention finished by Velarys',
    },
    defaultNote: (duration: string) => `Remote intervention allowed for ${duration}, no details given.`,
    duration: { 3600: '1 hour', 14400: '4 hours', 86400: '24 hours' } as Record<number, string>,
  },
};

export class InterventionService {
  private phase: Phase = 'idle';
  private relay: Relay | null = null;
  private timer: NodeJS.Timeout | null = null;
  private donePoll: NodeJS.Timeout | null = null;
  private activity: ActivityLog | null = null;
  private activitySave: NodeJS.Timeout | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private lastError: InterventionError | null = null;
  private store: InterventionStore | null = null;
  private storeLoad: Promise<InterventionStore> | null = null;
  private pending: Promise<unknown> = Promise.resolve();
  private localeCache: HaLocale | null = null;
  /** Jeton du connecteur de tunnel remis par le central pour la session en cours (jamais écrit sur disque). */
  private tunnelToken: string | null = null;
  private tunnel: Tunnel | null = null;

  constructor(private readonly deps: InterventionDeps) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private async getStore(): Promise<InterventionStore> {
    // Une seule lecture, partagée : deux appels simultanés doivent voir le même objet.
    this.storeLoad ??= (this.deps.loadStore ?? (() => loadInterventionStore()))().then((store) => (this.store = { ...emptyStore(), ...store }));
    return this.storeLoad;
  }

  /**
   * Offerte si le central dit le tunnel prêt **et** si une liste signée autorise au moins un
   * intervenant, au format qui nomme le tunnel (contrat 0.8.0).
   */
  private isAvailable(): boolean {
    if (this.deps.available) return this.deps.available();
    const list = this.store?.technicians;
    return (this.store?.available ?? false) && (list?.technicians.length ?? 0) > 0 && list?.tunnelId !== undefined;
  }

  /**
   * Nouvelle liste d'intervenants, déjà vérifiée (signature de gérant, ce hub, pas plus ancienne). Les
   * connexions d'un intervenant retiré sont coupées sur-le-champ.
   */
  async setTechnicians(list: TechnicianListState): Promise<void> {
    const store = await this.getStore();
    if (store.technicians?.issuedAt === list.issuedAt) return;
    store.technicians = list;
    await this.save();
    log.info('Intervenants autorisés mis à jour', { count: list.technicians.length, issuedAt: list.issuedAt });
    this.relay?.recheck();
  }

  techniciansIssuedAt(): string | null {
    return this.store?.technicians?.issuedAt ?? null;
  }

  private authorize(spki: string): AuthorizedPeer | null {
    const t = this.store?.technicians?.technicians.find((x) => x.spkiSha256 === spki);
    return t ? { id: t.id, name: t.name } : null;
  }

  /** Réponse du central au battement : le tunnel de ce hub est-il prêt ? */
  async setAvailability(available: boolean): Promise<void> {
    const store = await this.getStore();
    if (store.available === available) return;
    store.available = available;
    await this.save();
    log.info(available ? 'Intervention à distance disponible' : 'Intervention à distance indisponible');
  }

  /** Ce que le battement dit de l'intervention : état technique, sans qui ni quoi. */
  heartbeatState(): {
    active: boolean;
    until: string | null;
    connected: boolean;
    techniciansIssuedAt: string | null;
    connectedTechnicians?: string[];
  } {
    const session = this.phase === 'active' ? this.store?.active : null;
    const stats = this.relay?.stats();
    return {
      active: Boolean(session),
      until: session?.expiresAt ?? null,
      connected: (stats?.open ?? 0) > 0,
      techniciansIssuedAt: this.techniciansIssuedAt(),
      // Qui est connecté, par identifiant de la liste signée (contrat 0.7.0) : jamais de prénom ici.
      ...(session ? { connectedTechnicians: stats?.connectedIds ?? [] } : {}),
    };
  }

  /** Renvoie au central les fins de session qu'il n'a pas reçues (appelé après chaque battement). */
  async retryReports(): Promise<void> {
    const store = await this.getStore();
    if (!store.unreported.length || !this.deps.onClosed) return;
    const left: SessionRecord[] = [];
    for (const session of store.unreported) {
      try {
        await this.deps.onClosed(session);
      } catch {
        left.push(session);
      }
    }
    if (left.length !== store.unreported.length) {
      store.unreported = left;
      await this.save();
    }
  }

  private async save(): Promise<void> {
    if (this.store) await (this.deps.saveStore ?? ((s) => saveInterventionStore(s)))(this.store);
  }

  /** Attendre la fin des opérations en cours (ouverture, fermeture) : pour les essais et l'arrêt. */
  settled(): Promise<unknown> {
    return this.pending;
  }

  private async locale(): Promise<HaLocale> {
    if (!this.localeCache) {
      this.localeCache = await this.deps.ha.locale().catch(() => ({ language: 'fr', timeZone: 'Europe/Paris' }));
    }
    return this.localeCache;
  }

  private async texts() {
    const loc = await this.locale();
    const lang = loc.language.toLowerCase().startsWith('fr') ? 'fr' : 'en';
    const time = new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { timeStyle: 'short', timeZone: loc.timeZone });
    const dateTime = new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', {
      dateStyle: 'short',
      timeStyle: 'short',
      timeZone: loc.timeZone,
    });
    return { m: MESSAGES[lang], time: (iso: string) => time.format(new Date(iso)), dateTime: (d: Date) => dateTime.format(d) };
  }

  /** Journal et notification de HA : utiles au client, jamais bloquants pour la session. */
  private async tell(logMessage: string, notification: string): Promise<void> {
    const { m } = await this.texts();
    await this.deps.ha.logbook(logMessage).catch((e: Error) => log.warning('Journal de HA indisponible', { detail: e.message }));
    await this.deps.ha.notify(m.title, notification).catch((e: Error) => log.warning('Notification de HA impossible', { detail: e.message }));
  }

  async status(): Promise<InterventionStatus> {
    const store = await this.getStore();
    if (this.phase === 'active' && store.active && new Date(store.active.expiresAt) <= this.now()) {
      await this.close('expired');
    }
    const active = store.active ? { ...store.active, activity: this.activity?.snapshot() ?? store.active.activity ?? [] } : null;
    const stats = this.relay?.stats();
    const session = active ? { ...summary(active), connected: (stats?.open ?? 0) > 0, connectedNow: stats?.connected ?? [] } : null;
    return {
      available: this.isAvailable(),
      phase: this.phase,
      session,
      history: store.history.map(summary),
      error: this.lastError,
      tunnel: this.tunnel?.state() ?? 'none',
      durations: DURATIONS_SEC,
    };
  }

  /**
   * Ouvre une session. Rend la main tout de suite (la sauvegarde peut prendre une minute) : le
   * panneau suit la phase `opening` puis `active`, ou lit l'erreur.
   */
  async open(durationSec: number, opener: Opener, note: string | null = null): Promise<InterventionResult> {
    await this.getStore(); // la disponibilité gardée vit dans l'état, à lire avant de décider
    if (!this.isAvailable()) return { ok: false, error: 'not_available' };
    if (!(DURATIONS_SEC as readonly number[]).includes(durationSec)) return { ok: false, error: 'invalid_duration' };
    if (note && [...note.trim()].length > NOTE_MAX_CHARS) return { ok: false, error: 'note_too_long' };
    if (this.phase !== 'idle') return { ok: false, error: 'busy' };
    this.phase = 'opening';
    this.lastError = null;
    this.pending = this.doOpen(durationSec, opener, note?.trim() || null).catch((error: Error) => {
      log.error('Intervention : ouverture en erreur', { detail: error.message });
      this.lastError ??= 'account_failed';
      this.phase = 'idle';
    });
    return { ok: true, value: await this.status() };
  }

  private async doOpen(durationSec: number, opener: Opener, note: string | null): Promise<void> {
    const store = await this.getStore();
    const { m, time, dateTime } = await this.texts();
    const openedAt = this.now();
    const expiresAt = new Date(openedAt.getTime() + durationSec * 1000);
    const fail = async (error: InterventionError, detail: string) => {
      log.error('Intervention : ouverture impossible', { error, detail });
      await this.tunnel?.stop().catch(() => undefined);
      this.tunnel = null;
      await this.relay?.stop().catch(() => undefined);
      this.relay = null;
      await this.deps.ha.disableMaintenanceAccount(store.accountUserId).catch(() => undefined);
      this.lastError = error;
      this.phase = 'idle';
    };

    const backupName = m.backup(dateTime(openedAt));
    try {
      await this.deps.ha.backup(backupName);
    } catch (error) {
      return fail('backup_failed', (error as Error).message);
    }

    this.activity = new ActivityLog(() => this.now());
    const cert = createSessionCert({ notBefore: new Date(openedAt.getTime() - 5 * 60_000), notAfter: new Date(expiresAt.getTime() + 3600_000) });
    try {
      this.relay = await this.deps.startRelay(cert, {
        authorize: (spki) => this.authorize(spki),
        onConnect: (peer) => void this.onConnect(peer),
        tap: (peer) => createTap(this.activity!, peer ? { by: peer.name } : {}),
      });
    } catch (error) {
      return fail('relay_failed', (error as Error).message);
    }

    const password = randomBytes(24).toString('base64url');
    try {
      store.accountUserId = await this.deps.ha.enableMaintenanceAccount(password, store.accountUserId);
    } catch (error) {
      return fail((error as { code?: string }).code === 'conflict' ? 'account_conflict' : 'account_failed', (error as Error).message);
    }

    const session: SessionRecord = {
      id: randomUUID(),
      openedAt: openedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      durationSec,
      openedByName: opener.name,
      openedByHash: opener.id ? createHash('sha256').update(`velarys-ha-user:${opener.id}`).digest('hex') : null,
      certSha256: cert.sha256,
      backupName,
      firstConnectedAt: null,
      closedAt: null,
      closeReason: null,
    };

    const noteText = note ?? m.defaultNote(m.duration[durationSec] ?? `${durationSec / 60} min`);
    if (this.deps.onOpened) {
      try {
        const answer = await this.deps.onOpened({ session, password, cert, note: noteText });
        this.tunnelToken = answer?.tunnelToken ?? null;
        session.ticketId = answer?.ticketId ?? null;
        if (session.ticketId) {
          await this.deps.onTicket?.(session.ticketId, noteText, session.openedAt).catch((e: Error) =>
            log.warning('Intervention : copie locale du fil impossible', { detail: e.message }),
          );
        }
        // Le jeton doit désigner le tunnel que la passkey du gérant a signé avec la liste : un central
        // compromis ne peut pas brancher ce hub sur un tunnel à lui, routé droit vers Home Assistant.
        if (this.tunnelToken && !tokenMatchesTunnel(this.tunnelToken, store.technicians?.tunnelId ?? null)) {
          this.tunnelToken = null;
          return fail('tunnel_mismatch', 'le jeton remis ne désigne pas le tunnel signé par le gérant');
        }
        // Sans jeton (central de développement), l'accès reste en réseau local, par le relais seul.
        if (this.tunnelToken && this.deps.startTunnel) this.tunnel = this.deps.startTunnel(this.tunnelToken);
      } catch (error) {
        return fail('central_failed', (error as Error).message);
      }
    }

    store.active = session;
    await this.save();
    this.phase = 'active';
    // Le relevé est gardé sur disque au fil de l'eau : un redémarrage en pleine session ne le perd pas.
    this.activitySave = setInterval(() => void this.saveActivity(), 15_000);
    this.activitySave.unref?.();
    this.schedule(expiresAt);
    log.info('Intervention ouverte', { session: session.id, until: session.expiresAt, certSha256: cert.sha256 });
    await this.tell(m.logOpened(opener.name, time(session.expiresAt)), m.opened(opener.name, time(session.expiresAt)));
  }

  private async saveActivity(): Promise<void> {
    const store = await this.getStore();
    if (!store.active || !this.activity?.takeChanged()) return;
    store.active.activity = this.activity.snapshot();
    await this.save().catch(() => undefined);
  }

  /** Relevé d'une session (en cours ou passée), tel que le client le voit : pages et sections. */
  async activityOf(sessionId: string): Promise<ActivityEvent[] | null> {
    const store = await this.getStore();
    const events =
      store.active?.id === sessionId
        ? (this.activity?.snapshot() ?? store.active.activity ?? [])
        : (store.history.find((s) => s.id === sessionId)?.activity ?? null);
    return events ? events.filter((e) => CLIENT_KINDS.includes(e.kind)) : null;
  }

  private schedule(expiresAt: Date): void {
    if (this.timer) clearTimeout(this.timer);
    const ms = Math.max(0, expiresAt.getTime() - this.now().getTime());
    this.timer = setTimeout(() => void this.close('expired'), ms);
    this.timer.unref?.();
    if (this.donePoll) clearInterval(this.donePoll);
    if (this.deps.velarysDone) {
      this.donePoll = setInterval(() => void this.checkVelarysDone(), DONE_POLL_MS);
      this.donePoll.unref?.();
    }
  }

  /** Velarys a-t-il signalé la fin dans le fil ? Si oui, le hub ferme. Une erreur attend le tour suivant. */
  async checkVelarysDone(): Promise<void> {
    const session = this.store?.active;
    if (this.phase !== 'active' || !session?.ticketId || !this.deps.velarysDone) return;
    try {
      if (await this.deps.velarysDone(session)) {
        log.info('Intervention : Velarys a signalé la fin', { session: session.id });
        await this.close('velarys');
      }
    } catch (error) {
      log.debug('Intervention : fil illisible pour l’instant', { detail: (error as Error).message });
    }
  }

  /** Première connexion d'un intervenant pendant la session : le client est prévenu, avec son prénom. */
  private async onConnect(peer: AuthorizedPeer | null): Promise<void> {
    const store = await this.getStore();
    const session = store.active;
    if (!session) return;
    const name = peer?.name ?? null;
    const known = session.connectedBy ?? [];
    const knownIds = session.connectedTechnicianIds ?? [];
    const firstOfSession = !session.firstConnectedAt;
    if (!firstOfSession && (!peer || knownIds.includes(peer.id))) return;
    // Le client est prévenu à la première connexion et à chaque nouveau prénom, pas deux fois pour un même prénom.
    const announce = firstOfSession || (name !== null && !known.includes(name));
    const now = this.now().toISOString();
    session.firstConnectedAt ??= now;
    if (name && !known.includes(name)) session.connectedBy = [...known, name];
    if (peer && !knownIds.includes(peer.id)) session.connectedTechnicianIds = [...knownIds, peer.id];
    await this.save();
    if (!announce) return;
    log.info('Intervention : intervenant connecté', { session: session.id, name });
    const { m, time } = await this.texts();
    await this.tell(m.logConnected(name), m.connected(name, time(now), time(session.expiresAt)));
  }

  /** Ferme la session en cours : relais arrêté, compte désactivé, client prévenu. */
  async close(reason: CloseReason): Promise<InterventionResult> {
    if (this.phase !== 'active') return { ok: false, error: 'not_active' };
    this.phase = 'closing';
    const run = this.doClose(reason);
    this.pending = run.catch(() => undefined);
    await run;
    return { ok: true, value: await this.status() };
  }

  private async doClose(reason: CloseReason): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.donePoll) clearInterval(this.donePoll);
    this.donePoll = null;
    if (this.activitySave) clearInterval(this.activitySave);
    this.activitySave = null;
    await this.tunnel?.stop().catch(() => undefined);
    this.tunnel = null;
    await this.relay?.stop().catch(() => undefined);
    this.relay = null;
    this.tunnelToken = null;
    await this.disableAccount();
    await this.finish(reason);
    this.phase = 'idle';
  }

  private async finish(reason: CloseReason): Promise<void> {
    const store = await this.getStore();
    const session = store.active;
    if (!session) return;
    session.closedAt = this.now().toISOString();
    session.closeReason = reason;
    if (this.activity) session.activity = this.activity.snapshot();
    this.activity = null;
    store.history = [session, ...store.history].slice(0, HISTORY_MAX);
    store.active = null;
    await this.save();
    log.info('Intervention close', { session: session.id, reason });
    const { m, time } = await this.texts();
    await this.tell(m.logClosed[reason], reason === 'velarys' ? m.closedByVelarys(time(session.closedAt)) : m.closed(time(session.closedAt)));
    if (this.deps.onClosed) {
      try {
        await this.deps.onClosed(session);
      } catch (error) {
        log.warning('Intervention : fin non remise au central, renvoi au prochain battement', { detail: (error as Error).message });
        store.unreported = [...store.unreported, session].slice(-HISTORY_MAX);
        await this.save();
      }
    }
  }

  /** Désactive le compte ; en cas d'échec (HA pas prêt), réessaie chaque minute jusqu'au succès. */
  private async disableAccount(): Promise<boolean> {
    const store = await this.getStore();
    try {
      await this.deps.ha.disableMaintenanceAccount(store.accountUserId);
      if (this.retryTimer) clearTimeout(this.retryTimer);
      this.retryTimer = null;
      return true;
    } catch (error) {
      log.warning('Compte de maintenance : désactivation à refaire', { detail: (error as Error).message });
      if (!this.retryTimer) {
        this.retryTimer = setTimeout(() => {
          this.retryTimer = null;
          if (this.phase === 'idle') void this.disableAccount();
        }, RETRY_DISABLE_MS);
        this.retryTimer.unref?.();
      }
      return false;
    }
  }

  /**
   * Au démarrage de l'agent : le compte est désactivé quoi qu'il arrive, et une session restée
   * ouverte (arrêt, plantage) est close. Le relais n'a pas survécu au redémarrage.
   */
  async recover(): Promise<void> {
    await this.disableAccount();
    const store = await this.getStore();
    if (store.active) await this.finish('restart');
  }

  /** Arrêt de l'agent (SIGTERM) : couper l'accès avant de partir. */
  async shutdown(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    if (this.donePoll) clearInterval(this.donePoll);
    if (this.activitySave) clearInterval(this.activitySave);
    await this.saveActivity().catch(() => undefined);
    await this.tunnel?.stop().catch(() => undefined);
    this.tunnel = null;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    await this.relay?.stop().catch(() => undefined);
    this.relay = null;
    if (this.phase === 'active' || this.phase === 'opening') await this.disableAccount();
  }
}
