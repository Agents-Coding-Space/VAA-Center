import bcrypt from 'bcryptjs';
import { query } from './db.js';
import { encryptJson } from '../utils/crypto.js';

export const DEFAULT_PROMPTS = {
  translate_audit:
    'Ban la chuyen gia ATTT NCS. Dich va chuan hoa sang tieng Viet ngan gon, chinh xac thuat ngu ky thuat cho testcase CIS Audit sau. Khong duoc thay doi ma CIS, so phien ban, gia tri mong muon hay duong dan GPO/CLI.',
  translate_va:
    'Ban la chuyen gia ATTT NCS. Dich nhom lo hong VA sang tieng Viet chuan bao cao doanh nghiep (Mo ta, Anh huong, Khuyen nghi khac phuc). Giu nguyen ma CVE, KB, CVSS va phien ban phan mem.',
  exec_summary:
    'Ban la Truong nhom Kiem toan ATTT NCS. Dua tren GOI THONG KE TONG HOP DA AN DANH ben duoi, viet doan Tom tat Hien trang & Ket luan bao cao bang tieng Viet chuyen nghiep. TUYET DOI KHONG tu bia them so lieu hay ma CVE ngoai du lieu cung cap.',
  suggest_va_group:
    'Phan loai nhom lo hong VA thanh [Product] + [Patch|Config|Specific] va de xuat tieu de tieng Viet ngan gon.',
  script_assist:
    'Sinh/cai tien module script kiem tra cau hinh read-only (.ps1 hoac .sh) co try/catch va tra ve 7 trang thai chuan NCS.',
  draft_testcase:
    'De xuat nhap testcase Audit gom STT, tieu de, mo ta, gia tri mong muon va loai kiem tra.',
};

export const DEFAULT_SETTINGS = {
  audit_statuses: {
    PASSED: { label: 'Đạt', color: '#006100', bg: '#C6EFCE', exclude_from_denom: false },
    FAILED: { label: 'Không đạt', color: '#9C0006', bg: '#FFC7CE', exclude_from_denom: false },
    CAUTION: { label: 'Cảnh báo', color: '#833C00', bg: '#FFE699', exclude_from_denom: false },
    WARNING: { label: 'Cần kiểm tra thủ công', color: '#9C6500', bg: '#FFEB9C', exclude_from_denom: false },
    ERROR: { label: 'Lỗi thực thi', color: '#833C00', bg: '#F8CBAD', exclude_from_denom: false },
    'N/A': { label: 'Không áp dụng', color: '#595959', bg: '#F2F2F2', exclude_from_denom: true },
    UNASSESSED: { label: 'Chưa đánh giá', color: '#595959', bg: '#F2F2F2', exclude_from_denom: false },
  },
  severity_styles: {
    4: { label: 'Nghiêm trọng', bg: '#C00000', color: '#FFFFFF', priority: 'P1 – Khẩn cấp' },
    3: { label: 'Cao', bg: '#E26A0A', color: '#FFFFFF', priority: 'P2 – Cao' },
    2: { label: 'Trung bình', bg: '#FFC000', color: '#000000', priority: 'P3 – Trung bình' },
    1: { label: 'Thấp', bg: '#70AD47', color: '#FFFFFF', priority: 'P4 – Thấp' },
    0: { label: 'Thông tin', bg: '#4472C4', color: '#FFFFFF', priority: 'Theo dõi' },
  },
  cvss_thresholds: {
    critical: 9.0,
    high: 7.0,
    medium: 4.0,
    low: 0.1,
  },
  risk_matrix: {
    'Nghiêm trọng': { Cao: 'Nghiêm trọng', 'Trung bình': 'Cao', Thấp: 'Cao' },
    Cao: { Cao: 'Cao', 'Trung bình': 'Cao', Thấp: 'Trung bình' },
    'Trung bình': { Cao: 'Trung bình', 'Trung bình': 'Trung bình', Thấp: 'Thấp' },
    Thấp: { Cao: 'Thấp', 'Trung bình': 'Thấp', Thấp: 'Thấp' },
    'Thông tin': { Cao: 'Thấp', 'Trung bình': 'Thấp', Thấp: 'Thấp' },
  },
  zone_map: {
    dmz: 'Cao',
    public: 'Cao',
    internet: 'Cao',
    external: 'Cao',
    lan: 'Trung bình',
    internal: 'Trung bình',
    intranet: 'Trung bình',
    server: 'Trung bình',
    mgmt: 'Thấp',
    management: 'Thấp',
    isolated: 'Thấp',
  },
  ncs_logos: {
    light: '/api/settings/logo/light',
    dark: '/api/settings/logo/dark',
  },
  default_mask_rules: {
    mask_ipv4: true,
    mask_ipv6: true,
    mask_mac: true,
    mask_email: true,
    mask_internal_domain: true,
    mask_unc_path: true,
    mask_x509_org: true,
    preserve_cve: true,
    preserve_kb: true,
    preserve_cvss: true,
    preserve_cis_id: true,
    preserve_versions: true,
  },
  ai_shared_config: {
    provider: 'openai',
    endpoint_url: 'https://api.openai.com/v1/chat/completions',
    model_name: 'gpt-4o-mini',
    encrypted_api_key: '',
    has_api_key: false,
  },
  prompts: DEFAULT_PROMPTS,
  mcp_tools_enabled: {
    list_allowed_projects: true,
    get_project_overview: true,
    list_va_groups: true,
    list_audit_results: true,
    search_checklist_library: true,
    list_pending_review_items: true,
    submit_translation_draft: false,
    submit_va_group_draft: false,
    submit_summary_draft: false,
  },
};

export async function runSeed() {
  const adminUser = process.env.SEED_ADMIN_USER || 'admin';
  const adminPass = process.env.SEED_ADMIN_PASS || 'Admin@123456';
  const memberUser = process.env.SEED_MEMBER_USER || 'member';
  const memberPass = process.env.SEED_MEMBER_PASS || 'Member@123456';

  const adminHash = await bcrypt.hash(adminPass, 10);
  const memberHash = await bcrypt.hash(memberPass, 10);

  const adminRes = await query(
    `INSERT INTO users (username, password_hash, full_name, role, theme)
     VALUES ($1, $2, $3, 'ADMIN', 'light')
     ON CONFLICT (username) DO UPDATE SET role = 'ADMIN'
     RETURNING id`,
    [adminUser, adminHash, 'NCS Security Admin']
  );
  const adminId = adminRes.rows[0].id;

  const memberRes = await query(
    `INSERT INTO users (username, password_hash, full_name, role, theme)
     VALUES ($1, $2, $3, 'MEMBER', 'light')
     ON CONFLICT (username) DO UPDATE SET role = 'MEMBER'
     RETURNING id`,
    [memberUser, memberHash, 'NCS Audit Member']
  );
  const memberId = memberRes.rows[0].id;

  await query(
    `INSERT INTO user_preferences (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
    [adminId]
  );
  await query(
    `INSERT INTO user_preferences (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
    [memberId]
  );

  await query(
    `INSERT INTO parser_scripts (name, description, file_path, is_default, created_by)
     VALUES ($1, $2, $3, TRUE, $4)
     ON CONFLICT (name) DO NOTHING`,
    [
      'Tenable .audit Universal Parser v1',
      'Bo phan tich .audit chuan ho tro custom_item, report, if/condition/then/else, multi-line va Appendix PDF.',
      'src/parsers/auditParser.js',
      adminId,
    ]
  );

  for (const [key, val] of Object.entries(DEFAULT_SETTINGS)) {
    const payload =
      key === 'ai_shared_config' && val.encrypted_api_key
        ? { ...val, encrypted_api_key: encryptJson(val.encrypted_api_key) }
        : val;
    await query(
      `INSERT INTO system_settings (key, value_json, updated_by)
       VALUES ($1, $2::jsonb, $3)
       ON CONFLICT (key) DO NOTHING`,
      [key, JSON.stringify(payload), adminId]
    );
  }
}
