import { access, readFile, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { HUB_API_VERSION } from '@velarys/hub-api';
import { run } from './agent.js';
import { createHaActions } from './ha-actions.js';
import { openHaWs } from './ha-ws.js';
import { collectHealth, HealthCache } from './health.js';
import { loadIdentity, saveIdentity } from './identity.js';
import { InterventionService } from './intervention.js';
import { centralReporter } from './intervention-central.js';
import { log, setLogLevel } from './log.js';
import { readOptions } from './options.js';
import { startPanel } from './panel.js';
import { OPTIONS_FILE, PANEL_SHOWN_FILE } from './paths.js';
import { startRelay } from './relay.js';
import { startTunnel } from './tunnel.js';
import { SupervisorClient } from './supervisor.js';
import { TicketService } from './tickets.js';

// Arrêt : une intervention en cours perd son accès avant que l'agent parte (compte désactivé).
let intervention: InterventionService | null = null;
const stop = () => {
  const done = () => process.exit(0);
  if (!intervention) return done();
  void intervention.shutdown().finally(done);
  setTimeout(done, 8000).unref();
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
const options = await readOptions();
setLogLevel(options.log_level);
const rawOptions = JSON.parse(await readFile(OPTIONS_FILE, 'utf8')) as Record<string, unknown>;

const token = process.env['SUPERVISOR_TOKEN'];
if (!token) {
  log.error('SUPERVISOR_TOKEN absent : l’add-on doit tourner sous le Supervisor (hassio_api: true)');
  process.exit(1);
}
const supervisor = new SupervisorClient(token);
const health = new HealthCache(() =>
  collectHealth({ supervisor: (path) => supervisor.data(path), openWs: () => openHaWs(token) }),
);

log.info('Agent Velarys démarré', { version: pkg.version, contract: HUB_API_VERSION, central: options.central_url });

// Panneau des demandes (ingress). Une panne du panneau n'arrête jamais le battement.
const tickets = new TicketService({
  centralUrl: options.central_url,
  loadIdentity: () => loadIdentity(),
  saveIdentity: (identity) => saveIdentity(identity),
});
// Intervention à distance (contrat 0.6.0) : offerte seulement quand le central dit le tunnel du hub
// prêt ; l'accord du client et la fin de session lui sont remis, signés par le hub.
const reporter = centralReporter({ centralUrl: options.central_url, loadIdentity: () => loadIdentity() });
intervention = new InterventionService({
  ha: createHaActions(() => openHaWs(token)),
  startRelay: async (cert, hooks) => {
    const core = await supervisor.data<{ port?: number; ssl?: boolean }>('/core/info');
    return startRelay({ cert, ...hooks, upstream: { host: 'homeassistant', port: core?.port ?? 8123, tls: core?.ssl === true } });
  },
  onOpened: (info) => reporter.opened(info),
  startTunnel: (token) => startTunnel(token),
  onTicket: (ticketId, text, createdAt) => tickets.rememberIntervention(ticketId, text, createdAt),
  // Fin signalée par Velarys : le message type `intervention_done` dans le fil de la session.
  velarysDone: async (session) => {
    const list = await tickets.list();
    if (!list.ok) return false;
    const thread = list.value.find((t) => t.id === session.ticketId)?.thread ?? [];
    return thread.some((m) => m.author === 'velarys' && m.template === 'intervention_done' && m.createdAt >= session.openedAt);
  },
  onClosed: (session) => reporter.closed(session),
});
await intervention.recover().catch((error: Error) => log.error('Intervention : reprise au démarrage en erreur', { detail: error.message }));

const allowedPeers = process.env['PANEL_ALLOWED_PEERS']?.split(',').map((p) => p.trim()).filter(Boolean);
// Le Supervisor installe le panneau masqué : on l'affiche une fois, au premier démarrage. Si le
// client le masque ensuite, le témoin l'empêche de réapparaître.
if (!(await access(PANEL_SHOWN_FILE).then(() => true, () => false))) {
  if (await supervisor.showIngressPanel()) {
    await writeFile(PANEL_SHOWN_FILE, `${new Date().toISOString()}\n`);
    log.info('Panneau Velarys affiché dans la barre latérale');
  } else log.warning('Impossible d’afficher le panneau dans la barre latérale : le cocher dans l’onglet Info de l’add-on');
}
await startPanel({ tickets, intervention, agentVersion: pkg.version, ...(allowedPeers?.length ? { allowedPeers } : {}) }).catch((error: Error) =>
  log.error('Panneau Velarys indisponible', { detail: error.message }),
);

await run({
  agentVersion: pkg.version,
  options,
  rawOptions,
  facts: () => supervisor.facts(),
  health: () => health.get(),
  clearEnrollmentCode: (raw) => supervisor.clearEnrollmentCode(raw),
  loadIdentity: () => loadIdentity(),
  saveIdentity: (identity) => saveIdentity(identity),
  sleep: (ms) => sleep(ms),
  interventionState: () => intervention?.heartbeatState(),
  onBeat: async (response) => {
    await intervention?.setAvailability(response.interventionAvailable === true);
    // Intervenants autorisés : vérifiés ici (signature de gérant) avant d'ouvrir le relais à quiconque.
    const list = await reporter.technicians(response.technicians, intervention?.techniciansIssuedAt() ?? null);
    if (list) await intervention?.setTechnicians(list);
    await intervention?.retryReports();
  },
});
