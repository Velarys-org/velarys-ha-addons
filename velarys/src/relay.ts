import { connect as netConnect, type Socket } from 'node:net';
import { connect as tlsConnect, createServer, type TLSSocket } from 'node:tls';
import type { SessionCert } from './cert.js';
import { log } from './log.js';

/**
 * Relais d'une session d'intervention : termine le TLS avec le certificat jetable de la session,
 * puis transmet le flux tel quel à Home Assistant. Rien n'est réécrit (pas d'en-tête de proxy) :
 * HA voit une connexion locale venue de l'add-on, ce qui permet le compte `local_only`.
 *
 * En production il n'écoute que sur 127.0.0.1 : seul le connecteur du tunnel, dans le même
 * conteneur, peut l'atteindre.
 */
export const RELAY_PORT = 8443;

export interface RelayStats {
  /** Connexions ouvertes en ce moment : l'onglet HA de Velarys en garde une (WebSocket). */
  open: number;
  firstConnectedAt: string | null;
}

export interface Relay {
  readonly port: number;
  stats(): RelayStats;
  stop(): Promise<void>;
}

export interface RelayOptions {
  cert: SessionCert;
  upstream: { host: string; port: number; tls: boolean };
  host?: string;
  port?: number;
  /** Appelé à chaque connexion entrante établie (TLS compris). */
  onConnect?: () => void;
  /** Lecteur passif d'une connexion (`activity.ts`) : il reçoit une copie du flux entrant, rien de plus. */
  tap?: () => (chunk: Buffer) => void;
  now?: () => Date;
}

export function relayHost(): string {
  return process.env['VELARYS_RELAY_HOST'] ?? '127.0.0.1';
}

export async function startRelay(options: RelayOptions): Promise<Relay> {
  const now = options.now ?? (() => new Date());
  const sockets = new Set<Socket>();
  let open = 0;
  let firstConnectedAt: string | null = null;

  const server = createServer({ key: options.cert.keyPem, cert: options.cert.certPem, minVersion: 'TLSv1.3' }, (client: TLSSocket) => {
    open += 1;
    firstConnectedAt ??= now().toISOString();
    sockets.add(client);
    // HA en HTTPS chez le client : on rechiffre vers lui (son certificat ne porte pas le nom interne).
    const upstream: Socket = options.upstream.tls
      ? tlsConnect({ host: options.upstream.host, port: options.upstream.port, rejectUnauthorized: false })
      : netConnect(options.upstream.port, options.upstream.host);
    sockets.add(upstream);
    const end = () => {
      client.destroy();
      upstream.destroy();
    };
    client.once('close', () => {
      open -= 1;
      sockets.delete(client);
      end();
    });
    upstream.once('close', () => {
      sockets.delete(upstream);
      end();
    });
    client.on('error', (error) => log.debug('Relais : connexion entrante en erreur', { detail: error.message }));
    upstream.on('error', (error) => log.warning('Relais : Home Assistant injoignable', { detail: error.message }));
    const feed = options.tap?.();
    if (feed) {
      client.on('data', (chunk: Buffer) => {
        try {
          feed(chunk);
        } catch {
          /* le relevé ne gêne jamais le flux */
        }
      });
    }
    client.pipe(upstream).pipe(client);
    try {
      options.onConnect?.();
    } catch {
      /* un suivi d'état en échec ne coupe jamais la connexion */
    }
  });
  server.on('tlsClientError', (error) => log.debug('Relais : poignée de main TLS refusée', { detail: error.message }));

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? RELAY_PORT, options.host ?? relayHost(), () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : (options.port ?? RELAY_PORT);

  return {
    port,
    stats: () => ({ open, firstConnectedAt }),
    stop: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        for (const socket of sockets) socket.destroy();
        sockets.clear();
      }),
  };
}
