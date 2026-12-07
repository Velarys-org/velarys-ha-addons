import { readFile } from 'node:fs/promises';
import type { LogLevel } from './log.js';
import { OPTIONS_FILE } from './paths.js';

/** Options de l'add-on, telles que le Supervisor les écrit dans /data/options.json (voir config.yaml). */
export interface AddonOptions {
  central_url: string;
  enrollment_code?: string;
  hub_name?: string;
  log_level: LogLevel;
}

export async function readOptions(file = OPTIONS_FILE): Promise<AddonOptions> {
  const raw = JSON.parse(await readFile(file, 'utf8')) as Partial<AddonOptions>;
  return {
    central_url: (raw.central_url ?? 'https://hub.velarys.fr').replace(/\/+$/, ''),
    ...(raw.enrollment_code?.trim() ? { enrollment_code: raw.enrollment_code.trim() } : {}),
    ...(raw.hub_name?.trim() ? { hub_name: raw.hub_name.trim() } : {}),
    log_level: raw.log_level ?? 'info',
  };
}
