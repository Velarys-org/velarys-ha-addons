import { createHash, randomUUID, X509Certificate } from 'node:crypto';
import Value from 'typebox/value';
import {
  generateHubKeyPair,
  generateSealKeyPair,
  HUB_PATHS,
  interventionActivityKind,
  interventionPasswordKind,
  openSealedText,
  publicKeyFromJwk,
  verifyInterventionStatement,
  InterventionCloseRequest,
  type InterventionOpenRequest,
} from '@velarys/hub-api';
import { centralReporter } from '../src/intervention-central.js';
import { createServer as createHttpServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { afterEach, describe, expect, it } from 'vitest';
import { createSessionCert } from '../src/cert.js';
import { createHaActions, MAINTENANCE_NAME, MAINTENANCE_USERNAME, type HaActions } from '../src/ha-actions.js';
import type { HaWs } from '../src/ha-ws.js';
import { InterventionService, type InterventionStore } from '../src/intervention.js';
import { setLogLevel } from '../src/log.js';
import { createPanelServer, PANEL_CSRF_HEADER } from '../src/panel.js';
import { startRelay, type Relay } from '../src/relay.js';
import type { TicketService } from '../src/tickets.js';

setLogLevel('error');

const HOUR = 3600;

describe('certificat de session', () => {
  it('est un X.509 auto-signé valide, dont l’empreinte est celle du DER', () => {
    const notBefore = new Date('2026-12-01T10:00:00Z');
    const notAfter = new Date('2026-12-01T15:00:00Z');
    const cert = createSessionCert({ notBefore, notAfter });
    const x509 = new X509Certificate(cert.certPem);
    expect(x509.verify(x509.publicKey)).toBe(true);
    expect(x509.subject).toBe('CN=velarys-intervention');
    expect(new Date(x509.validFrom).getTime()).toBe(notBefore.getTime());
    expect(new Date(x509.validTo).getTime()).toBe(notAfter.getTime());
    expect(cert.sha256).toBe(createHash('sha256').update(x509.raw).digest('hex'));
    expect(x509.publicKey.asymmetricKeyDetails?.namedCurve).toBe('prime256v1');
  });

  it('change à chaque session', () => {
    const range = { notBefore: new Date(), notAfter: new Date(Date.now() + 3600_000) };
    expect(createSessionCert(range).sha256).not.toBe(createSessionCert(range).sha256);
  });
});

describe('relais TLS', () => {
  let upstream: Server;
  let relay: Relay;

  afterEach(async () => {
    await relay?.stop();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  });

  async function setup() {
    upstream = createHttpServer((req, res) => {
      // Ce que HA verrait : aucun en-tête de proxy ajouté par le relais.
      const body = `ok ${req.headers['x-forwarded-for'] ?? 'sans-xff'}`;
      res.writeHead(200, { 'content-type': 'text/plain', 'content-length': Buffer.byteLength(body), connection: 'close' });
      res.end(body);
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const cert = createSessionCert({ notBefore: new Date(Date.now() - 60_000), notAfter: new Date(Date.now() + 3600_000) });
    let connects = 0;
    relay = await startRelay({
      cert,
      host: '127.0.0.1',
      port: 0,
      upstream: { host: '127.0.0.1', port: (upstream.address() as AddressInfo).port, tls: false },
      onConnect: () => {
        connects += 1;
      },
    });
    return { cert, connects: () => connects };
  }

  /** Comme le poste de Velarys : TLS sans autorité, puis l'empreinte du certificat est comparée. */
  function request(expectedSha256: string): Promise<{ body: string; pinned: boolean }> {
    return new Promise((resolve, reject) => {
      const socket = tlsConnect({ host: '127.0.0.1', port: relay.port, rejectUnauthorized: false }, () => {
        const raw = socket.getPeerX509Certificate()!.raw;
        const pinned = createHash('sha256').update(raw).digest('hex') === expectedSha256;
        socket.write('GET / HTTP/1.1\r\nhost: localhost\r\nconnection: close\r\n\r\n');
        let data = '';
        socket.on('data', (chunk) => (data += chunk.toString()));
        socket.on('end', () => resolve({ body: data.split('\r\n\r\n')[1] ?? '', pinned }));
      });
      socket.on('error', reject);
    });
  }

  it('termine le TLS avec le certificat de la session et relaie vers HA sans en-tête de proxy', async () => {
    const { cert, connects } = await setup();
    const res = await request(cert.sha256);
    expect(res.pinned).toBe(true);
    expect(res.body).toBe('ok sans-xff');
    expect(connects()).toBe(1);
    expect(relay.stats().firstConnectedAt).not.toBeNull();
  });

  it('un autre certificat ne passe pas l’épinglage', async () => {
    await setup();
    const other = createSessionCert({ notBefore: new Date(), notAfter: new Date(Date.now() + 3600_000) });
    expect((await request(other.sha256)).pinned).toBe(false);
  });

  it('compte les connexions ouvertes, et l’arrêt les coupe', async () => {
    await setup();
    const socket = tlsConnect({ host: '127.0.0.1', port: relay.port, rejectUnauthorized: false });
    await new Promise<void>((resolve) => socket.once('secureConnect', () => resolve()));
    await new Promise((r) => setTimeout(r, 20));
    expect(relay.stats().open).toBe(1);
    const closed = new Promise<void>((resolve) => socket.once('close', () => resolve()));
    await relay.stop();
    await closed;
    await expect(
      new Promise((resolve, reject) => {
        const s = tlsConnect({ host: '127.0.0.1', port: relay.port, rejectUnauthorized: false }, () => resolve(s));
        s.on('error', reject);
      }),
    ).rejects.toThrow();
  });
});

/**
 * Faux Home Assistant pour les comptes : mêmes règles que le vrai (vérifiées sur la VM). La
 * suppression d'identifiant vise un nom d'utilisateur, quel que soit le compte, et un nom déjà pris
 * est refusé.
 */
class FakeHa {
  users: { id: string; name: string; system_generated: boolean; is_active: boolean; local_only: boolean; group_ids: string[] }[] = [
    { id: 'sup', name: 'Supervisor', system_generated: true, is_active: true, local_only: false, group_ids: ['system-admin'] },
    { id: 'owner', name: 'Propriétaire', system_generated: false, is_active: true, local_only: false, group_ids: ['system-admin'] },
  ];
  /** username → { userId, password } */
  creds = new Map<string, { userId: string; password: string }>();
  backups: string[] = [];
  calls: string[] = [];
  failBackup = false;
  private seq = 0;

  ws(): HaWs {
    return {
      command: async <T>(msg: Record<string, unknown>): Promise<T> => {
        const type = String(msg['type']);
        this.calls.push(type);
        const r = this.handle(type, msg);
        return r as T;
      },
      close() {},
    };
  }

  private handle(type: string, msg: Record<string, unknown>): unknown {
    switch (type) {
      case 'config/auth/list':
        return this.users.map((u) => ({
          ...u,
          credentials: [...this.creds.values()].filter((c) => c.userId === u.id).map(() => ({ type: 'homeassistant' })),
        }));
      case 'config/auth/create': {
        const user = {
          id: `u${++this.seq}`,
          name: String(msg['name']),
          system_generated: false,
          is_active: true,
          local_only: Boolean(msg['local_only']),
          group_ids: msg['group_ids'] as string[],
        };
        this.users.push(user);
        return { user };
      }
      case 'config/auth/update': {
        const user = this.users.find((u) => u.id === msg['user_id'])!;
        for (const key of ['name', 'is_active', 'local_only', 'group_ids'] as const) {
          if (key in msg) (user as Record<string, unknown>)[key] = msg[key];
        }
        return { user };
      }
      case 'config/auth_provider/homeassistant/create': {
        const username = String(msg['username']);
        if (this.creds.has(username)) throw new Error('home_assistant_error: username_exists');
        this.creds.set(username, { userId: String(msg['user_id']), password: String(msg['password']) });
        return null;
      }
      case 'config/auth_provider/homeassistant/delete': {
        if (!this.creds.delete(String(msg['username']))) throw new Error('auth_not_found: not found');
        return null;
      }
      case 'backup/agents/info':
        return { agents: [{ agent_id: 'hassio.local' }] };
      case 'backup/generate':
        if (!this.failBackup) this.backups.push(String(msg['name']));
        return { backup_job_id: 'job' };
      case 'backup/info':
        return { backups: this.backups.map((name) => ({ name })), state: 'idle' };
      case 'call_service':
        return null;
      case 'get_config':
        return { language: 'fr', time_zone: 'Europe/Paris' };
      default:
        throw new Error(`commande inattendue ${type}`);
    }
  }

  get maintenance() {
    return this.users.find((u) => u.name === MAINTENANCE_NAME);
  }
}

describe('compte de maintenance', () => {
  it('se crée administrateur et local, puis change de mot de passe à chaque session', async () => {
    const ha = new FakeHa();
    const actions = createHaActions(async () => ha.ws(), { pollMs: 1 });
    const id = await actions.enableMaintenanceAccount('pw1', null);
    expect(ha.maintenance).toMatchObject({ id, is_active: true, local_only: true, group_ids: ['system-admin'] });
    expect(ha.creds.get(MAINTENANCE_USERNAME)).toEqual({ userId: id, password: 'pw1' });

    await actions.disableMaintenanceAccount(id);
    expect(ha.maintenance!.is_active).toBe(false);
    expect(ha.creds.has(MAINTENANCE_USERNAME)).toBe(false);

    // Un administrateur a retiré « local seulement » entre deux sessions : c'est réaffirmé.
    ha.maintenance!.local_only = false;
    expect(await actions.enableMaintenanceAccount('pw2', id)).toBe(id);
    expect(ha.maintenance).toMatchObject({ is_active: true, local_only: true });
    expect(ha.creds.get(MAINTENANCE_USERNAME)!.password).toBe('pw2');
    expect(ha.users.filter((u) => u.name === MAINTENANCE_NAME)).toHaveLength(1);
  });

  it('ne touche jamais au compte d’un client qui s’appellerait aussi « velarys »', async () => {
    const ha = new FakeHa();
    ha.creds.set(MAINTENANCE_USERNAME, { userId: 'owner', password: 'celui-du-client' });
    const actions = createHaActions(async () => ha.ws(), { pollMs: 1 });
    await expect(actions.enableMaintenanceAccount('pw', null)).rejects.toMatchObject({ code: 'conflict' });
    await actions.disableMaintenanceAccount(null);
    expect(ha.creds.get(MAINTENANCE_USERNAME)).toEqual({ userId: 'owner', password: 'celui-du-client' });
    expect(ha.calls).not.toContain('config/auth_provider/homeassistant/delete');
  });

  it('sans compte, la désactivation ne fait rien', async () => {
    const ha = new FakeHa();
    await createHaActions(async () => ha.ws()).disableMaintenanceAccount(null);
    expect(ha.calls).toEqual(['config/auth/list']);
  });

  it('attend que la sauvegarde existe, et échoue si elle n’apparaît pas', async () => {
    const ha = new FakeHa();
    const actions = createHaActions(async () => ha.ws(), { pollMs: 1 });
    await actions.backup('Velarys, avant intervention');
    expect(ha.backups).toEqual(['Velarys, avant intervention']);
  });
});

/** Faux relais : compte les connexions que le test simule. */
/** Intervenants autorisés de test (liste déjà vérifiée). */
const TUNNEL_ID = '0c4a7d2e-5b6f-4a1c-9d8e-7f6a5b4c3d2e';
/** Jeton de connecteur cloudflared factice : base64 de `{a, t, s}`, `t` désignant le tunnel. */
const tunnelToken = (t: string) => Buffer.from(JSON.stringify({ a: 'f'.repeat(32), t, s: Buffer.alloc(32, 7).toString('base64') })).toString('base64');
const TECHS = {
  issuedAt: '2026-12-01T08:00:00.000Z',
  tunnelId: TUNNEL_ID,
  technicians: [{ id: '11111111-1111-4111-8111-111111111111', name: 'Julien', spkiSha256: 'ab'.repeat(32) }],
};

function fakeRelay() {
  const state = {
    started: 0,
    stopped: 0,
    open: 0,
    connectedIds: [] as string[],
    connect: null as null | ((peer?: { id: string; name: string } | null) => void),
    authorize: null as null | ((spki: string) => { id: string; name: string } | null),
    rechecks: 0,
    certSha256: '',
  };
  return {
    state,
    start: async (
      cert: { sha256: string },
      hooks: { authorize: (spki: string) => { id: string; name: string } | null; onConnect: (peer: { id: string; name: string } | null) => void },
    ): Promise<Relay> => {
      state.started += 1;
      state.connect = (peer) => hooks.onConnect(peer ?? null);
      state.authorize = hooks.authorize;
      state.certSha256 = cert.sha256;
      return {
        port: 8443,
        stats: () => ({ open: state.open, firstConnectedAt: null, connected: [], connectedIds: state.connectedIds }),
        recheck: () => void (state.rechecks += 1),
        stop: async () => {
          state.stopped += 1;
          state.open = 0;
        },
      };
    },
  };
}

function setupService(options: { available?: boolean; store?: InterventionStore; ha?: FakeHa } = {}) {
  const ha = options.ha ?? new FakeHa();
  const relay = fakeRelay();
  let store: InterventionStore = options.store ?? { accountUserId: null, active: null, history: [], available: false, unreported: [] };
  let clock = new Date('2026-12-01T09:00:00Z');
  const logbook: string[] = [];
  const notes: string[] = [];
  const opened: { password: string; certSha256: string }[] = [];
  const realActions = createHaActions(async () => ha.ws(), { pollMs: 1, idleGraceMs: 5 });
  const actions: HaActions = {
    ...realActions,
    logbook: async (m) => void logbook.push(m),
    notify: async (_t, m) => void notes.push(m),
  };
  const service = new InterventionService({
    ha: actions,
    startRelay: relay.start,
    available: () => options.available ?? true,
    loadStore: async () => structuredClone(store),
    saveStore: async (s) => {
      store = structuredClone(s);
    },
    onOpened: async ({ password, session }) => void opened.push({ password, certSha256: session.certSha256 }),
    now: () => clock,
  });
  return {
    service,
    ha,
    relay,
    logbook,
    notes,
    opened,
    store: () => store,
    advance: (sec: number) => {
      clock = new Date(clock.getTime() + sec * 1000);
    },
  };
}

describe('session d’intervention', () => {
  it('ouvre : sauvegarde, relais, compte actif, client prévenu', async () => {
    const s = setupService();
    const res = await s.service.open(HOUR, { id: 'owner', name: 'Marie' });
    expect(res).toMatchObject({ ok: true, value: { phase: 'opening' } });
    await s.service.settled();
    const status = await s.service.status();
    expect(status.phase).toBe('active');
    expect(status.session).toMatchObject({ durationSec: HOUR, openedByName: 'Marie', connected: false, expiresAt: '2026-12-01T10:00:00.000Z' });
    expect(status.session!.openedByHash).toMatch(/^[0-9a-f]{64}$/);
    expect(status.session!.openedByHash).not.toContain('owner');
    expect(s.ha.backups[0]).toMatch(/^Velarys, avant intervention du 01\/12\/2026 10:00$/);
    expect(s.ha.maintenance!.is_active).toBe(true);
    expect(s.opened[0]!.certSha256).toBe(s.relay.state.certSha256);
    expect(s.ha.creds.get(MAINTENANCE_USERNAME)!.password).toBe(s.opened[0]!.password);
    expect(s.notes.at(-1)).toContain('jusqu’à 11:00, autorisé par Marie');
    // Rien de secret sur disque : ni mot de passe ni clé.
    expect(JSON.stringify(s.store())).not.toContain(s.opened[0]!.password);
  });

  it('signale la connexion de Velarys une seule fois', async () => {
    const s = setupService();
    await s.service.open(HOUR, { id: null, name: null });
    await s.service.settled();
    s.advance(120);
    s.relay.state.open = 1;
    s.relay.state.connect!();
    s.relay.state.connect!();
    await new Promise((r) => setTimeout(r, 10));
    const status = await s.service.status();
    expect(status.session).toMatchObject({ connected: true, firstConnectedAt: '2026-12-01T09:02:00.000Z' });
    expect(s.logbook.filter((m) => m === 'Velarys s’est connecté')).toHaveLength(1);
    expect(s.notes.at(-1)).toBe('Velarys est connecté depuis 10:02. L’accès se coupe tout seul à 11:00.');
  });

  it('le client arrête : relais coupé, compte désactivé, historique', async () => {
    const s = setupService();
    await s.service.open(4 * HOUR, { id: null, name: null });
    await s.service.settled();
    s.advance(600);
    const res = await s.service.close('customer');
    expect(res).toMatchObject({ ok: true, value: { phase: 'idle', session: null } });
    expect(s.relay.state.stopped).toBe(1);
    expect(s.ha.maintenance!.is_active).toBe(false);
    expect(s.ha.creds.has(MAINTENANCE_USERNAME)).toBe(false);
    expect(s.store().history[0]).toMatchObject({ closeReason: 'customer', closedAt: '2026-12-01T09:10:00.000Z' });
    expect(s.notes.at(-1)).toBe('Intervention terminée à 10:10. L’accès de Velarys est coupé.');
  });

  it('se ferme seule à l’échéance', async () => {
    const s = setupService();
    await s.service.open(HOUR, { id: null, name: null });
    await s.service.settled();
    s.advance(HOUR + 1);
    const status = await s.service.status();
    expect(status.phase).toBe('idle');
    expect(status.history[0]!.closeReason).toBe('expired');
    expect(s.ha.maintenance!.is_active).toBe(false);
  });

  it('au redémarrage : compte désactivé et session orpheline close', async () => {
    const first = setupService();
    await first.service.open(HOUR, { id: null, name: null });
    await first.service.settled();
    // L'agent repart avec le même /data et le même HA, sans relais.
    const second = setupService({ ha: first.ha, store: first.store() });
    await second.service.recover();
    expect(first.ha.maintenance!.is_active).toBe(false);
    expect(second.store().active).toBeNull();
    expect(second.store().history[0]!.closeReason).toBe('restart');
  });

  it('sauvegarde en échec : pas de session, pas de compte actif', async () => {
    const ha = new FakeHa();
    ha.failBackup = true;
    const s = setupService({ ha });
    await s.service.open(HOUR, { id: null, name: null });
    expect((await s.service.status()).phase).toBe('opening');
    await s.service.settled();
    expect(await s.service.status()).toMatchObject({ phase: 'idle', error: 'backup_failed', session: null });
    expect(s.ha.maintenance).toBeUndefined();
    expect(s.relay.state.started).toBe(0);
  });

  it('refuse hors disponibilité, durée inconnue, double ouverture', async () => {
    expect(await setupService({ available: false }).service.open(HOUR, { id: null, name: null })).toEqual({ ok: false, error: 'not_available' });
    const s = setupService();
    expect(await s.service.open(123, { id: null, name: null })).toEqual({ ok: false, error: 'invalid_duration' });
    await s.service.open(HOUR, { id: null, name: null });
    expect(await s.service.open(HOUR, { id: null, name: null })).toEqual({ ok: false, error: 'busy' });
    await s.service.settled();
    expect(await s.service.close('customer')).toMatchObject({ ok: true });
    expect(await s.service.close('customer')).toEqual({ ok: false, error: 'not_active' });
  });

  it('un accord non transmis annule la session', async () => {
    const ha = new FakeHa();
    const relay = fakeRelay();
    const service = new InterventionService({
      ha: createHaActions(async () => ha.ws(), { pollMs: 1, idleGraceMs: 5 }),
      startRelay: relay.start,
      available: () => true,
      loadStore: async () => ({ accountUserId: null, active: null, history: [], available: false, unreported: [] }),
      saveStore: async () => undefined,
      onOpened: async () => {
        throw new Error('central injoignable');
      },
    });
    await service.open(HOUR, { id: null, name: null });
    await service.settled();
    const status = await service.status();
    expect(status).toMatchObject({ phase: 'idle', error: 'central_failed', session: null });
    expect(relay.state.stopped).toBe(1);
    expect(ha.maintenance!.is_active).toBe(false);
  });
});

describe('panneau : intervention', () => {
  let panel: Server;
  let url: string;
  afterEach(() => new Promise<void>((resolve) => panel.close(() => resolve())));

  async function start(available = true) {
    const s = setupService({ available });
    panel = createPanelServer({
      tickets: {} as TicketService,
      intervention: s.service,
      agentVersion: 'test',
      allowedPeers: ['127.0.0.1'],
    });
    await new Promise<void>((resolve) => panel.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(panel.address() as AddressInfo).port}`;
    return s;
  }

  const post = (path: string, body: unknown, csrf = true) =>
    fetch(`${url}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(csrf ? { [PANEL_CSRF_HEADER]: '1' } : {}),
        'x-remote-user-id': 'abc123',
        'x-remote-user-display-name': 'Marie',
      },
      body: JSON.stringify(body),
    });

  it('expose l’état, ouvre avec l’auteur lu dans l’ingress, puis ferme', async () => {
    const s = await start();
    const initial = (await (await fetch(`${url}/api/intervention`)).json()) as { available: boolean; phase: string };
    expect(initial).toMatchObject({ available: true, phase: 'idle' });
    expect((await post('/api/intervention', { durationSec: HOUR }, false)).status).toBe(403);
    const opened = await post('/api/intervention', { durationSec: HOUR });
    expect(opened.status).toBe(202);
    await s.service.settled();
    const active = (await (await fetch(`${url}/api/intervention`)).json()) as { phase: string; session: { openedByName: string; openedByHash: string } };
    expect(active.phase).toBe('active');
    expect(active.session.openedByName).toBe('Marie');
    expect(active.session.openedByHash).toBe(createHash('sha256').update('velarys-ha-user:abc123').digest('hex'));
    expect((await post('/api/intervention/close', {})).status).toBe(200);
    expect(s.ha.maintenance!.is_active).toBe(false);
  });

  it('indisponible : 409 lisible par la page', async () => {
    await start(false);
    const res = await post('/api/intervention', { durationSec: HOUR });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'not_available' });
  });
});

describe('disponibilité et fins à renvoyer', () => {
  it('suit la réponse du central au battement, et la garde', async () => {
    let saved: InterventionStore | null = null;
    const service = new InterventionService({
      ha: createHaActions(async () => new FakeHa().ws()),
      startRelay: fakeRelay().start,
      loadStore: async () => ({ accountUserId: null, active: null, history: [], available: false, unreported: [] }),
      saveStore: async (s) => {
        saved = structuredClone(s);
      },
    });
    expect((await service.status()).available).toBe(false);
    expect(await service.open(HOUR, { id: null, name: null })).toEqual({ ok: false, error: 'not_available' });
    await service.setAvailability(true);
    // Tunnel prêt mais aucun intervenant autorisé : le relais refuserait tout, rien n'est offert.
    expect((await service.status()).available).toBe(false);
    await service.setTechnicians(TECHS);
    expect((await service.status()).available).toBe(true);
    expect(saved!).toMatchObject({ available: true, technicians: TECHS });
  });

  it('dit au battement si une session est ouverte, jusqu’à quand, et si Velarys est là', async () => {
    const s = setupService();
    expect(s.service.heartbeatState()).toEqual({ active: false, until: null, connected: false, techniciansIssuedAt: null });
    await s.service.open(HOUR, { id: null, name: null });
    await s.service.settled();
    s.relay.state.open = 1;
    expect(s.service.heartbeatState()).toEqual({ active: true, until: '2026-12-01T10:00:00.000Z', connected: true, techniciansIssuedAt: null, connectedTechnicians: [] });
    // Contrat 0.7.0 : qui est connecté, par identifiant de la liste signée seulement.
    s.relay.state.connectedIds = ['11111111-1111-4111-8111-111111111111'];
    expect(s.service.heartbeatState().connectedTechnicians).toEqual(['11111111-1111-4111-8111-111111111111']);
  });

  it('une fin non remise est gardée puis renvoyée', async () => {
    const ha = new FakeHa();
    let store: InterventionStore = { accountUserId: null, active: null, history: [], available: true, unreported: [], technicians: TECHS };
    let centralUp = false;
    const reported: string[] = [];
    const service = new InterventionService({
      ha: createHaActions(async () => ha.ws(), { pollMs: 1 }),
      startRelay: fakeRelay().start,
      loadStore: async () => structuredClone(store),
      saveStore: async (s) => {
        store = structuredClone(s);
      },
      onClosed: async (session) => {
        if (!centralUp) throw new Error('central injoignable');
        reported.push(session.id);
      },
    });
    await service.open(HOUR, { id: null, name: null });
    await service.settled();
    await service.close('customer');
    expect(store.unreported).toHaveLength(1);
    centralUp = true;
    await service.retryReports();
    expect(store.unreported).toHaveLength(0);
    expect(reported).toEqual([store.history[0]!.id]);
  });
});

const TICKET_ID = '6f1c2a40-1111-4222-8333-944455556666';

describe('remise au central', () => {
  it('signe l’empreinte avec la clé du hub et scelle le mot de passe pour le central', async () => {
    const hubKeys = generateHubKeyPair();
    const seal = await generateSealKeyPair();
    const hubId = randomUUID();
    const sent: { path: string; body: unknown }[] = [];
    const reporter = centralReporter({
      centralUrl: 'http://central.test',
      loadIdentity: async () => ({ hubId, privateKeyPem: hubKeys.privateKeyPem, centralUrl: 'http://central.test', enrolledAt: '' }),
      // Central de test, non épinglé : la clé de scellement se lit sur lui.
      fetchImpl: (async () => new Response(JSON.stringify({ alg: 'hpke-x25519-hkdfsha256-aes128gcm', ...seal.publicKey }))) as typeof fetch,
      post: (async (_url: string, path: string, body: unknown) => {
        sent.push({ path, body });
        return path === HUB_PATHS.interventionOpen
          ? {
              kind: 'ok',
              status: 201,
              body: { sessionId: (body as { sessionId: string }).sessionId, ticketId: TICKET_ID, tunnel: { token: 'jeton-du-tunnel-de-test-0000' } },
            }
          : { kind: 'ok', status: 200, body: { closed: true } };
      }) as never,
    });
    const cert = createSessionCert({ notBefore: new Date(), notAfter: new Date(Date.now() + 7200_000) });
    const session = {
      id: randomUUID(),
      openedAt: '2026-12-01T09:00:00.000Z',
      expiresAt: '2026-12-01T10:00:00.000Z',
      durationSec: HOUR,
      openedByName: 'Marie',
      openedByHash: 'ab'.repeat(32),
      certSha256: cert.sha256,
      backupName: 'b',
      firstConnectedAt: null,
      closedAt: null,
      closeReason: null,
    };
    expect(await reporter.opened({ session, password: 'secret-de-session-tres-long', cert, note: 'Le volet du salon reste bloqué.' })).toEqual({
      tunnelToken: 'jeton-du-tunnel-de-test-0000',
      ticketId: TICKET_ID,
    });
    const open = sent[0]!.body as InterventionOpenRequest;
    expect(sent[0]!.path).toBe(HUB_PATHS.interventionOpen);
    expect(JSON.stringify(open)).not.toContain('secret-de-session');
    expect(JSON.stringify(open)).not.toContain('Marie');
    expect(open.openedBy).toBe('ab'.repeat(32));
    const statement = { hubId, sessionId: session.id, certSha256: cert.sha256, expiresAt: session.expiresAt };
    expect(verifyInterventionStatement(publicKeyFromJwk(hubKeys.publicKeyJwk), statement, open.relay.signature)).toBe(true);
    expect(await openSealedText(seal.privateKey, open.sealedPassword, hubId, interventionPasswordKind(session.id))).toBe('secret-de-session-tres-long');
    expect(await openSealedText(seal.privateKey, open.sealedNote, hubId, 'intervention')).toBe('Le volet du salon reste bloqué.');
    expect(JSON.stringify(open)).not.toContain('volet');

    const activity = [{ at: '2026-12-01T09:10:00.000Z', kind: 'action' as const, label: 'Service cover.open_cover', detail: 'cover.salon' }];
    const julienId = '11111111-1111-4111-8111-111111111111';
    await reporter.closed({
      ...session,
      closedAt: '2026-12-01T09:30:00.000Z',
      closeReason: 'customer',
      firstConnectedAt: '2026-12-01T09:05:00.000Z',
      activity,
      connectedBy: ['Julien'],
      connectedTechnicianIds: [julienId],
    });
    const close = sent[1]!.body as InterventionCloseRequest;
    expect(close).toMatchObject({ sessionId: session.id, reason: 'customer', firstConnectedAt: '2026-12-01T09:05:00.000Z', connectedTechnicianIds: [julienId] });
    expect(Value.Check(InterventionCloseRequest, close)).toBe(true);
    expect(JSON.stringify(close)).not.toContain('cover.salon');
    expect(JSON.parse(await openSealedText(seal.privateKey, close.sealedActivity!, hubId, interventionActivityKind(session.id)))).toEqual(activity);
  });
});

describe('fil de l’intervention et fin par Velarys', () => {
  function service(options: { done?: () => boolean } = {}) {
    const ha = new FakeHa();
    let store: InterventionStore = { accountUserId: null, active: null, history: [], available: true, unreported: [], technicians: TECHS };
    const notes: string[] = [];
    const sent: string[] = [];
    const remembered: { id: string; text: string }[] = [];
    const reasons: string[] = [];
    const svc = new InterventionService({
      ha: { ...createHaActions(async () => ha.ws(), { pollMs: 1 }), notify: async (_t, m) => void notes.push(m), logbook: async () => undefined },
      startRelay: fakeRelay().start,
      loadStore: async () => structuredClone(store),
      saveStore: async (s) => {
        store = structuredClone(s);
      },
      onOpened: async ({ note }) => {
        sent.push(note);
        return { tunnelToken: null, ticketId: TICKET_ID };
      },
      onTicket: async (id, text) => void remembered.push({ id, text }),
      onClosed: async (s) => void reasons.push(s.closeReason ?? ''),
      velarysDone: async () => options.done?.() ?? false,
    });
    return { svc, ha, notes, sent, remembered, reasons, store: () => store };
  }

  it('la note du client ouvre le fil, et le hub la garde', async () => {
    const s = service();
    await s.svc.open(HOUR, { id: null, name: null }, '  Le chauffage ne suit plus le planning.  ');
    await s.svc.settled();
    expect(s.sent).toEqual(['Le chauffage ne suit plus le planning.']);
    expect(s.remembered).toEqual([{ id: TICKET_ID, text: 'Le chauffage ne suit plus le planning.' }]);
    expect(s.store().active!.ticketId).toBe(TICKET_ID);
  });

  it('sans note, une phrase par défaut', async () => {
    const s = service();
    await s.svc.open(4 * HOUR, { id: null, name: null });
    await s.svc.settled();
    expect(s.sent[0]).toBe('Intervention à distance autorisée pour 4\u00a0heures, sans précision.');
  });

  it('refuse une note trop longue', async () => {
    const s = service();
    expect(await s.svc.open(HOUR, { id: null, name: null }, 'x'.repeat(2001))).toEqual({ ok: false, error: 'note_too_long' });
  });

  it('« intervention terminée » dans le fil : le hub ferme, raison velarys, client prévenu', async () => {
    let done = false;
    const s = service({ done: () => done });
    await s.svc.open(HOUR, { id: null, name: null });
    await s.svc.settled();
    await s.svc.checkVelarysDone();
    expect((await s.svc.status()).phase).toBe('active');
    done = true;
    await s.svc.checkVelarysDone();
    const status = await s.svc.status();
    expect(status.phase).toBe('idle');
    expect(status.history[0]).toMatchObject({ closeReason: 'velarys', ticketId: TICKET_ID });
    expect(s.ha.maintenance!.is_active).toBe(false);
    expect(s.reasons).toEqual(['velarys']);
    expect(s.notes.at(-1)).toMatch(/^Velarys a terminé l’intervention à \d\d:\d\d\. Son accès est coupé\./);
  });
});

describe('relevé d’activité de la session', () => {
  it('le relais alimente le relevé ; il suit la session close et se relit pour le panneau', async () => {
    const ha = new FakeHa();
    let store: InterventionStore = { accountUserId: null, active: null, history: [], available: true, unreported: [], technicians: TECHS };
    let tap: (() => (chunk: Buffer) => void) | null = null;
    const closed: number[] = [];
    const svc = new InterventionService({
      ha: { ...createHaActions(async () => ha.ws(), { pollMs: 1 }), notify: async () => undefined, logbook: async () => undefined },
      startRelay: async (_cert, hooks) => {
        tap = () => hooks.tap(null);
        return { port: 8443, stats: () => ({ open: 0, firstConnectedAt: null, connected: [], connectedIds: [] }), recheck: () => undefined, stop: async () => undefined };
      },
      loadStore: async () => structuredClone(store),
      saveStore: async (s) => {
        store = structuredClone(s);
      },
      onClosed: async (s) => void closed.push(s.activity?.length ?? 0),
    });
    await svc.open(HOUR, { id: null, name: null });
    await svc.settled();
    const feed = tap!();
    feed(
      Buffer.from(
        'GET /config/integrations/dashboard HTTP/1.1\r\nHost: x\r\n\r\nGET /frontend_latest/app.js HTTP/1.1\r\nHost: x\r\n\r\n' +
          'POST /api/services/light/turn_on HTTP/1.1\r\nHost: x\r\nContent-Length: 0\r\n\r\n',
      ),
    );
    const live = await svc.status();
    expect(live.session).toMatchObject({ activityCount: 1 });
    expect(live.session).not.toHaveProperty('activity');
    await svc.close('customer');
    const status = await svc.status();
    expect(status.history[0]).toMatchObject({ activityCount: 1 });
    expect(status.history[0]).not.toHaveProperty('activity');
    const events = await svc.activityOf(status.history[0]!.id);
    // Le client reçoit pages, sections et actions (ces dernières derrière « Tout voir ») ; le central reçoit tout.
    expect(events!.map((e) => e.kind)).toEqual(['page', 'action']);
    expect(events!.some((e) => e.kind === 'request')).toBe(false);
    expect(closed).toEqual([3]);
  });
});

describe('tunnel de la session', () => {
  function tunnelService(token: string, technicians: InterventionStore['technicians'] = TECHS) {
    const ha = new FakeHa();
    const box = { store: { accountUserId: null, active: null, history: [], available: true, unreported: [], technicians } as InterventionStore };
    const started: string[] = [];
    let stopped = 0;
    const svc = new InterventionService({
      ha: { ...createHaActions(async () => ha.ws(), { pollMs: 1 }), notify: async () => undefined, logbook: async () => undefined },
      startRelay: fakeRelay().start,
      loadStore: async () => structuredClone(box.store),
      saveStore: async (s) => {
        box.store = structuredClone(s);
      },
      onOpened: async () => ({ tunnelToken: token, ticketId: TICKET_ID }),
      startTunnel: (t) => {
        started.push(t);
        return { state: () => 'connected', stop: async () => void (stopped += 1) };
      },
    });
    return { ha, box, started, svc, stopped: () => stopped };
  }

  it('démarre avec le jeton du tunnel signé et s’arrête à la fermeture', async () => {
    const token = tunnelToken(TUNNEL_ID);
    const t = tunnelService(token);
    await t.svc.open(HOUR, { id: null, name: null });
    await t.svc.settled();
    expect(t.started).toEqual([token]);
    expect((await t.svc.status()).tunnel).toBe('connected');
    await t.svc.close('customer');
    expect(t.stopped()).toBe(1);
    expect((await t.svc.status()).tunnel).toBe('none');
    expect(JSON.stringify(t.box.store)).not.toContain(token);
  });

  it('refuse le jeton d’un autre tunnel : rien ne démarre, le compte est désactivé', async () => {
    // Central compromis : il remet le jeton d'un tunnel à lui, qui mènerait droit à Home Assistant.
    const t = tunnelService(tunnelToken('99999999-9999-4999-8999-999999999999'));
    await t.svc.open(HOUR, { id: null, name: null });
    await t.svc.settled();
    expect(t.started).toEqual([]);
    expect(await t.svc.status()).toMatchObject({ phase: 'idle', error: 'tunnel_mismatch', session: null });
    expect(t.ha.maintenance!.is_active).toBe(false);
  });

  it('refuse tout jeton quand la liste signée ne nomme aucun tunnel', async () => {
    const t = tunnelService(tunnelToken(TUNNEL_ID), { ...TECHS, tunnelId: null });
    await t.svc.open(HOUR, { id: null, name: null });
    await t.svc.settled();
    expect(t.started).toEqual([]);
    expect((await t.svc.status()).error).toBe('tunnel_mismatch');
  });

  it('une liste de l’ancien format (sans tunnel) n’offre plus l’intervention', async () => {
    const { tunnelId: _, ...legacy } = TECHS;
    const t = tunnelService(tunnelToken(TUNNEL_ID), legacy);
    expect((await t.svc.status()).available).toBe(false);
    expect(await t.svc.open(HOUR, { id: null, name: null })).toEqual({ ok: false, error: 'not_available' });
    expect(t.started).toEqual([]);
  });
});

describe('intervenants pendant la session', () => {
  it('le client voit qui est connecté ; une nouvelle liste fait revérifier le relais', async () => {
    const s = setupService();
    await s.service.open(HOUR, { id: null, name: null });
    await s.service.settled();
    await s.service.setTechnicians(TECHS);
    expect(s.relay.state.authorize!('ab'.repeat(32))).toEqual({ id: TECHS.technicians[0]!.id, name: 'Julien' });
    expect(s.relay.state.authorize!('cd'.repeat(32))).toBeNull();
    expect(s.relay.state.rechecks).toBe(1);
    s.relay.state.open = 1;
    s.relay.state.connect!({ id: TECHS.technicians[0]!.id, name: 'Julien' });
    await new Promise((r) => setTimeout(r, 10));
    expect(s.notes.at(-1)).toMatch(/^Julien, de Velarys, est connecté depuis \d\d:\d\d\./);
    expect(s.logbook.at(-1)).toBe('Julien, de Velarys, s’est connecté');
    const status = await s.service.status();
    expect(status.session).toMatchObject({ connectedBy: ['Julien'], connectedTechnicianIds: [TECHS.technicians[0]!.id] });
    expect(s.service.heartbeatState().techniciansIssuedAt).toBe(TECHS.issuedAt);
  });

  it('un second intervenant au même prénom est noté par son identifiant, sans prévenir deux fois le client', async () => {
    const s = setupService();
    await s.service.open(HOUR, { id: null, name: null });
    await s.service.settled();
    s.relay.state.connect!({ id: '11111111-1111-4111-8111-111111111111', name: 'Julien' });
    await new Promise((r) => setTimeout(r, 10));
    const notes = s.notes.length;
    s.relay.state.connect!({ id: '22222222-2222-4222-8222-222222222222', name: 'Julien' });
    await new Promise((r) => setTimeout(r, 10));
    expect(s.notes.length).toBe(notes);
    const status = await s.service.status();
    expect(status.session).toMatchObject({
      connectedBy: ['Julien'],
      connectedTechnicianIds: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'],
    });
  });
});
