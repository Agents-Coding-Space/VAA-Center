import fs from 'node:fs/promises';
import * as customService from '../services/customChecklistService.js';

export async function listCustom(req, res, next) {
  try {
    const items = await customService.listCustomChecklists(req.user);
    res.json({ checklists: items });
  } catch (err) {
    next(err);
  }
}

export async function getCustom(req, res, next) {
  try {
    const detail = await customService.getCustomChecklistDetail(req.params.id, req.user);
    res.json(detail);
  } catch (err) {
    next(err);
  }
}

export async function createCustom(req, res, next) {
  try {
    const cc = await customService.createCustomChecklist(req.body, req.user.id);
    res.status(201).json({ checklist: cc });
  } catch (err) {
    next(err);
  }
}

export async function reorderCustom(req, res, next) {
  try {
    const detail = await customService.reorderCustomTestcases(
      req.params.id,
      req.body.ordered_ids,
      req.user
    );
    res.json(detail);
  } catch (err) {
    next(err);
  }
}

export async function mergeCustom(req, res, next) {
  try {
    const detail = await customService.mergeCustomTestcases(req.params.id, req.body, req.user);
    res.json(detail);
  } catch (err) {
    next(err);
  }
}

export async function downloadBundle(req, res, next) {
  try {
    const { abs_path } = await customService.generateBundle(req.params.id, req.user);
    const buf = await fs.readFile(abs_path);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="custom_bundle_${req.params.id}.zip"`);
    res.send(buf);
  } catch (err) {
    next(err);
  }
}
