import { connect as netConnect, type Socket } from 'node:net';
import { spkiSha256 } from '@velarys/hub-api';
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
  /** Prénoms des intervenants connectés en ce moment. */
  connected: string[];
  /** Les mêmes, par identifiant dans la liste signée (contrat 0.7.0). */
  connectedIds: string[];
}

/** Intervenant reconnu à la clé de son poste (liste signée par le gérant). */
export interface AuthorizedPeer {
  id: string;
  name: string;
}

export interface Relay {
  readonly port: number;
  stats(): RelayStats;
  /** Après un changement de liste : coupe les connexions d'intervenants qui n'y sont plus. */
  recheck(): void;
  stop(): Promise<void>;
}

export interface RelayOptions {
  cert: SessionCert;
  upstream: { host: string; port: number; tls: boolean };
  host?: string;
  port?: number;
  /**
   * TLS mutuel : l'intervenant dont la clé (empreinte SPKI de son certificat client) est autorisée,
   * ou `null` pour refuser. Absent, toute connexion est acceptée (essais du relais seul).
   */
  authorize?: (spkiSha256: string) => AuthorizedPeer | null;
  /** Appelé à chaque connexion entrante acceptée (TLS compris). */
  onConnect?: (peer: AuthorizedPeer | null) => void;
  /** Lecteur passif d'une connexion (`activity.ts`) : il reçoit une copie du flux entrant, rien de plus. */
  tap?: (peer: AuthorizedPeer | null) => (chunk: Buffer) => void;
  now?: () => Date;
}

export function relayHost(): string {
  return process.env['VELARYS_RELAY_HOST'] ?? '127.0.0.1';
}

export async function startRelay(options: RelayOptions): Promise<Relay> {
  const now = options.now ?? (() => new Date());
  const sockets = new Set<Socket>();
  /** Connexions entrantes acceptées, avec la clé qui les a ouvertes. */
  const clients = new Map<TLSSocket, { spki: string | null; peer: AuthorizedPeer | null }>();
  let open = 0;
  let firstConnectedAt: string | null = null;

  const server = createServer(
    {
      key: options.cert.keyPem,
      cert: options.cert.certPem,
      minVersion: 'TLSv1.3',
      // Certificat client demandé, sans autorité : c'est l'empreinte de sa clé qui compte.
      requestCert: Boolean(options.authorize),
      rejectUnauthorized: false,
    },
    (client: TLSSocket) => {
    let spki: string | null = null;
    let peer: AuthorizedPeer | null = null;
    if (options.authorize) {
      const presented = client.getPeerX509Certificate();
      spki = presented ? spkiSha256(presented.publicKey) : null;
      peer = spki ? options.authorize(spki) : null;
      if (!peer) {
        log.warning('Relais : connexion refusée, clé d’intervenant absente ou non autorisée', { spki: spki?.slice(0, 16) ?? null });
        client.destroy();
        return;
      }
    }
    clients.set(client, { spki, peer });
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
      clients.delete(client);
      end();
    });
    upstream.once('close', () => {
      sockets.delete(upstream);
      end();
    });
    client.on('error', (error) => log.debug('Relais : connexion entrante en erreur', { detail: error.message }));
    upstream.on('error', (error) => log.warning('Relais : Home Assistant injoignable', { detail: error.message }));
    const feed = options.tap?.(peer);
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
      options.onConnect?.(peer);
    } catch {
      /* un suivi d'état en échec ne coupe jamais la connexion */
    }
    },
  );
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
    stats: () => ({
      open,
      firstConnectedAt,
      connected: [...new Set([...clients.values()].map((c) => c.peer?.name).filter((n): n is string => Boolean(n)))],
      connectedIds: [...new Set([...clients.values()].map((c) => c.peer?.id).filter((n): n is string => Boolean(n)))],
    }),
    recheck: () => {
      if (!options.authorize) return;
      for (const [socket, c] of clients) {
        if (!c.spki || !options.authorize(c.spki)) {
          log.info('Relais : intervenant retiré de la liste, connexion coupée', { name: c.peer?.name ?? null });
          socket.destroy();
        }
      }
    },
    stop: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        for (const socket of sockets) socket.destroy();
        sockets.clear();
      }),
  };
}
