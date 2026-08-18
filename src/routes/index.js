/**
 * API router. A future division that needs its own endpoints adds one import
 * and one `use` here; the client CRUD surface stays untouched.
 */

import { Router } from 'express';
import { healthRouter } from './health.routes.js';
import { clientsRouter } from './clients.routes.js';

export const apiRouter = Router();

apiRouter.use(healthRouter);
apiRouter.use(clientsRouter);
