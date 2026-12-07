import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { setLogLevel } from '../src/log.js';
import { connectionDelta, startTunnel, type TunnelState } from '../src/tunnel.js';

setLogLevel('error');

/** Faux cloudflared : on écrit ses lignes de journal, on décide quand il s'arrête. */
function fakeSpawn() {
  const launches: { args: readonly string[]; env: NodeJS.ProcessEnv; child: EventEmitter & { stderr: PassThrough; stdout: PassThrough; kill: (s?: string) => boolean; killed: string[] } }[] = [];
  const impl = ((_bin: string, args: readonly string[], opts: { env: NodeJS.ProcessEnv }) => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      killed: [] as string[],
      kill(signal = 'SIGTERM') {
        child.killed.push(signal);
        setImmediate(() => child.emit('exit', null, signal));
        return true;
      },
    });
    launches.push({ args, env: opts.env, child });
    return child;
  }) as unknown as typeof spawn;
  return { impl, launches };
}

const tick = () => new Promise((r) => setTimeout(r, 10));

describe('connecteur du tunnel', () => {
  it('lit l’état des connexions dans le journal de cloudflared', () => {
    expect(connectionDelta('INF Registered tunnel connection connIndex=0 connection=abc location=cdg01 protocol=quic')).toBe(1);
    expect(connectionDelta('WRN Connection terminated error="..." connIndex=0')).toBe(-1);
    expect(connectionDelta('INF Unregistered tunnel connection connIndex=0 event=0')).toBe(-1);
    expect(connectionDelta('INF Starting tunnel tunnelID=123')).toBe(0);
  });

  it('le jeton passe par l’environnement, jamais par la ligne de commande', async () => {
    const { impl, launches } = fakeSpawn();
    const tunnel = startTunnel('jeton-secret-du-tunnel', { spawnImpl: impl });
    expect(launches[0]!.args).toEqual(['tunnel', '--no-autoupdate', '--loglevel', 'info', 'run']);
    expect(launches[0]!.args.join(' ')).not.toContain('jeton');
    expect(launches[0]!.env).toMatchObject({ TUNNEL_TOKEN: 'jeton-secret-du-tunnel', HOME: '/nonexistent' });
    await tunnel.stop();
  });

  it('connecté dès la première connexion enregistrée, relancé s’il s’arrête, arrêté proprement', async () => {
    const { impl, launches } = fakeSpawn();
    const states: TunnelState[] = [];
    const tunnel = startTunnel('t', { spawnImpl: impl, restartDelaysMs: [5], onState: (s) => states.push(s) });
    expect(tunnel.state()).toBe('starting');
    launches[0]!.child.stderr.write('2026-12-01 INF Registered tunnel connection connIndex=0\n');
    await tick();
    expect(tunnel.state()).toBe('connected');
    launches[0]!.child.emit('exit', 1, null);
    expect(tunnel.state()).toBe('down');
    await new Promise((r) => setTimeout(r, 30));
    expect(launches).toHaveLength(2);
    expect(tunnel.state()).toBe('starting');
    await tunnel.stop();
    expect(launches[1]!.child.killed).toEqual(['SIGTERM']);
    expect(tunnel.state()).toBe('stopped');
    // Arrêté : plus de relance.
    await new Promise((r) => setTimeout(r, 30));
    expect(launches).toHaveLength(2);
    expect(states).toEqual(['connected', 'down', 'starting', 'stopped']);
  });

  it('à l’arrêt, les connexions désinscrites ne font pas repasser par « starting »', async () => {
    const { impl, launches } = fakeSpawn();
    const states: TunnelState[] = [];
    const tunnel = startTunnel('t', { spawnImpl: impl, onState: (s) => states.push(s) });
    launches[0]!.child.stderr.write('INF Registered tunnel connection connIndex=0\n');
    await tick();
    // Le vrai cloudflared, sur SIGTERM, désinscrit ses connexions avant de sortir.
    const child = launches[0]!.child;
    child.kill = (signal = 'SIGTERM') => {
      child.killed.push(signal);
      child.stderr.write('INF Unregistered tunnel connection connIndex=0\n');
      setTimeout(() => child.emit('exit', null, signal), 10);
      return true;
    };
    await tunnel.stop();
    expect(states).toEqual(['connected', 'stopped']);
  });
});
