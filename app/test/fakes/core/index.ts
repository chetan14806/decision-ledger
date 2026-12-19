// In-memory fakes for every port in src/contracts/ports.ts. Other WPs add their own under test/fakes/<wp>/.
export { FakeClock } from './clock';
export { FakeConfluence, makePage } from './confluence';
export type { FakeSpace } from './confluence';
export { FakePermissionGate } from './gate';
export { FakeJira, makeIssue } from './jira';
export { FakeQueue } from './queue';
export { FakeStore } from './store';
