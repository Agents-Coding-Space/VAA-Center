import { Router } from 'express';
import multer from 'multer';
import * as projCtrl from '../controllers/projectController.js';
import { requireAuth, ensureProjectAccess } from '../middlewares/auth.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 100 * 1024 * 1024 } });

router.use(requireAuth);

router.get('/', projCtrl.listProjects);
router.post('/', projCtrl.createProject);

router.get('/:id', ensureProjectAccess, projCtrl.getProject);
router.post('/:id/import-nessus', ensureProjectAccess, upload.single('nessus'), projCtrl.importNessus);
router.post(
  '/:id/import-master-script',
  ensureProjectAccess,
  upload.fields([
    { name: 'result_json', maxCount: 1 },
    { name: 'evidence_raw', maxCount: 1 },
    { name: 'archive_zip', maxCount: 1 },
  ]),
  projCtrl.importMasterScript
);

router.get('/:id/audit-results', ensureProjectAccess, projCtrl.listAuditResults);
router.patch('/:id/audit-results/:resId', ensureProjectAccess, projCtrl.updateAuditResult);
router.post('/:id/audit-results/bulk', ensureProjectAccess, projCtrl.bulkAuditResults);
router.get('/:id/audit-results/:resId/evidence', ensureProjectAccess, projCtrl.getEvidenceSlice);
router.get('/:id/export-nessus', ensureProjectAccess, projCtrl.exportNessus);

router.get('/:id/va-groups', ensureProjectAccess, projCtrl.listVaGroups);
router.post('/:id/va-groups/regroup', ensureProjectAccess, projCtrl.regroupVa);
router.patch('/:id/va-groups/:groupId', ensureProjectAccess, projCtrl.updateVaGroup);
router.post('/:id/va-groups/:groupId/approve-cache', ensureProjectAccess, projCtrl.approveVaCache);

export default router;
