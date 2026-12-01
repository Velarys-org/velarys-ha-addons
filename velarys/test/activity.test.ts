import { randomBytes } from 'node:crypto';
import { constants as zc, createDeflateRaw } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { ActivityLog, classifyHttp, classifyWs, createTap, safePath, VISIBLE_KINDS } from '../src/activity.js';

/** Trame WebSocket d'un client : masquée, texte, compressée ou non. */
function frame(payload: Buffer, opts: { compressed?: boolean; fin?: boolean; opcode?: number } = {}): Buffer {
  const fin = opts.fin ?? true;
  const opcode = opts.opcode ?? 0x1;
  const b0 = (fin ? 0x80 : 0) | (opts.compressed ? 0x40 : 0) | opcode;
  const len = payload.length;
  const head = len < 126 ? Buffer.from([b0, 0x80 | len]) : Buffer.concat([Buffer.from([b0, 0x80 | 126]), Buffer.from([len >> 8, len & 0xff])]);
  const mask = randomBytes(4);
  const masked = Buffer.from(payload);
  for (let i = 0; i < masked.length; i++) masked[i]! ^= mask[i % 4]!;
  return Buffer.concat([head, mask, masked]);
}

/** Compresseur permessage-deflate avec reprise de contexte, comme un navigateur. */
function browserDeflater() {
  const d = createDeflateRaw();
  return (text: string) =>
    new Promise<Buffer>((resolve) => {
      const out: Buffer[] = [];
      const onData = (c: Buffer) => out.push(c);
      d.on('data', onData);
      d.write(Buffer.from(text));
      d.flush(zc.Z_SYNC_FLUSH, () => {
        d.off('data', onData);
        const all = Buffer.concat(out);
        resolve(all.subarray(0, all.length - 4)); // la queue 00 00 ff ff est retirée sur le fil
      });
    });
}

const upgrade = (ext = true) =>
  Buffer.from(
    `GET /api/websocket HTTP/1.1\r\nHost: localhost:18123\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
      `${ext ? 'Sec-WebSocket-Extensions: permessage-deflate; client_max_window_bits\r\n' : ''}\r\n`,
  );

const settle = () => new Promise((r) => setTimeout(r, 50));

describe('classement', () => {
  it('replie les jetons d’URL et retire les paramètres', () => {
    expect(safePath('/api/hassio_ingress/AbCdEf123/api/tickets?x=1')).toBe('/api/hassio_ingress/…/api/tickets');
    expect(safePath('/api/camera_proxy/camera.porte?token=secret')).toBe('/api/camera_proxy/camera.porte');
    expect(safePath('/auth/authorize?client_id=x&state=y')).toBe('/auth/authorize');
  });

  it('pages, fichiers et API', () => {
    expect(classifyHttp('GET', '/config/integrations/dashboard')).toEqual({ kind: 'page', label: '/config/integrations/dashboard' });
    expect(classifyHttp('GET', '/frontend_latest/app.123.js')?.kind).toBe('request');
    expect(classifyHttp('GET', '/api/states')?.kind).toBe('request');
    expect(classifyHttp('POST', '/api/services/light/turn_on')?.kind).toBe('action');
    expect(classifyHttp('GET', '/api/websocket')).toBeNull();
    expect(classifyHttp('GET', '/.well-known/oauth-authorization-server')?.kind).toBe('request');
  });

  it('services, sections, écritures ; jamais l’authentification ni une valeur saisie', () => {
    expect(classifyWs({ type: 'auth', access_token: 'secret' })).toBeNull();
    expect(classifyWs({ id: 3, type: 'call_service', domain: 'cover', service: 'close_cover', target: { entity_id: 'cover.salon' } })).toEqual({
      kind: 'action',
      label: 'Service cover.close_cover',
      detail: 'cover.salon',
    });
    expect(classifyWs({ id: 4, type: 'config/automation/config', entity_id: 'automation.depart' })).toEqual({ kind: 'section', label: 'Automatisations' });
    const userCreate = classifyWs({ id: 5, type: 'config/auth_provider/homeassistant/create', user_id: 'u', username: 'marie', password: 'motdepasse' });
    expect(userCreate?.kind).toBe('action');
    expect(JSON.stringify(userCreate)).not.toContain('motdepasse');
    expect(classifyWs({ id: 6, type: 'subscribe_events', event_type: 'state_changed' })).toEqual({ kind: 'ws', label: 'subscribe_events' });
    expect(classifyWs({ id: 7, type: 'lovelace/config', url_path: 'dashboard-maison' })).toEqual({ kind: 'section', label: 'Tableau de bord dashboard-maison' });
  });
});

describe('lecture du flux', () => {
  it('HTTP en keep-alive, puis WebSocket compressé avec reprise de contexte', async () => {
    const log = new ActivityLog();
    const tap = createTap(log);
    tap(Buffer.from('GET /config/automation/dashboard HTTP/1.1\r\nHost: x\r\n\r\n'));
    tap(Buffer.from('POST /api/services/light/turn_on HTTP/1.1\r\nHost: x\r\nContent-Length: 30\r\n\r\n{"entity_id":"light.salon"}   '));
    tap(upgrade());
    const deflate = browserDeflater();
    tap(frame(Buffer.from(JSON.stringify({ type: 'auth', access_token: 'jeton-secret' }))));
    tap(frame(await deflate(JSON.stringify({ id: 1, type: 'call_service', domain: 'cover', service: 'open_cover', target: { entity_id: 'cover.salon' } })), { compressed: true }));
    tap(frame(await deflate(JSON.stringify({ id: 2, type: 'call_service', domain: 'cover', service: 'open_cover', target: { entity_id: 'cover.salon' } })), { compressed: true }));
    await settle();
    const events = log.snapshot();
    expect(events.map((e) => e.label)).toEqual([
      '/config/automation/dashboard',
      'POST /api/services/light/turn_on',
      'Service cover.open_cover',
      'Service cover.open_cover',
    ]);
    expect(JSON.stringify(events)).not.toContain('jeton-secret');
  });

  it('trames découpées au hasard et messages fragmentés', async () => {
    const log = new ActivityLog();
    const tap = createTap(log);
    const msg = Buffer.from(JSON.stringify({ id: 9, type: 'config/entity_registry/update', entity_id: 'switch.chauffe_eau', name: 'Chauffe-eau' }));
    const stream = Buffer.concat([upgrade(false), frame(msg.subarray(0, 10), { fin: false }), frame(msg.subarray(10), { fin: true, opcode: 0x0 })]);
    for (let i = 0; i < stream.length; i += 7) tap(stream.subarray(i, i + 7));
    await settle();
    expect(log.snapshot()).toEqual([expect.objectContaining({ kind: 'action', label: 'config/entity_registry/update', detail: 'switch.chauffe_eau' })]);
  });

  it('un flux illisible arrête la lecture, sans lever', () => {
    const log = new ActivityLog();
    const tap = createTap(log);
    expect(() => tap(Buffer.from([0x16, 0x03, 0x01, 0x00, 0xff]))).not.toThrow();
    tap(Buffer.from('\r\n\r\n'));
    tap(Buffer.from('GET /config HTTP/1.1\r\n\r\n'));
    expect(log.snapshot()).toEqual([]);
  });
});

describe('bruit du démarrage', () => {
  it('les sections lues juste après l’ouverture du WebSocket ne comptent pas comme visites', () => {
    let t = 1000;
    const log = new ActivityLog();
    const tap = createTap(log, { now: () => t });
    tap(upgrade(false));
    tap(frame(Buffer.from(JSON.stringify({ id: 1, type: 'repairs/list_issues' }))));
    t += 10_000;
    tap(frame(Buffer.from(JSON.stringify({ id: 2, type: 'backup/info' }))));
    expect(log.snapshot().map((e) => [e.kind, e.label])).toEqual([
      ['ws', 'Réparations'],
      ['section', 'Sauvegardes'],
    ]);
  });

  it('une page rechargée dans la minute ne compte qu’une fois', () => {
    const log = new ActivityLog();
    const tap = createTap(log);
    tap(Buffer.from('GET / HTTP/1.1\r\nHost: x\r\n\r\nGET / HTTP/1.1\r\nHost: x\r\n\r\n'));
    expect(log.snapshot()).toHaveLength(1);
  });
});

describe('journal', () => {
  it('une section rouverte dans la minute ne compte qu’une fois, et les plafonds tiennent', () => {
    let t = 0;
    const log = new ActivityLog(() => new Date(t));
    log.add('section', 'Intégrations');
    t = 30_000;
    log.add('section', 'Intégrations');
    t = 120_000;
    log.add('section', 'Intégrations');
    expect(log.snapshot()).toHaveLength(2);
    for (let i = 0; i < 400; i++) log.add('ws', `bruit ${i}`);
    expect(log.snapshot().filter((e) => !VISIBLE_KINDS.includes(e.kind))).toHaveLength(300);
    expect(log.dropped).toBe(100);
  });
});
