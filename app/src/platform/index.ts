// Wiring for the real adapters. Handlers build their ports here; services only see the contracts.
import type { Clock, ConfluencePort, PermissionGate, QueuePort, Store } from '../contracts/ports';
import { systemClock } from './clock';
import { createConfluencePort } from './confluence';
import { createApiCaller, JOB_PROFILE, UI_PROFILE, type ApiCaller, type HttpProfile } from './http';
import { createJiraPort, type JiraAdapter } from './jira';
import { createKvsStore } from './kvsStore';
import { createPermissionGate } from './permissionGate';
import { createQueuePort } from './queue';

export { systemClock } from './clock';
export { createConfluencePort } from './confluence';
export { createApiCaller, JOB_PROFILE, UI_PROFILE, parseRetryAfter } from './http';
export type { ApiCaller, HttpProfile } from './http';
export { createJiraPort, JiraFieldError, type JiraAdapter } from './jira';
export { createKvsStore, ENTITY_QUERY_PAGE_SIZE } from './kvsStore';
export { createPermissionGate } from './permissionGate';
export { createQueuePort } from './queue';

export interface Platform {
  confluence: ConfluencePort;
  jira: JiraAdapter;
  gate: PermissionGate;
  store: Store;
  queue: QueuePort;
  clock: Clock;
}

/**
 * Real ports for one invocation. 'ui' = resolvers and actions (8 s calls, 2 retries);
 * 'job' = queue consumers and scheduled triggers (20 s calls, retries come from the queue).
 */
export function createPlatform(kind: 'ui' | 'job', profile?: HttpProfile): Platform {
  const http: ApiCaller = createApiCaller(profile ?? (kind === 'ui' ? UI_PROFILE : JOB_PROFILE));
  const store = createKvsStore();
  return {
    confluence: createConfluencePort(http),
    jira: createJiraPort({ http, kv: store.kv, clock: systemClock }),
    gate: createPermissionGate({ http }),
    store,
    queue: createQueuePort(),
    clock: systemClock,
  };
}
