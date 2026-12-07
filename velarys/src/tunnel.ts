import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { log } from './log.js';

/**
 * Connecteur du tunnel de maintenance (Cloudflare, mode TCP), lancé pour la durée d'une session et
 * arrêté avec elle : hors session, aucune adresse ne mène au hub. Il ne transporte qu'un flux déjà
 * chiffré par le relais (TLS terminé sur le hub) vers `127.0.0.1:8443`.
 *
 * Le jeton, remis par le central en réponse à la requête signée du hub, passe par l'environnement
 * (`TUNNEL_TOKEN`), jamais par la ligne de commande visible dans la liste des processus. Il ne vit
 * qu'en mémoire. `cloudflared` tourne sous son propre profil AppArmor, sans accès à `/data`.
 */
export const CLOUDFLARED = '/usr/local/bin/cloudflared';
const RESTART_DELAYS_MS = [5_000, 10_000, 30_000, 60_000];
const STOP_GRACE_MS = 5_000;

export type TunnelState = 'starting' | 'connected' | 'down' | 'stopped';

export interface Tunnel {
  state(): TunnelState;
  stop(): Promise<void>;
}

export interface TunnelOptions {
  binary?: string;
  spawnImpl?: typeof spawn;
  onState?(state: TunnelState): void;
  /** Délais de relance, remplaçables pour les essais. */
  restartDelaysMs?: readonly number[];
}

/** Lignes de journal de cloudflared qui disent l'état des connexions vers Cloudflare. */
export function connectionDelta(line: string): number {
  // Les départs d'abord : « Unregistered tunnel connection » contient « registered tunnel connection ».
  if (/(Unregistered tunnel connection|Connection terminated|Serve tunnel error|Retrying connection)/i.test(line)) return -1;
  if (/Registered tunnel connection/i.test(line)) return 1;
  return 0;
}

export function startTunnel(token: string, options: TunnelOptions = {}): Tunnel {
  const binary = options.binary ?? CLOUDFLARED;
  const spawnImpl = options.spawnImpl ?? spawn;
  const delays = options.restartDelaysMs ?? RESTART_DELAYS_MS;
  let child: ChildProcess | null = null;
  let stopped = false;
  let failures = 0;
  let connections = 0;
  let current: TunnelState = 'starting';
  let restartTimer: NodeJS.Timeout | null = null;

  const set = (next: TunnelState) => {
    if (next === current) return;
    current = next;
    log.info('Tunnel de maintenance', { state: next });
    options.onState?.(next);
  };

  const launch = () => {
    connections = 0;
    set('starting');
    child = spawnImpl(binary, ['tunnel', '--no-autoupdate', '--loglevel', 'info', 'run'], {
      // Environnement réduit au nécessaire : le jeton, et un HOME qui ne pointe pas vers /data.
      env: { TUNNEL_TOKEN: token, HOME: '/nonexistent', PATH: '/usr/local/bin:/usr/bin:/bin' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (const stream of [child.stdout, child.stderr]) {
      if (!stream) continue;
      createInterface({ input: stream }).on('line', (line) => {
        const delta = connectionDelta(line);
        // À l'arrêt, cloudflared désinscrit ses connexions une à une : sans ce garde, le journal
        // annonçait « starting » juste avant « stopped ».
        if (delta && !stopped) {
          connections = Math.max(0, connections + delta);
          if (connections > 0) {
            failures = 0;
            set('connected');
          } else set('starting');
        }
        log.debug('cloudflared', { line: line.slice(0, 300) });
      });
    }
    child.once('error', (error) => log.warning('Tunnel : cloudflared n’a pas pu démarrer', { detail: error.message }));
    child.once('exit', (code, signal) => {
      child = null;
      if (stopped) return;
      set('down');
      const delay = delays[Math.min(failures, delays.length - 1)]!;
      failures += 1;
      log.warning('Tunnel : cloudflared arrêté, relance', { code, signal, inMs: delay });
      restartTimer = setTimeout(launch, delay);
      restartTimer.unref?.();
    });
  };

  launch();

  return {
    state: () => current,
    stop: () =>
      new Promise<void>((resolve) => {
        stopped = true;
        if (restartTimer) clearTimeout(restartTimer);
        const proc = child;
        if (!proc) {
          set('stopped');
          return resolve();
        }
        const kill = setTimeout(() => proc.kill('SIGKILL'), STOP_GRACE_MS);
        proc.once('exit', () => {
          clearTimeout(kill);
          set('stopped');
          resolve();
        });
        proc.kill('SIGTERM');
      }),
  };
}
