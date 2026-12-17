import * as checklistService from '../services/checklistService.js';
import { crossMapTemplates } from '../services/cisMapService.js';

export async function listTemplates(_req, res, next) {
  try {
    const templates = await checklistService.listTemplates();
    res.json({ templates });
  } catch (err) {
    next(err);
  }
}

export async function getTemplate(req, res, next) {
  try {
    const data = await checklistService.getTemplateDetail(req.params.id, req.query);
    res.json(data);
  } catch (err) {
    next(err);
  }
}

export async function uploadTemplate(req, res, next) {
  try {
    const auditFile = req.files?.audit?.[0] || req.file;
    const pdfFile = req.files?.pdf?.[0] || null;
    const created = await checklistService.createTemplateFromFiles({
      name: req.body.name,
      standard: req.body.standard,
      osTypeOverride: req.body.os_type,
      auditFile,
      pdfFile,
      userId: req.user.id,
    });
    res.status(201).json({ template: created });
  } catch (err) {
    next(err);
  }
}

export async function updateTemplate(req, res, next) {
  try {
    const updated = await checklistService.updateTemplateMeta(req.params.id, req.body);
    res.json({ template: updated });
  } catch (err) {
    next(err);
  }
}

export async function deleteTemplate(req, res, next) {
  try {
    const result = await checklistService.deleteTemplate(req.params.id);
    res.json(result);
  } catch (err) {
    next(err);
  }
}

export async function crossMap(req, res, next) {
  try {
    const targetTemplateId = req.body.target_template_id || req.query.target_template_id;
    const result = await crossMapTemplates(req.params.id, targetTemplateId);
    res.json(result);
  } catch (err) {
    next(err);
  }
}

export async function updateTemplateTestcase(req, res, next) {
  try {
    const testcase = await checklistService.updateTemplateTestcase(
      req.params.id,
      req.params.tcId,
      req.body,
      req.user.id
    );
    res.json({ testcase });
  } catch (err) {
    next(err);
  }
}

export async function deleteTemplateTestcase(req, res, next) {
  try {
    const out = await checklistService.deleteTemplateTestcase(req.params.id, req.params.tcId);
    res.json(out);
  } catch (err) {
    next(err);
  }
}

export async function updateTranslation(req, res, next) {
  try {
    const tr = await checklistService.upsertTestcaseTranslation(
      req.params.tcId,
      req.body,
      req.user.id
    );
    res.json({ translation: tr });
  } catch (err) {
    next(err);
  }
}

export async function getScript(req, res, next) {
  try {
    const script = await checklistService.getTestcaseScriptContent(req.params.tcId);
    res.json(script);
  } catch (err) {
    next(err);
  }
}

export async function listParsers(_req, res, next) {
  try {
    const parsers = await checklistService.listParserScripts();
    res.json({ parsers });
  } catch (err) {
    next(err);
  }
}

export async function createParser(req, res, next) {
  try {
    const parser = await checklistService.createParserScript(req.body, req.user.id);
    res.status(201).json({ parser });
  } catch (err) {
    next(err);
  }
}
