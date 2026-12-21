export * from './types.ts';
export * from './ssrf.ts';
export * from './crypto.ts';
export * from './parser.ts';
export * from './config.ts';
export * from './resolver.ts';
export * from './client.ts';
export * from './matching.ts';
export * from './router.ts';

import { CricifyClient, type CricifyClientOptions } from './client.ts';

let defaultClient: CricifyClient | null = null;

export function createCricifyClient(
  options: CricifyClientOptions = {}
): CricifyClient {
  return new CricifyClient(options);
}

export function configureDefaultCricifyClient(
  options: CricifyClientOptions
): CricifyClient {
  defaultClient = new CricifyClient(options);
  return defaultClient;
}

export function getDefaultCricifyClient(): CricifyClient {
  if (!defaultClient) {
    defaultClient = new CricifyClient();
  }
  return defaultClient;
}
