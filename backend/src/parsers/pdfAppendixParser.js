import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pdfParse = require('pdf-parse/lib/pdf-parse.js');

/**
 * Parses CIS Benchmark PDF Appendix: Summary Table to build 2-level hierarchy
 * (Category -> Testcases) and enrich Rationale/Impact if missing from .audit.
 */
export async function parseCisPdfAppendix(pdfBuffer) {
  if (!pdfBuffer) return { categories: {}, enrichments: {} };
  const data = await pdfParse(pdfBuffer);
  const text = data.text || '';

  const categories = {};
  const enrichments = {};

  // Locate Appendix: Summary Table if present, otherwise scan whole document
  const appendixMatch = text.match(/Appendix\s*:\s*Summary\s+Table([\s\S]*)/i);
  const tableText = appendixMatch ? appendixMatch[1] : text;
  const lines = tableText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  for (const line of lines) {
    // Top-level section: e.g. "1 Account Policies" or "2.3 Security Options"
    const catMatch = line.match(/^(\d+(?:\.\d+)?)\s+([A-Z][A-Za-z0-9\s,'"&()\/\-:]{3,120})$/);
    if (catMatch && !/\(L[12]\)/i.test(line)) {
      categories[catMatch[1]] = catMatch[2].trim();
    }
  }

  // Extract Rationale / Impact blocks per numbered section in the PDF body
  const sectionRx = /(\d+(?:\.\d+)+)\s+\(L[12]\)\s+([^\n]+)[\s\S]*?(?=\n\d+(?:\.\d+)+\s+\(L[12]\)|$)/g;
  let m;
  while ((m = sectionRx.exec(text)) !== null) {
    const id = m[1];
    const block = m[0];
    const rat = block.match(/Rationale:\s*([\s\S]*?)(?=Impact:|Audit:|Remediation:|$)/i);
    const imp = block.match(/Impact:\s*([\s\S]*?)(?=Audit:|Remediation:|Default Value:|$)/i);
    if (rat || imp) {
      enrichments[id] = {
        rationale: rat ? rat[1].replace(/\s+/g, ' ').trim() : '',
        impact: imp ? imp[1].replace(/\s+/g, ' ').trim() : '',
      };
    }
  }

  return { categories, enrichments };
}

/**
 * Groups parsed testcases into 2-level Category -> Testcase structure.
 * Uses PDF Appendix categories first, falling back to STT prefix grouping.
 */
export function buildTwoLevelHierarchy(testcases, pdfData = { categories: {}, enrichments: {} }) {
  const categoryMap = new Map();

  for (let i = 0; i < testcases.length; i++) {
    const tc = { ...testcases[i] };
    const enrich = pdfData.enrichments?.[tc.stt];
    if (enrich) {
      if (!tc.rationale && enrich.rationale) tc.rationale = enrich.rationale;
      if (!tc.impact && enrich.impact) tc.impact = enrich.impact;
    }

    const parts = String(tc.stt || '').split('.');
    let catStt = parts[0] || '0';
    if (parts.length >= 3 && pdfData.categories?.[`${parts[0]}.${parts[1]}`]) {
      catStt = `${parts[0]}.${parts[1]}`;
    } else if (parts.length === 1 && !/^\d+$/.test(catStt)) {
      catStt = 'General';
    }

    const catName =
      pdfData.categories?.[catStt] ||
      (catStt === 'General' ? 'General Controls' : `Section ${catStt}`);

    if (!categoryMap.has(catStt)) {
      categoryMap.set(catStt, {
        stt: catStt,
        name: catName,
        sort_order: categoryMap.size + 1,
        testcases: [],
      });
    }
    tc.sort_order = i + 1;
    categoryMap.get(catStt).testcases.push(tc);
  }

  return Array.from(categoryMap.values());
}
