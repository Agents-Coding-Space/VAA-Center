import * as projectService from '../services/projectService.js';
import * as reviewService from '../services/auditReviewService.js';
import { regroupProjectVaFindings } from '../services/vaGroupingService.js';
import { query } from '../models/db.js';

export async function listProjects(req, res, next) {
  try {
    const projects = await projectService.listProjects(req.user);
    res.json({ projects });
  } catch (err) {
    next(err);
  }
}

export async function createProject(req, res, next) {
  try {
    const project = await projectService.createProject(req.body, req.user.id);
    res.status(201).json({ project });
  } catch (err) {
    next(err);
  }
}

export async function getProject(req, res, next) {
  try {
    const overview = await projectService.getProjectOverview(req.params.id);
    res.json(overview);
  } catch (err) {
    next(err);
  }
}

export async function importNessus(req, res, next) {
  try {
    const result = await projectService.importNessusToProject(
      req.params.id,
      req.file,
      {
        checklist_type: req.body.checklist_type || 'TEMPLATE',
        checklist_id: req.body.checklist_id ? Number(req.body.checklist_id) : null,
      },
      req.user.id
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
}

export async function importMasterScript(req, res, next) {
  try {
    const resultFile = req.files?.result_json?.[0];
    const evidenceFile = req.files?.evidence_raw?.[0];
    const zipFile = req.files?.archive_zip?.[0];
    const result = await projectService.importMasterScriptResults(
      req.params.id,
      {
        resultFile,
        evidenceFile,
        zipFile,
        checklist_type: req.body.checklist_type || 'TEMPLATE',
        checklist_id: req.body.checklist_id ? Number(req.body.checklist_id) : null,
      },
      req.user.id
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
}

export async function listAuditResults(req, res, next) {
  try {
    const data = await reviewService.listProjectAuditResults(req.params.id, req.query);
    res.json(data);
  } catch (err) {
    next(err);
  }
}

export async function updateAuditResult(req, res, next) {
  try {
    const updated = await reviewService.updateAuditResult(
      req.params.id,
      req.params.resId,
      req.body,
      req.user.id
    );
    res.json({ result: updated });
  } catch (err) {
    next(err);
  }
}

export async function bulkAuditResults(req, res, next) {
  try {
    const out = await reviewService.bulkUpdateAuditResults(req.params.id, req.body, req.user.id);
    res.json(out);
  } catch (err) {
    next(err);
  }
}

export async function getEvidenceSlice(req, res, next) {
  try {
    const ev = await reviewService.getRawEvidenceSlice(req.params.id, req.params.resId);
    res.json(ev);
  } catch (err) {
    next(err);
  }
}

export async function exportNessus(req, res, next) {
  try {
    const { file_name, xml } = await projectService.exportUpdatedNessus(req.params.id);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${file_name}"`);
    res.send(xml);
  } catch (err) {
    next(err);
  }
}

export async function listVaGroups(req, res, next) {
  try {
    const gRes = await query(
      'SELECT * FROM project_va_groups WHERE project_id = $1 ORDER BY max_severity DESC, max_cvss DESC',
      [req.params.id]
    );
    const fRes = await query(
      'SELECT severity, COUNT(*)::int AS cnt FROM project_va_findings WHERE project_id = $1 GROUP BY severity',
      [req.params.id]
    );
    res.json({ groups: gRes.rows, raw_counts: fRes.rows });
  } catch (err) {
    next(err);
  }
}

export async function regroupVa(req, res, next) {
  try {
    const out = await regroupProjectVaFindings(req.params.id, req.user.id);
    res.json(out);
  } catch (err) {
    next(err);
  }
}

export async function updateVaGroup(req, res, next) {
  try {
    const group = await reviewService.updateVaGroup(
      req.params.id,
      req.params.groupId,
      req.body,
      req.user.id
    );
    res.json({ group });
  } catch (err) {
    next(err);
  }
}

export async function approveVaCache(req, res, next) {
  try {
    const out = await reviewService.approveVaGroupToCache(
      req.params.id,
      req.params.groupId,
      req.body,
      req.user.id
    );
    res.json(out);
  } catch (err) {
    next(err);
  }
}
