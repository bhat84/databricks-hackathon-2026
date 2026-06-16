import { createApp, lakebase, server } from '@databricks/appkit';
import { setupFacilityCapabilityRoutes } from './routes/lakebase/todo-routes';

createApp({
  plugins: [
    lakebase(),
    server(),
  ],
  async onPluginsReady(appkit) {
    await setupFacilityCapabilityRoutes(appkit);
  },
}).catch(console.error);
