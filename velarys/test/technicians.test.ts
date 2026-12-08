import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { createServer as createHttpServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { afterEach, describe, expect, it } from 'vitest';
import { createSelfSignedCert, TECHNICIAN_LIST_KIND, type TechnicianListStatement } from '@velarys/hub-api';
import { FakeAuthenticator } from '@velarys/hub-api/testing';
import { createSessionCert } from '../src/cert.js';
import { centralReporter } from '../src/intervention-central.js';
import { setLogLevel } from '../src/log.js';
import { startRelay, type AuthorizedPeer, type Relay } from '../src/relay.js';

setLogLevel('error');

/** Poste d'intervenant : sa clé et son certificat client, comme `yarn connect --enroll`. */
function workstation(name: string) {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const cert = createSelfSignedCert({ notBefore: new Date(Date.now() - 60_000), notAfter: new Date(Date.now() + 3600_000), privateKey, commonName: name });
  return { name, cert };
}

describe('relais : TLS mutuel', () => {
  let upstream: Server;
  let relay: Relay;
  afterEach(async () => {
    await relay?.stop();
    await new Promise<void>((r) => upstream.close(() => r()));
  });

  async function setup(allowed: Map<string, AuthorizedPeer>) {
    upstream = createHttpServer((_req, res) => {
      res.writeHead(200, { 'content-length': 2, connection: 'close' });
      res.end('ok');
    });
    await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
    const connected: (string | null)[] = [];
    relay = await startRelay({
      cert: createSessionCert({ notBefore: new Date(Date.now() - 60_000), notAfter: new Date(Date.now() + 3600_000) }),
      host: '127.0.0.1',
      port: 0,
      upstream: { host: '127.0.0.1', port: (upstream.address() as AddressInfo).port, tls: false },
      authorize: (spki) => allowed.get(spki) ?? null,
      onConnect: (peer) => connected.push(peer?.name ?? null),
    });
    return connected;
  }

  /** Requête à travers le relais ; `null` = connexion refusée. */
  function get(client?: { cert: { keyPem: string; certPem: string } }): Promise<string | null> {
    return new Promise((resolve) => {
      const socket = tlsConnect({
        host: '127.0.0.1',
        port: relay.port,
        rejectUnauthorized: false,
        ...(client ? { key: client.cert.keyPem, cert: client.cert.certPem } : {}),
      });
      let data = '';
      socket.on('secureConnect', () => socket.write('GET / HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n'));
      socket.on('data', (c) => (data += c.toString()));
      socket.on('close', () => resolve(data.includes('\r\n\r\nok') ? 'ok' : null));
      socket.on('error', () => resolve(null));
    });
  }

  it('n’ouvre HA qu’à la clé d’un intervenant de la liste, et sait qui c’est', async () => {
    const julien = workstation('Julien');
    const intrus = workstation('Intrus');
    const connected = await setup(new Map([[julien.cert.spkiSha256, { id: 't1', name: 'Julien' }]]));
    expect(await get(julien)).toBe('ok');
    expect(await get(intrus)).toBeNull();
    expect(await get()).toBeNull();
    expect(connected).toEqual(['Julien']);
  });

  it('un intervenant retiré de la liste est coupé sur-le-champ', async () => {
    const julien = workstation('Julien');
    const allowed = new Map([[julien.cert.spkiSha256, { id: 't1', name: 'Julien' }]]);
    await setup(allowed);
    const socket = tlsConnect({ host: '127.0.0.1', port: relay.port, rejectUnauthorized: false, key: julien.cert.keyPem, cert: julien.cert.certPem });
    await new Promise<void>((r) => socket.once('secureConnect', () => r()));
    await new Promise((r) => setTimeout(r, 30));
    expect(relay.stats()).toMatchObject({ open: 1, connected: ['Julien'] });
    const closed = new Promise<void>((r) => socket.once('close', () => r()));
    allowed.clear();
    relay.recheck();
    await closed;
    await new Promise((r) => setTimeout(r, 30));
    expect(relay.stats().open).toBe(0);
  });
});

describe('liste reçue avec le battement', () => {
  const HUB = randomUUID();
  const reporterFor = (manager: FakeAuthenticator, keys = [manager.managerKey]) =>
    centralReporter({
      centralUrl: 'http://central.test',
      loadIdentity: async () => ({ hubId: HUB, privateKeyPem: '', centralUrl: 'http://central.test', enrolledAt: '' }),
      // Central de test : passkeys lues sur lui (en production, épinglées dans l'add-on).
      fetchImpl: (async () => new Response(JSON.stringify({ keys }))) as typeof fetch,
    });
  const list = (over: Partial<TechnicianListStatement> = {}): TechnicianListStatement => ({
    v: 2 as const,
    kind: TECHNICIAN_LIST_KIND as typeof TECHNICIAN_LIST_KIND,
    hubId: HUB,
    tunnelId: '0C4A7D2E-5B6F-4A1C-9D8E-7F6A5B4C3D2E',
    issuedAt: '2026-12-01T10:00:00.000Z',
    technicians: [{ id: randomUUID(), name: 'Julien', spkiSha256: 'ab'.repeat(32) }],
    ...over,
  });

  it('appliquée si signée par une passkey de gérant pour ce hub', async () => {
    const manager = new FakeAuthenticator();
    const statement = list();
    const applied = await reporterFor(manager).technicians(manager.signTechnicians(statement), null);
    expect(applied).toEqual({ issuedAt: statement.issuedAt, tunnelId: '0c4a7d2e-5b6f-4a1c-9d8e-7f6a5b4c3d2e', technicians: statement.technicians });
  });

  it('ignorée : déjà appliquée, plus ancienne, autre hub, passkey non gérante, inconnue', async () => {
    const manager = new FakeAuthenticator();
    const signed = manager.signTechnicians(list());
    const r = reporterFor(manager);
    expect(await r.technicians(signed, '2026-12-01T10:00:00.000Z')).toBeNull();
    expect(await r.technicians(signed, '2026-12-01T11:00:00.000Z')).toBeNull();
    expect(await r.technicians(manager.signTechnicians(list({ hubId: randomUUID() })), null)).toBeNull();
    expect(await reporterFor(manager, [manager.replyKey]).technicians(signed, null)).toBeNull();
    expect(await reporterFor(new FakeAuthenticator()).technicians(signed, null)).toBeNull();
    expect(await r.technicians({ statement: list(), assertion: {} } as unknown, null)).toBeNull();
  });
});
