import { constants as zc, createInflateRaw, type InflateRaw } from 'node:zlib';

/**
 * Ce que fait le compte de maintenance pendant une intervention, lu par le relais (le TLS se termine
 * sur le hub, le flux vers HA y passe en clair). Le relais ne fait que **lire une copie** du flux
 * entrant : rien n'est modifié, retardé ni bloqué.
 *
 * HA est une application d'une seule page : changer de page n'envoie rien au serveur. On relève donc
 * les pages chargées, les sections ouvertes (déduites des commandes propres à une page) et les
 * actions (service appelé, réglage créé, modifié ou supprimé). Le reste (fichiers, abonnements,
 * lectures génériques) est gardé à part, masqué par défaut.
 *
 * Jamais relevé : le message d'authentification du WebSocket (il porte le jeton), les paramètres
 * d'URL (jetons signés), le contenu des commandes au-delà de quelques champs sûrs listés ici (un mot
 * de passe saisi dans HA, par exemple pour un utilisateur, ne peut pas y entrer).
 */
export type ActivityKind = 'page' | 'section' | 'action' | 'request' | 'ws';
/** Ce qui s'affiche par défaut ; `request` et `ws` sont le détail technique, derrière « Tout afficher ». */
export const VISIBLE_KINDS: readonly ActivityKind[] = ['page', 'section', 'action'];
/**
 * Ce que reçoit le panneau du client (décision d'Arnaud, 07/12/2026, assouplissant celle du 01/12) :
 * les pages et sections, affichées par défaut, et les actions, derrière « Tout voir ». Requêtes et
 * commandes brutes inquiètent plus qu'elles ne rassurent : elles restent chez Velarys.
 */
export const CLIENT_KINDS: readonly ActivityKind[] = ['page', 'section', 'action'];
/** Ce que le panneau montre d'emblée, et compte sous chaque intervention. */
export const CLIENT_DEFAULT_KINDS: readonly ActivityKind[] = ['page', 'section'];

export interface ActivityEvent {
  at: string;
  /** Prénom de l'intervenant dont la connexion a produit l'événement (TLS mutuel du relais). */
  by?: string;
  kind: ActivityKind;
  label: string;
  detail?: string;
}

const MAX_VISIBLE = 500;
const MAX_NOISE = 300;
/** Une page ou une section revue dans la minute (rechargements, relectures du frontend) ne compte qu'une fois. */
const REPEAT_MS = 60_000;
/** Au démarrage, le frontend lit d'office réparations, tableau de bord, énergie… : ce n'est pas une visite. */
export const STARTUP_MS = 3000;
const MAX_FRAME = 1024 * 1024;
const MAX_HEADERS = 32 * 1024;

export class ActivityLog {
  private readonly events: ActivityEvent[] = [];
  private visible = 0;
  private noise = 0;
  /** Événements écartés une fois les plafonds atteints. */
  dropped = 0;
  private lastSeen = new Map<string, number>();
  private changed = false;

  constructor(private readonly now: () => Date = () => new Date()) {}

  add(kind: ActivityKind, label: string, detail?: string, by?: string): void {
    const at = this.now();
    if (kind === 'section' || kind === 'page') {
      const key = `${by ?? ''}:${kind}:${label}`;
      const last = this.lastSeen.get(key);
      if (last !== undefined && at.getTime() - last < REPEAT_MS) return;
      this.lastSeen.set(key, at.getTime());
    }
    const isVisible = VISIBLE_KINDS.includes(kind);
    if ((isVisible && this.visible >= MAX_VISIBLE) || (!isVisible && this.noise >= MAX_NOISE)) {
      this.dropped += 1;
      return;
    }
    if (isVisible) this.visible += 1;
    else this.noise += 1;
    this.events.push({
      at: at.toISOString(),
      ...(by ? { by: by.slice(0, 40) } : {}),
      kind,
      label: label.slice(0, 200),
      ...(detail ? { detail: detail.slice(0, 300) } : {}),
    });
    this.changed = true;
  }

  snapshot(): ActivityEvent[] {
    return [...this.events];
  }

  /** Vrai une fois par lot de nouveautés : pour n'écrire sur disque que ce qui a changé. */
  takeChanged(): boolean {
    const c = this.changed;
    this.changed = false;
    return c;
  }

  /** Repart d'un relevé gardé (redémarrage de l'agent pendant une session). */
  static from(events: ActivityEvent[], now?: () => Date): ActivityLog {
    const log = new ActivityLog(now);
    for (const e of events) {
      log.events.push(e);
      if (VISIBLE_KINDS.includes(e.kind)) log.visible += 1;
      else log.noise += 1;
    }
    return log;
  }
}

// --- HTTP ---------------------------------------------------------------------------------------

const ASSET_PREFIXES = ['/frontend_latest/', '/frontend_es5/', '/static/', '/local/', '/hacsfiles/', '/sw-', '/service_worker', '/manifest.json', '/.well-known/'];

/** Chemin sans paramètres, jetons d'URL repliés. */
export function safePath(target: string): string {
  const path = target.split('?')[0]!.split('#')[0]!;
  return path.replace(/^(\/api\/hassio_ingress\/)[^/]+/, '$1…').replace(/^(\/api\/(?:camera_proxy(?:_stream)?|image_proxy|media_player_proxy)\/[^/]+).*/, '$1');
}

export function classifyHttp(method: string, target: string): { kind: ActivityKind; label: string } | null {
  const path = safePath(target);
  if (path.startsWith('/auth/')) return { kind: 'request', label: `${method} /auth/…` };
  if (path.startsWith('/api/')) {
    if (path === '/api/websocket') return null;
    return method === 'GET' || method === 'HEAD' ? { kind: 'request', label: `${method} ${path}` } : { kind: 'action', label: `${method} ${path}` };
  }
  if (ASSET_PREFIXES.some((p) => path.startsWith(p)) || /\.[a-z0-9]{1,8}$/i.test(path)) return { kind: 'request', label: `${method} ${path}` };
  if (method === 'GET') return { kind: 'page', label: path };
  return { kind: 'request', label: `${method} ${path}` };
}

// --- WebSocket ----------------------------------------------------------------------------------

/** Lectures propres à une page du frontend : elles disent quelle section a été ouverte. */
const SECTIONS: [RegExp, string][] = [
  [/^config\/automation\/config$|^automation\/config$/, 'Automatisations'],
  [/^config\/script\/config$|^script\/config$/, 'Scripts'],
  [/^config\/scene\/config$|^scene\/config$/, 'Scènes'],
  [/^config_entries\/(get|flow|options|subentries)/, 'Intégrations'],
  [/^config_entries\/flow\/progress$/, 'Intégrations'],
  [/^backup\/(info|details|config\/info)$/, 'Sauvegardes'],
  [/^repairs\/list_issues$/, 'Réparations'],
  [/^system_health\/info$/, 'Santé du système'],
  [/^config\/auth\/list$/, 'Utilisateurs'],
  [/^(logbook\/event_stream|logbook\/get_events)$/, 'Journal'],
  [/^history\/(stream|history_during_period)$/, 'Historique'],
  [/^energy\//, 'Énergie'],
  [/^hardware\/info$/, 'Matériel'],
  [/^zha\/|^zwave_js\/|^matter\/|^thread\//, 'Réseau d’appareils'],
  [/^mqtt\//, 'MQTT'],
  [/^cloud\//, 'Home Assistant Cloud'],
  [/^update\/release_notes$/, 'Mises à jour'],
  [/^blueprint\/list$/, 'Automatisations et blueprints'],
  [/^person\/list$/, 'Personnes'],
  [/^application_credentials\//, 'Identifiants d’application'],
];

/** Les commandes qui changent quelque chose. */
const WRITES = /\/(create|update|delete|remove|set|save|reload|restart|generate|restore|enable|disable|install|uninstall|start|stop|ignore_flow|configure)(\/|$)|^(execute_script|backup\/generate|backup\/restore|config\/core\/update|homeassistant\/)/;

/** Champs repris d'une commande : identifiants, jamais de valeur saisie. */
function safeTargets(msg: Record<string, unknown>): string | undefined {
  const parts: string[] = [];
  const collect = (v: unknown) => {
    if (typeof v === 'string') parts.push(v);
    else if (Array.isArray(v)) v.filter((x) => typeof x === 'string').forEach((x) => parts.push(x));
  };
  const target = msg['target'] as Record<string, unknown> | undefined;
  const data = msg['service_data'] as Record<string, unknown> | undefined;
  for (const src of [target, data, msg]) {
    if (!src || typeof src !== 'object') continue;
    collect(src['entity_id']);
    collect(src['device_id']);
    collect(src['area_id']);
  }
  for (const key of ['automation_id', 'url_path', 'entry_id', 'slug', 'backup_id']) {
    if (typeof msg[key] === 'string') parts.push(`${key}=${msg[key]}`);
  }
  return parts.length ? [...new Set(parts)].slice(0, 12).join(', ') : undefined;
}

export function classifyWs(msg: unknown): { kind: ActivityKind; label: string; detail?: string } | null {
  if (!msg || typeof msg !== 'object') return null;
  const m = msg as Record<string, unknown>;
  const type = typeof m['type'] === 'string' ? m['type'] : null;
  if (!type || type === 'auth' || type.startsWith('auth/') || type === 'ping') return null;
  if (type === 'call_service') {
    const name = `${String(m['domain'] ?? '?')}.${String(m['service'] ?? '?')}`;
    const detail = safeTargets(m);
    return { kind: 'action', label: `Service ${name}`, ...(detail ? { detail } : {}) };
  }
  if (type === 'supervisor/api') {
    const endpoint = typeof m['endpoint'] === 'string' ? m['endpoint'].split('?')[0]! : '?';
    const method = typeof m['method'] === 'string' ? m['method'].toUpperCase() : 'GET';
    if (method !== 'GET') return { kind: 'action', label: `Système ${method} ${endpoint}` };
    if (endpoint.startsWith('/addons')) return { kind: 'section', label: 'Modules complémentaires' };
    return { kind: 'ws', label: `supervisor/api ${endpoint}` };
  }
  if (type === 'lovelace/config') {
    const path = typeof m['url_path'] === 'string' ? m['url_path'] : 'principal';
    return { kind: 'section', label: `Tableau de bord ${path}` };
  }
  if (WRITES.test(type)) {
    const detail = safeTargets(m);
    return { kind: 'action', label: type, ...(detail ? { detail } : {}) };
  }
  for (const [re, label] of SECTIONS) if (re.test(type)) return { kind: 'section', label };
  return { kind: 'ws', label: type };
}

/**
 * Lecteur d'une connexion entrante : requêtes HTTP successives, puis trames WebSocket du client
 * (masquées, éventuellement compressées par permessage-deflate) après un passage en WebSocket.
 * Toute incohérence arrête la lecture de cette connexion : le flux, lui, continue sans changement.
 */
export function createTap(log: ActivityLog, options: { startupMs?: number; now?: () => number; by?: string } = {}): (chunk: Buffer) => void {
  const by = options.by;
  const startupMs = options.startupMs ?? STARTUP_MS;
  const clock = options.now ?? (() => Date.now());
  let wsOpenedAt = 0;
  let mode: 'http' | 'ws' | 'off' = 'http';
  // Les analyseurs changent `mode` : une fonction le relit sans le rétrécissement de TypeScript.
  const off = () => mode === 'off';
  let buf: Buffer = Buffer.alloc(0);
  let skip = 0;
  let deflate = false;
  let inflater: InflateRaw | null = null;
  let fragments: Buffer[] = [];
  let fragmentCompressed = false;
  // Les messages compressés se décompressent dans l'ordre, par une file de promesses.
  let queue: Promise<void> = Promise.resolve();

  const recordWsText = (text: string) => {
    try {
      const e = classifyWs(JSON.parse(text));
      if (!e) return;
      // Lectures du démarrage de l'application : du détail technique, pas une section ouverte.
      const kind = e.kind === 'section' && clock() - wsOpenedAt < startupMs ? 'ws' : e.kind;
      log.add(kind, e.label, e.detail, by);
    } catch {
      /* message non JSON : rien à noter */
    }
  };

  const inflate = (payload: Buffer): Promise<string> =>
    new Promise((resolve, reject) => {
      inflater ??= createInflateRaw();
      const out: Buffer[] = [];
      const onData = (d: Buffer) => out.push(d);
      inflater.on('data', onData);
      inflater.write(Buffer.concat([payload, Buffer.from([0x00, 0x00, 0xff, 0xff])]));
      const onError = (error: Error) => {
        inflater!.off('data', onData);
        reject(error);
      };
      inflater.once('error', onError);
      inflater.flush(zc.Z_SYNC_FLUSH, () => {
        inflater!.off('data', onData);
        inflater!.off('error', onError);
        resolve(Buffer.concat(out).toString('utf8'));
      });
    });

  const handleMessage = (payload: Buffer, compressed: boolean) => {
    if (!compressed) return recordWsText(payload.toString('utf8'));
    queue = queue.then(() => inflate(payload).then(recordWsText)).catch(() => {
      mode = 'off';
    });
  };

  const parseHttp = (): boolean => {
    if (skip > 0) {
      const n = Math.min(skip, buf.length);
      buf = buf.subarray(n);
      skip -= n;
      if (skip > 0) return false;
    }
    const end = buf.indexOf('\r\n\r\n');
    if (end < 0) {
      if (buf.length > MAX_HEADERS) mode = 'off';
      return false;
    }
    const head = buf.subarray(0, end).toString('latin1');
    buf = buf.subarray(end + 4);
    const [requestLine, ...headerLines] = head.split('\r\n');
    const match = /^([A-Z]+) (\S+) HTTP\/1\.[01]$/.exec(requestLine ?? '');
    if (!match) {
      mode = 'off';
      return false;
    }
    const headers = new Map(headerLines.map((l) => [l.slice(0, l.indexOf(':')).trim().toLowerCase(), l.slice(l.indexOf(':') + 1).trim()]));
    const e = classifyHttp(match[1]!, match[2]!);
    if (e) log.add(e.kind, e.label, undefined, by);
    if ((headers.get('upgrade') ?? '').toLowerCase() === 'websocket') {
      mode = 'ws';
      wsOpenedAt = clock();
      // Ce que le client propose ; HA l'accepte d'ordinaire. Une trame non compressée reste lisible.
      deflate = /permessage-deflate/i.test(headers.get('sec-websocket-extensions') ?? '');
      return true;
    }
    if ((headers.get('transfer-encoding') ?? '').toLowerCase().includes('chunked')) {
      mode = 'off'; // corps découpé : rare depuis un navigateur, on cesse de lire cette connexion
      return false;
    }
    skip = Number(headers.get('content-length') ?? 0) || 0;
    return true;
  };

  const parseWs = (): boolean => {
    if (buf.length < 2) return false;
    const b0 = buf[0]!;
    const b1 = buf[1]!;
    const fin = (b0 & 0x80) !== 0;
    const rsv1 = (b0 & 0x40) !== 0;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let offset = 2;
    if (len === 126) {
      if (buf.length < 4) return false;
      len = buf.readUInt16BE(2);
      offset = 4;
    } else if (len === 127) {
      if (buf.length < 10) return false;
      const big = buf.readBigUInt64BE(2);
      if (big > BigInt(MAX_FRAME)) {
        mode = 'off';
        return false;
      }
      len = Number(big);
      offset = 10;
    }
    if (len > MAX_FRAME) {
      mode = 'off';
      return false;
    }
    const maskLen = masked ? 4 : 0;
    if (buf.length < offset + maskLen + len) return false;
    const mask = masked ? buf.subarray(offset, offset + 4) : null;
    const payload = Buffer.from(buf.subarray(offset + maskLen, offset + maskLen + len));
    if (mask) for (let i = 0; i < payload.length; i++) payload[i]! ^= mask[i % 4]!;
    buf = buf.subarray(offset + maskLen + len);

    if (opcode === 0x1 || opcode === 0x0) {
      if (opcode === 0x1) {
        fragments = [];
        fragmentCompressed = deflate && rsv1;
      }
      fragments.push(payload);
      if (fin) {
        handleMessage(Buffer.concat(fragments), fragmentCompressed);
        fragments = [];
      }
    } else if (opcode === 0x8) {
      mode = 'off';
    }
    return true;
  };

  return (chunk: Buffer) => {
    if (mode === 'off') return;
    try {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
      for (;;) {
        const progressed = mode === 'http' ? parseHttp() : mode === 'ws' ? parseWs() : false;
        if (!progressed || off()) break;
      }
      if (off()) buf = Buffer.alloc(0);
    } catch {
      mode = 'off';
      buf = Buffer.alloc(0);
    }
  };
}
