import { Router } from 'express';
import { requireApiKey, verifySignature } from '../middleware/auth.js';
import {
  createClient,
  listClients,
  getClient,
  updateClient,
  deleteClient,
  listClientModules,
  clientStats,
} from '../controllers/clients.controller.js';

export const clientsRouter = Router();

// Everything under /internal needs the API key.
clientsRouter.use('/internal', requireApiKey);

// Writes from the universal backend additionally carry an HMAC signature.
clientsRouter.post('/internal/clients', verifySignature, createClient);

// The universal backend's generic connector posts to /onboarding — accept it
// here too so INTERNAL_API_URL can point at either path.
clientsRouter.post('/internal/onboarding', verifySignature, createClient);

clientsRouter.get('/internal/clients', listClients);
clientsRouter.get('/internal/clients-modules', listClientModules);
clientsRouter.get('/internal/stats', clientStats);
clientsRouter.get('/internal/clients/:id', getClient);
clientsRouter.put('/internal/clients/:id', updateClient);
clientsRouter.delete('/internal/clients/:id', deleteClient);
