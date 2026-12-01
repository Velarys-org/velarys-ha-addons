import { access, readFile, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { HUB_API_VERSION } from '@velarys/hub-api';
import { run } from './agent.js';
import { createHaActions, MAINTENANCE_USERNAME } from './ha-actions.js';
import { openHaWs } from './ha-ws.js';
import { collectHealth, HealthCache } from './health.js';
import { loadIdentity, saveIdentity } from './identity.js';
import { InterventionService } from './intervention.js';
import { log, setLogLevel } from './log.js';
import { readOptions } from './options.js';
import { startPanel } from './panel.js';
import { OPTIONS_FILE, PANEL_SHOWN_FILE } from './paths.js';
import { startRelay } from './relay.js';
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
// Intervention à distance. Fermée tant que le tunnel de ce hub n'est pas prêt : à cette étape, seule
// la variable VELARYS_INTERVENTION_AVAILABLE (copie d'essai locale) l'ouvre.
const devIntervention = process.env['VELARYS_INTERVENTION_DEV'] === '1';
intervention = new InterventionService({
  ha: createHaActions(() => openHaWs(token)),
  available: () => process.env['VELARYS_INTERVENTION_AVAILABLE'] === '1',
  startRelay: async (cert, onConnect) => {
    const core = await supervisor.data<{ port?: number; ssl?: boolean }>('/core/info');
    return startRelay({ cert, onConnect, upstream: { host: 'homeassistant', port: core?.port ?? 8123, tls: core?.ssl === true } });
  },
  // Essai local seulement, sans central : le mot de passe ne part nulle part, il est écrit au journal.
  ...(devIntervention
    ? {
        onOpened: async ({ session, password }) =>
          log.warning('ESSAI LOCAL : identifiants de la session (ne jamais activer en production)', {
            session: session.id,
            username: MAINTENANCE_USERNAME,
            password,
            certSha256: session.certSha256,
          }),
      }
    : {}),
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
});
