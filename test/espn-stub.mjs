// Test preload: routes undici fetch (used by src/espn.js) to the offline ESPN fixtures.
import { MockAgent, setGlobalDispatcher } from 'undici';
import { stubJson } from './fixtures.js';

const { getJson } = stubJson();
const agent = new MockAgent();
agent.disableNetConnect();
setGlobalDispatcher(agent);
for (const origin of ['https://site.api.espn.com', 'https://site.web.api.espn.com']) {
  agent.get(origin).intercept({ path: () => true }).reply(200, async ({ path }) => getJson(origin + path)).persist();
}
