import { setTimeout as sleep } from 'node:timers/promises';
import { INTERVENTION_USERNAME } from '@velarys/hub-api';
import type { HaWs } from './ha-ws.js';

/**
 * Ce que l'agent fait dans Home Assistant pendant une intervention, par le WebSocket de Core et le
 * jeton du Supervisor (utilisateur « Supervisor » : administrateur, pas propriétaire). Vérifié sur
 * HA 2026.11 avec `hassio_role: default` :
 * - le compte de maintenance se crée, s'active et se désactive ; désactivé, ses jetons meurent tout
 *   de suite et restent morts après réactivation ;
 * - `admin_change_password` est réservé au propriétaire : le mot de passe change donc en supprimant
 *   puis en recréant l'identifiant, ce qui tue aussi les anciens jetons ;
 * - la sauvegarde passe par l'intégration backup de Core, sans rôle Supervisor élevé.
 */
export const MAINTENANCE_NAME = 'Velarys maintenance';
/** Nom de connexion, partagé avec le central : « velarys » seul est souvent pris (compte propriétaire). */
export const MAINTENANCE_USERNAME = INTERVENTION_USERNAME;
const NOTIFICATION_ID = 'velarys_intervention';
const BACKUP_TIMEOUT_MS = 10 * 60_000;

export interface HaLocale {
  language: string;
  timeZone: string;
}

export interface HaActions {
  /**
   * Active le compte de maintenance avec ce mot de passe (créé au premier besoin), administrateur
   * et limité au réseau local. Renvoie son identifiant HA.
   */
  enableMaintenanceAccount(password: string, knownUserId: string | null): Promise<string>;
  /** Désactive le compte et retire son mot de passe. Sans compte, ne fait rien. */
  disableMaintenanceAccount(knownUserId: string | null): Promise<void>;
  /** Sauvegarde locale de HA (sans la base d'historique), attendue jusqu'à sa fin. */
  backup(name: string): Promise<void>;
  logbook(message: string): Promise<void>;
  /** Notification persistante de HA, toujours la même : chaque appel remplace la précédente. */
  notify(title: string, message: string): Promise<void>;
  locale(): Promise<HaLocale>;
}

/** Le nom d'utilisateur est déjà pris par un compte qui n'est pas celui de Velarys. */
export class AccountConflictError extends Error {
  readonly code = 'conflict';
}

interface HaUser {
  id: string;
  name: string | null;
  system_generated: boolean;
  credentials: { type: string }[];
}

export function createHaActions(
  openWs: () => Promise<HaWs>,
  options: { pollMs?: number; idleGraceMs?: number } = {},
): HaActions {
  const pollMs = options.pollMs ?? 2000;
  const idleGraceMs = options.idleGraceMs ?? 10_000;

  async function withWs<T>(fn: (ws: HaWs) => Promise<T>): Promise<T> {
    const ws = await openWs();
    try {
      return await fn(ws);
    } finally {
      ws.close();
    }
  }

  /**
   * Le compte de Velarys : par son identifiant connu, sinon par son nom (add-on réinstallé). Jamais
   * un compte système, jamais un compte qui ne porte pas ce nom.
   */
  async function findAccount(ws: HaWs, knownUserId: string | null): Promise<HaUser | null> {
    const users = await ws.command<HaUser[]>({ type: 'config/auth/list' });
    const mine = users.filter((u) => !u.system_generated && u.name === MAINTENANCE_NAME);
    return mine.find((u) => u.id === knownUserId) ?? mine[0] ?? null;
  }

  /**
   * Retire le mot de passe du compte. L'API supprime par nom d'utilisateur, quel que soit le compte :
   * on ne l'appelle que si notre compte a bien un identifiant, pour ne jamais toucher celui d'un
   * compte du client qui s'appellerait aussi « velarys ».
   */
  async function removeCredential(ws: HaWs, user: HaUser): Promise<void> {
    if (!user.credentials.some((c) => c.type === 'homeassistant')) return;
    await ws.command({ type: 'config/auth_provider/homeassistant/delete', username: MAINTENANCE_USERNAME });
  }

  return {
    enableMaintenanceAccount: (password, knownUserId) =>
      withWs(async (ws) => {
        let user = await findAccount(ws, knownUserId);
        if (!user) {
          const created = await ws.command<{ user: HaUser }>({
            type: 'config/auth/create',
            name: MAINTENANCE_NAME,
            group_ids: ['system-admin'],
            local_only: true,
          });
          user = { ...created.user, credentials: [] };
        }
        await removeCredential(ws, user);
        try {
          await ws.command({
            type: 'config/auth_provider/homeassistant/create',
            user_id: user.id,
            username: MAINTENANCE_USERNAME,
            password,
          });
        } catch (error) {
          if (/username_exists|already/i.test((error as Error).message)) throw new AccountConflictError((error as Error).message);
          throw error;
        }
        // Réaffirmé à chaque session : un administrateur a pu changer ces réglages entre-temps.
        await ws.command({
          type: 'config/auth/update',
          user_id: user.id,
          name: MAINTENANCE_NAME,
          is_active: true,
          local_only: true,
          group_ids: ['system-admin'],
        });
        return user.id;
      }),

    disableMaintenanceAccount: (knownUserId) =>
      withWs(async (ws) => {
        const user = await findAccount(ws, knownUserId);
        if (!user) return;
        await ws.command({ type: 'config/auth/update', user_id: user.id, is_active: false });
        await removeCredential(ws, user);
      }),

    backup: (name) =>
      withWs(async (ws) => {
        const agents = await ws.command<{ agents: { agent_id: string }[] }>({ type: 'backup/agents/info' });
        const agentId = agents.agents.find((a) => a.agent_id.endsWith('.local'))?.agent_id ?? 'hassio.local';
        await ws.command({
          type: 'backup/generate',
          agent_ids: [agentId],
          name,
          include_homeassistant: true,
          include_database: false,
        });
        const start = Date.now();
        for (;;) {
          await sleep(pollMs);
          const info = await ws.command<{ backups: { name: string }[]; state: string }>({ type: 'backup/info' });
          if (info.backups.some((b) => b.name === name)) return;
          // Revenue au repos sans notre sauvegarde : elle a échoué.
          if (info.state === 'idle' && Date.now() - start > idleGraceMs) throw new Error('sauvegarde non créée');
          if (Date.now() - start > BACKUP_TIMEOUT_MS) throw new Error('sauvegarde trop longue');
        }
      }),

    logbook: (message) =>
      withWs((ws) =>
        ws.command({ type: 'call_service', domain: 'logbook', service: 'log', service_data: { name: 'Velarys', message } }),
      ).then(() => undefined),

    notify: (title, message) =>
      withWs((ws) =>
        ws.command({
          type: 'call_service',
          domain: 'persistent_notification',
          service: 'create',
          service_data: { title, message, notification_id: NOTIFICATION_ID },
        }),
      ).then(() => undefined),

    locale: () =>
      withWs(async (ws) => {
        const config = await ws.command<{ language?: string; time_zone?: string }>({ type: 'get_config' });
        return { language: config.language ?? 'fr', timeZone: config.time_zone ?? 'Europe/Paris' };
      }),
  };
}
