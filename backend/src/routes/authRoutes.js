import { Router } from 'express';
import * as authCtrl from '../controllers/authController.js';
import { requireAuth, requireRole } from '../middlewares/auth.js';

const router = Router();

router.post('/login', authCtrl.login);
router.get('/me', requireAuth, authCtrl.me);
router.patch('/theme', requireAuth, authCtrl.updateTheme);
router.get('/users', requireAuth, requireRole('ADMIN'), authCtrl.listUsers);
router.post('/users', requireAuth, requireRole('ADMIN'), authCtrl.createUser);

export default router;
