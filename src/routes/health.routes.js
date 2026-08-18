import { Router } from 'express';
import { health } from '../controllers/health.controller.js';

export const healthRouter = Router();

// Unauthenticated on purpose: monitoring and the client tool's "test
// connection" button need it, and it exposes no client data.
healthRouter.get('/health', health);
