const ExcelJS = require('exceljs');
const bcrypt = require('bcryptjs');
const { Readable } = require('stream');
const pool = require('../config/db');
const { defaultServicesData } = require('../models/defaultServices');
const { defaultSubscriptionsData } = require('../models/defaultSubscriptions');

const VALID_ACCOUNT_STATUSES = ['active', 'banned'];
const VALID_MEMBERSHIP_STATUSES = ['active', 'paused', 'pending', 'banned'];
const VALID_INTERVALS = ['WEEKLY', 'MONTHLY', 'YEARLY'];

const FIELD_DEFINITIONS = [
  {
    key: 'name',
    label: 'Full Name',
    required: true,
    defaultHeader: 'Full Name',
    width: 24,
    description: 'Member full name (required)',
    example: 'Rahul Sharma',
    aliases: ['name', 'full name', 'fullname', 'member name', 'athlete', 'athlete name', 'customer name', 'member'],
  },
  {
    key: 'phone',
    label: 'Phone Number',
    required: true,
    defaultHeader: 'Phone Number',
    width: 18,
    description: 'Unique phone number, stored as text (required)',
    example: '9876543210',
    aliases: ['phone', 'phone number', 'mobile', 'mobile number', 'contact', 'contact number', 'whatsapp', 'tel', 'telephone'],
  },
  {
    key: 'password',
    label: 'Password',
    required: false,
    defaultHeader: 'Password',
    width: 18,
    description: 'Login password (min 6 chars; uses Default Password if blank)',
    example: 'Muscle@123',
    aliases: ['password', 'pass', 'pin', 'login password'],
  },
  {
    key: 'account_status',
    label: 'Account Status',
    required: false,
    defaultHeader: 'Account Status',
    width: 16,
    description: 'active or banned (default: active)',
    example: 'active',
    aliases: ['account status', 'account_status', 'user status', 'member status'],
  },
  {
    key: 'service',
    label: 'Service (ID or Title)',
    required: false,
    defaultHeader: 'Service',
    width: 26,
    description: 'Service ID (e.g. muscle-training) or Title',
    example: 'muscle-training',
    aliases: ['service', 'service id', 'service_id', 'service title', 'service_title', 'category', 'program', 'discipline'],
  },
  {
    key: 'plan',
    label: 'Plan (ID or Title)',
    required: false,
    defaultHeader: 'Plan',
    width: 26,
    description: 'Plan ID (e.g. mt-monthly) or Plan Title',
    example: 'mt-monthly',
    aliases: ['plan', 'plan id', 'plan_id', 'plan title', 'plan_title', 'package', 'tier', 'membership plan', 'subscription'],
  },
  {
    key: 'interval_type',
    label: 'Billing Interval',
    required: false,
    defaultHeader: 'Interval',
    width: 14,
    description: 'WEEKLY, MONTHLY, or YEARLY',
    example: 'MONTHLY',
    aliases: ['interval', 'interval_type', 'billing interval', 'duration type', 'cycle', 'period', 'frequency'],
  },
  {
    key: 'price',
    label: 'Price / Fee',
    required: false,
    defaultHeader: 'Price',
    width: 14,
    description: 'Display price (e.g. ₹2,500)',
    example: '₹2,500',
    aliases: ['price', 'amount', 'fee', 'fees', 'paid', 'cost', 'rate'],
  },
  {
    key: 'membership_status',
    label: 'Membership Status',
    required: false,
    defaultHeader: 'Membership Status',
    width: 18,
    description: 'active, paused, pending, or banned',
    example: 'active',
    aliases: ['membership status', 'membership_status', 'pass status', 'status', 'sub status'],
  },
  {
    key: 'start_date',
    label: 'Start Date',
    required: false,
    defaultHeader: 'Start Date',
    width: 15,
    description: 'YYYY-MM-DD (auto-fills today if active and blank)',
    example: '2026-12-01',
    aliases: ['start date', 'start_date', 'start', 'join date', 'joined', 'from date', 'valid from', 'activation date'],
  },
  {
    key: 'end_date',
    label: 'End Date',
    required: false,
    defaultHeader: 'End Date',
    width: 15,
    description: 'YYYY-MM-DD (auto-calculated from interval if blank)',
    example: '2026-12-31',
    aliases: ['end date', 'end_date', 'end', 'expiry', 'expiry date', 'valid till', 'valid until', 'to date', 'expires'],
  },
  {
    key: 'membership_id',
    label: 'Membership ID',
    required: false,
    defaultHeader: 'Membership ID',
    width: 16,
    description: 'Optional custom ID like MG-58291 (auto-generated if blank)',
    example: '',
    aliases: ['membership id', 'membership_id', 'member id', 'pass id', 'card id'],
  },
];

function formatLocalDate(d) {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDaysToDateStr(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map((n) => parseInt(n, 10));
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return formatLocalDate(dt);
}

function getDaysForInterval(interval) {
  switch ((interval || '').toUpperCase()) {
    case 'WEEKLY':
      return 7;
    case 'YEARLY':
      return 365;
    case 'MONTHLY':
    default:
      return 30;
  }
}

async function loadCatalog() {
  let services = defaultServicesData;
  let subscriptions = defaultSubscriptionsData;

  try {
    const [svcRows] = await pool.query('SELECT data FROM services_config WHERE id = 1');
    if (svcRows.length > 0 && svcRows[0].data) {
      services = typeof svcRows[0].data === 'string' ? JSON.parse(svcRows[0].data) : svcRows[0].data;
    }
  } catch (err) {
    console.warn('Using defaultServicesData for member import:', err.message);
  }

  try {
    const [subRows] = await pool.query('SELECT data FROM subscriptions_config WHERE id = 1');
    if (subRows.length > 0 && subRows[0].data) {
      subscriptions = typeof subRows[0].data === 'string' ? JSON.parse(subRows[0].data) : subRows[0].data;
    }
  } catch (err) {
    console.warn('Using defaultSubscriptionsData for member import:', err.message);
  }

  return {
    services: Array.isArray(services) ? services : [],
    subscriptions: subscriptions && typeof subscriptions === 'object' ? subscriptions : {},
  };
}

function extractCellValue(rawVal) {
  if (rawVal === null || rawVal === undefined) return '';
  if (rawVal instanceof Date) {
    return isNaN(rawVal.getTime()) ? '' : formatLocalDate(rawVal);
  }
  if (typeof rawVal === 'object') {
    if (rawVal.richText && Array.isArray(rawVal.richText)) {
      return rawVal.richText.map((part) => part.text || '').join('').trim();
    }
    if (rawVal.text !== undefined) {
      return String(rawVal.text).trim();
    }
    if (rawVal.result !== undefined) {
      return extractCellValue(rawVal.result);
    }
    if (rawVal.hyperlink !== undefined) {
      return String(rawVal.hyperlink).replace(/^mailto:/i, '').trim();
    }
    return '';
  }
  if (typeof rawVal === 'number') {
    return Number.isFinite(rawVal) ? String(rawVal) : '';
  }
  return String(rawVal).trim();
}

function normalizePhone(raw) {
  const str = String(raw || '').trim();
  if (!str) return { value: '', error: 'Phone number is required.' };
  // Strip spaces, dashes, parentheses, dots
  const cleaned = str.replace(/[\s().-]+/g, '');
  const digitsOnly = cleaned.replace(/\D/g, '');
  if (digitsOnly.length < 7) {
    return { value: cleaned, error: 'Phone number must contain at least 7 digits.' };
  }
  if (cleaned.length > 20) {
    return { value: cleaned, error: 'Phone number exceeds 20 characters.' };
  }
  return { value: cleaned, error: null };
}

function normalizeDate(raw) {
  if (raw === null || raw === undefined || raw === '') {
    return { value: null, error: null };
  }
  if (raw instanceof Date) {
    return isNaN(raw.getTime())
      ? { value: null, error: 'Invalid date value.' }
      : { value: formatLocalDate(raw), error: null };
  }

  const str = String(raw).trim();
  if (!str) return { value: null, error: null };

  // Excel serial date number (typically between 20000 and 80000)
  if (/^\d{5}(\.\d+)?$/.test(str)) {
    const serial = parseFloat(str);
    if (serial > 1000 && serial < 2958466) {
      const utcMs = Math.round((serial - 25569) * 86400 * 1000);
      const dt = new Date(utcMs);
      if (!isNaN(dt.getTime())) {
        return { value: dt.toISOString().slice(0, 10), error: null };
      }
    }
  }

  // ISO YYYY-MM-DD (or YYYY/MM/DD, or ISO timestamp prefix)
  const isoMatch = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    const year = parseInt(y, 10);
    const month = parseInt(m, 10);
    const day = parseInt(d, 10);
    const dt = new Date(year, month - 1, day);
    if (dt.getFullYear() === year && dt.getMonth() === month - 1 && dt.getDate() === day) {
      return { value: formatLocalDate(dt), error: null };
    }
    return { value: null, error: `Invalid date "${str}".` };
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmyMatch) {
    const first = parseInt(dmyMatch[1], 10);
    const second = parseInt(dmyMatch[2], 10);
    const year = parseInt(dmyMatch[3], 10);
    // Treat as DD/MM/YYYY unless second > 12 (then MM/DD/YYYY)
    const day = second > 12 ? second : first;
    const month = second > 12 ? first : second;
    const dt = new Date(year, month - 1, day);
    if (dt.getFullYear() === year && dt.getMonth() === month - 1 && dt.getDate() === day) {
      return { value: formatLocalDate(dt), error: null };
    }
    return { value: null, error: `Invalid date "${str}".` };
  }

  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    return { value: formatLocalDate(parsed), error: null };
  }

  return { value: null, error: `Unrecognized date "${str}". Use YYYY-MM-DD.` };
}

function normalizeInterval(raw) {
  const str = String(raw || '').trim().toUpperCase();
  if (!str) return null;
  if (['WEEKLY', 'WEEK', '7D', '7 DAYS', '1 WEEK'].includes(str)) return 'WEEKLY';
  if (['MONTHLY', 'MONTH', '30D', '30 DAYS', '1 MONTH'].includes(str)) return 'MONTHLY';
  if (['YEARLY', 'YEAR', 'ANNUAL', 'ANNUALLY', '365D', '1 YEAR', '12 MONTHS'].includes(str)) return 'YEARLY';
  return VALID_INTERVALS.includes(str) ? str : null;
}

function resolveServiceAndPlan({ serviceInput, planInput, intervalInput, priceInput, catalog, defaults }) {
  const svcText = String(serviceInput || '').trim();
  const planText = String(planInput || '').trim();
  const normalizedIntervalInput = normalizeInterval(intervalInput);

  let matchedService = null;
  let matchedPlan = null;

  const findServiceByText = (text) => {
    if (!text) return null;
    const lower = text.toLowerCase();
    return (
      catalog.services.find((s) => (s.id || '').toLowerCase() === lower) ||
      catalog.services.find((s) => (s.shortTitle || '').toLowerCase() === lower) ||
      catalog.services.find((s) => (s.title || '').toLowerCase() === lower) ||
      catalog.services.find(
        (s) =>
          (s.shortTitle && s.shortTitle.toLowerCase().includes(lower)) ||
          (s.title && s.title.toLowerCase().includes(lower))
      ) ||
      null
    );
  };

  if (svcText) {
    matchedService = findServiceByText(svcText);
  } else if (defaults.defaultServiceId) {
    matchedService = findServiceByText(defaults.defaultServiceId);
  }

  const findPlanInService = (serviceId, text) => {
    const plans = catalog.subscriptions[serviceId] || [];
    if (!text) return null;
    const lower = text.toLowerCase();
    return (
      plans.find((p) => (p.id || '').toLowerCase() === lower) ||
      plans.find((p) => (p.title || '').toLowerCase() === lower) ||
      plans.find((p) => p.title && p.title.toLowerCase().includes(lower)) ||
      null
    );
  };

  if (planText) {
    if (matchedService) {
      matchedPlan = findPlanInService(matchedService.id, planText);
    }
    if (!matchedPlan) {
      // Search across all services in case only Plan was provided
      for (const svc of catalog.services) {
        const candidate = findPlanInService(svc.id, planText);
        if (candidate) {
          matchedPlan = candidate;
          if (!matchedService) matchedService = svc;
          break;
        }
      }
    }
  }

  if (!matchedPlan && matchedService && defaults.defaultPlanId) {
    matchedPlan = findPlanInService(matchedService.id, defaults.defaultPlanId);
  }

  if (!matchedPlan && matchedService && normalizedIntervalInput) {
    const plans = catalog.subscriptions[matchedService.id] || [];
    matchedPlan = plans.find((p) => (p.interval || '').toUpperCase() === normalizedIntervalInput) || null;
  }

  // Fallback to first plan in matchedService if attachMembership is enabled and no plan specified
  if (!matchedPlan && matchedService) {
    const plans = catalog.subscriptions[matchedService.id] || [];
    matchedPlan = plans.find((p) => p.popular) || plans[0] || null;
  }

  const serviceId = matchedService ? matchedService.id : svcText || defaults.defaultServiceId || '';
  const serviceTitle = matchedService
    ? matchedService.shortTitle || matchedService.title
    : svcText || serviceId || 'Gym Training Pass';

  const planId = matchedPlan ? matchedPlan.id : planText || defaults.defaultPlanId || '';
  const planTitle = matchedPlan ? matchedPlan.title : planText || planId || 'Standard Pass';

  const intervalType =
    normalizedIntervalInput ||
    (matchedPlan && normalizeInterval(matchedPlan.interval)) ||
    normalizeInterval(defaults.defaultInterval) ||
    'MONTHLY';

  const rawPrice = String(priceInput || '').trim();
  const price = rawPrice || (matchedPlan ? matchedPlan.salePrice || matchedPlan.basePrice || '' : '') || defaults.defaultPrice || '₹0';

  return {
    serviceId,
    serviceTitle,
    planId,
    planTitle,
    intervalType,
    price,
    matchedService: Boolean(matchedService),
    matchedPlan: Boolean(matchedPlan),
  };
}

function suggestMapping(headers) {
  const mapping = {};
  const usedHeaders = new Set();

  for (const field of FIELD_DEFINITIONS) {
    // Exact alias pass first
    let matchedHeader = headers.find((h) => {
      if (usedHeaders.has(h)) return false;
      const norm = h.trim().toLowerCase().replace(/[_-]+/g, ' ');
      return field.aliases.includes(norm) || norm === field.key.replace(/_/g, ' ');
    });

    // Substring fallback pass
    if (!matchedHeader) {
      matchedHeader = headers.find((h) => {
        if (usedHeaders.has(h)) return false;
        const norm = h.trim().toLowerCase().replace(/[_-]+/g, ' ');
        return field.aliases.some((alias) => norm.includes(alias));
      });
    }

    if (matchedHeader) {
      mapping[field.key] = matchedHeader;
      usedHeaders.add(matchedHeader);
    } else {
      mapping[field.key] = '';
    }
  }

  return mapping;
}

function normalizeAndValidateRows({
  rows,
  mapping = {},
  defaults = {},
  catalog,
  existingUsersMap = new Map(),
  existingMembershipIdsSet = new Set(),
}) {
  const duplicateMode = defaults.duplicateMode === 'add_pass' ? 'add_pass' : 'skip';
  const createMembership = defaults.createMembership !== false;
  const defaultPassword = String(defaults.defaultPassword || 'MuscleGreed@123').trim();
  const defaultAccountStatus = VALID_ACCOUNT_STATUSES.includes((defaults.defaultAccountStatus || '').toLowerCase())
    ? defaults.defaultAccountStatus.toLowerCase()
    : 'active';
  const defaultMembershipStatus = VALID_MEMBERSHIP_STATUSES.includes((defaults.defaultMembershipStatus || '').toLowerCase())
    ? defaults.defaultMembershipStatus.toLowerCase()
    : 'active';

  const seenPhonesInFile = new Map();
  const seenMembershipIdsInFile = new Set();
  const todayStr = formatLocalDate(new Date());

  const results = [];
  const summary = {
    totalRows: 0,
    validRows: 0,
    newMembers: 0,
    addPassRows: 0,
    updatePassRows: 0,
    skippedRows: 0,
    invalidRows: 0,
  };

  for (let idx = 0; idx < rows.length; idx++) {
    const rawRow = rows[idx] || {};
    const getVal = (fieldKey) => {
      const col = mapping[fieldKey];
      if (!col) return '';
      return extractCellValue(rawRow[col]);
    };

    const name = getVal('name');
    const rawPhone = getVal('phone');
    const rawPassword = getVal('password');
    const rawAccountStatus = getVal('account_status');
    const rawService = getVal('service');
    const rawPlan = getVal('plan');
    const rawInterval = getVal('interval_type');
    const rawPrice = getVal('price');
    const rawMembershipStatus = getVal('membership_status');
    const rawStartDate = getVal('start_date');
    const rawEndDate = getVal('end_date');
    const rawMembershipId = getVal('membership_id').toUpperCase();

    // Skip completely blank trailing rows
    const hasAnyValue = [
      name,
      rawPhone,
      rawPassword,
      rawAccountStatus,
      rawService,
      rawPlan,
      rawInterval,
      rawPrice,
      rawMembershipStatus,
      rawStartDate,
      rawEndDate,
      rawMembershipId,
    ].some((v) => v !== '');

    if (!hasAnyValue) continue;

    summary.totalRows++;
    const errors = [];
    const warnings = [];

    if (!name) {
      errors.push('Full Name is required.');
    }

    const phoneRes = normalizePhone(rawPhone);
    if (phoneRes.error) {
      errors.push(phoneRes.error);
    }

    const accountStatus = rawAccountStatus ? rawAccountStatus.toLowerCase() : defaultAccountStatus;
    if (!VALID_ACCOUNT_STATUSES.includes(accountStatus)) {
      errors.push(`Invalid Account Status "${rawAccountStatus}". Use active or banned.`);
    }

    const effectivePassword = rawPassword || defaultPassword;
    const existingUser = phoneRes.value ? existingUsersMap.get(phoneRes.value) : null;
    const inFileUser = phoneRes.value ? seenPhonesInFile.get(phoneRes.value) : null;
    const isDuplicatePhoneInFile = Boolean(inFileUser);

    if (!existingUser && !inFileUser && effectivePassword.length < 6) {
      errors.push('Password must be at least 6 characters (check row or Default Password).');
    }

    if (isDuplicatePhoneInFile && duplicateMode === 'skip') {
      errors.push(`Duplicate phone "${phoneRes.value}" found in this spreadsheet.`);
    }

    const hasExplicitPassFields = Boolean(
      rawService || rawPlan || rawInterval || rawPrice || rawStartDate || rawEndDate || rawMembershipId || rawMembershipStatus
    );
    const shouldAttachPass =
      createMembership || hasExplicitPassFields || Boolean(defaults.defaultServiceId);

    let membershipData = null;

    if (shouldAttachPass) {
      const resolved = resolveServiceAndPlan({
        serviceInput: rawService,
        planInput: rawPlan,
        intervalInput: rawInterval,
        priceInput: rawPrice,
        catalog,
        defaults,
      });

      if (!resolved.serviceId) {
        errors.push('Service could not be resolved. Map a Service column or select a Default Service.');
      }
      if (!resolved.planId) {
        errors.push('Plan could not be resolved. Map a Plan column or select a Default Plan.');
      }

      if (rawInterval && !normalizeInterval(rawInterval)) {
        errors.push(`Invalid Interval "${rawInterval}". Use WEEKLY, MONTHLY, or YEARLY.`);
      }

      const membershipStatus = rawMembershipStatus
        ? rawMembershipStatus.toLowerCase()
        : defaultMembershipStatus;
      if (!VALID_MEMBERSHIP_STATUSES.includes(membershipStatus)) {
        errors.push(`Invalid Membership Status "${rawMembershipStatus}". Use active, paused, pending, or banned.`);
      }

      const startRes = normalizeDate(rawStartDate);
      if (startRes.error) errors.push(`Start Date: ${startRes.error}`);

      const endRes = normalizeDate(rawEndDate);
      if (endRes.error) errors.push(`End Date: ${endRes.error}`);

      let startDate = startRes.value;
      let endDate = endRes.value;

      if (!startDate && !endDate && membershipStatus === 'active') {
        startDate = todayStr;
        endDate = addDaysToDateStr(startDate, getDaysForInterval(resolved.intervalType));
        warnings.push('Start/End dates defaulted from today using interval.');
      } else if (startDate && !endDate) {
        endDate = addDaysToDateStr(startDate, getDaysForInterval(resolved.intervalType));
      }

      if (startDate && endDate && endDate < startDate) {
        errors.push(`End Date (${endDate}) cannot be earlier than Start Date (${startDate}).`);
      }

      if (rawMembershipId) {
        if (seenMembershipIdsInFile.has(rawMembershipId)) {
          errors.push(`Duplicate Membership ID "${rawMembershipId}" in spreadsheet.`);
        } else if (existingMembershipIdsSet.has(rawMembershipId)) {
          errors.push(`Membership ID "${rawMembershipId}" already exists in database.`);
        }
        seenMembershipIdsInFile.add(rawMembershipId);
      }

      membershipData = {
        membershipId: rawMembershipId || '',
        serviceId: resolved.serviceId,
        serviceTitle: resolved.serviceTitle,
        planId: resolved.planId,
        planTitle: resolved.planTitle,
        intervalType: resolved.intervalType,
        price: resolved.price,
        status: membershipStatus,
        startDate,
        endDate,
      };
    }

    let action = 'create_member';
    if (errors.length > 0) {
      action = 'error';
      summary.invalidRows++;
    } else if (existingUser || inFileUser) {
      if (duplicateMode === 'skip') {
        action = 'skip_existing';
        summary.skippedRows++;
        warnings.push('Phone already exists — will be skipped.');
      } else if (membershipData) {
        const existingServiceSet = existingUser ? existingUser.serviceIds : inFileUser.serviceIds;
        if (existingServiceSet && existingServiceSet.has(membershipData.serviceId)) {
          action = 'update_pass';
          summary.updatePassRows++;
          summary.validRows++;
          warnings.push(`Existing member already holds ${membershipData.serviceTitle} — pass will be updated.`);
        } else {
          action = 'add_pass';
          summary.addPassRows++;
          summary.validRows++;
          if (inFileUser && !existingUser) {
            warnings.push('Additional pass for member created earlier in this file.');
          }
        }
      } else {
        action = 'skip_existing';
        summary.skippedRows++;
        warnings.push('Existing member with no pass data — skipped.');
      }
    } else {
      action = 'create_member';
      summary.newMembers++;
      summary.validRows++;
    }

    if (errors.length === 0 && phoneRes.value) {
      if (!seenPhonesInFile.has(phoneRes.value)) {
        seenPhonesInFile.set(phoneRes.value, {
          serviceIds: new Set(existingUser?.serviceIds || []),
        });
      }
      if (membershipData?.serviceId) {
        seenPhonesInFile.get(phoneRes.value).serviceIds.add(membershipData.serviceId);
      }
    }

    results.push({
      rowNumber: idx + 2, // 1-indexed header at row 1
      action,
      errors,
      warnings,
      normalized: {
        name,
        phone: phoneRes.value,
        password: effectivePassword,
        hasCustomPassword: Boolean(rawPassword),
        accountStatus,
        membership: membershipData,
      },
    });
  }

  return { summary, rows: results };
}

async function buildFormattedWorkbook({
  columns,
  rowsData = [],
  catalog,
  includeSampleRows = true,
  defaults = {},
}) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'MuscleGreed Admin';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Members Import', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  const resolvedColumns = (Array.isArray(columns) && columns.length > 0
    ? columns
    : FIELD_DEFINITIONS.map((f) => ({ key: f.key, header: f.defaultHeader }))
  ).map((col) => {
    const def = FIELD_DEFINITIONS.find((f) => f.key === col.key) || FIELD_DEFINITIONS[0];
    return {
      key: def.key,
      header: (col.header || def.defaultHeader).trim(),
      width: def.width || 18,
      required: def.required,
      description: def.description,
      example: def.example,
    };
  });

  sheet.columns = resolvedColumns.map((c) => ({
    header: c.header,
    key: c.key,
    width: Math.max(c.width, c.header.length + 4),
  }));

  // Style Header Row
  const headerRow = sheet.getRow(1);
  headerRow.height = 28;
  headerRow.eachCell((cell, colNumber) => {
    const colDef = resolvedColumns[colNumber - 1];
    cell.font = {
      bold: true,
      size: 11,
      color: { argb: colDef?.required ? 'FFF59E0B' : 'FFFFFFFF' },
    };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF18181B' },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
    cell.border = {
      bottom: { style: 'medium', color: { argb: 'FFF59E0B' } },
      right: { style: 'thin', color: { argb: 'FF3F3F46' } },
    };
    if (colDef?.description) {
      cell.note = colDef.description;
    }
  });

  // Format specific columns (Phone as Text so Excel doesn't mangle numbers, dates as YYYY-MM-DD)
  resolvedColumns.forEach((colDef, index) => {
    const col = sheet.getColumn(index + 1);
    if (colDef.key === 'phone' || colDef.key === 'password' || colDef.key === 'membership_id') {
      col.numFmt = '@';
    } else if (colDef.key === 'start_date' || colDef.key === 'end_date') {
      col.numFmt = 'yyyy-mm-dd';
    }
  });

  // Populate rows (either formatted normalized data OR sample rows)
  const firstSvc = catalog.services.find((s) => s.id === defaults.defaultServiceId) || catalog.services[0];
  const firstPlans = firstSvc ? catalog.subscriptions[firstSvc.id] || [] : [];
  const firstPlan =
    firstPlans.find((p) => p.id === defaults.defaultPlanId) ||
    firstPlans.find((p) => p.popular) ||
    firstPlans[0];

  const todayStr = formatLocalDate(new Date());
  const defaultInterval = normalizeInterval(defaults.defaultInterval) || firstPlan?.interval || 'MONTHLY';
  const defaultEndStr = addDaysToDateStr(todayStr, getDaysForInterval(defaultInterval));

  let rowsToWrite = rowsData;
  if (rowsToWrite.length === 0 && includeSampleRows) {
    rowsToWrite = [
      {
        name: 'Rahul Sharma',
        phone: '9876543210',
        password: defaults.defaultPassword || 'Muscle@123',
        account_status: defaults.defaultAccountStatus || 'active',
        service: firstSvc?.id || 'muscle-training',
        plan: firstPlan?.id || 'mt-monthly',
        interval_type: defaultInterval,
        price: firstPlan?.salePrice || firstPlan?.basePrice || '₹2,500',
        membership_status: defaults.defaultMembershipStatus || 'active',
        start_date: todayStr,
        end_date: defaultEndStr,
        membership_id: '',
      },
      {
        name: 'Priya Verma',
        phone: '9123456789',
        password: defaults.defaultPassword || 'Muscle@123',
        account_status: 'active',
        service: catalog.services[1]?.id || firstSvc?.id || 'muscle-training',
        plan: (catalog.subscriptions[catalog.services[1]?.id]?.[0]?.id) || firstPlan?.id || 'mt-monthly',
        interval_type: 'MONTHLY',
        price: (catalog.subscriptions[catalog.services[1]?.id]?.[0]?.salePrice) || '₹2,000',
        membership_status: 'active',
        start_date: todayStr,
        end_date: addDaysToDateStr(todayStr, 30),
        membership_id: '',
      },
    ];
  }

  for (const r of rowsToWrite) {
    const rowValues = {};
    for (const colDef of resolvedColumns) {
      rowValues[colDef.key] = r[colDef.key] !== undefined && r[colDef.key] !== null ? String(r[colDef.key]) : '';
    }
    const addedRow = sheet.addRow(rowValues);
    addedRow.eachCell((cell) => {
      cell.alignment = { vertical: 'middle', horizontal: 'left' };
      cell.border = {
        bottom: { style: 'thin', color: { argb: 'FFE4E4E7' } },
      };
    });
  }

  // Add Excel Data Validations on rows 2..500
  const maxValidationRow = Math.max(500, rowsToWrite.length + 50);
  const serviceIdsList = catalog.services.map((s) => s.id).filter(Boolean).join(',');

  resolvedColumns.forEach((colDef, index) => {
    const colLetter = sheet.getColumn(index + 1).letter;
    let formulae = null;

    if (colDef.key === 'account_status') {
      formulae = [`"${VALID_ACCOUNT_STATUSES.join(',')}"`];
    } else if (colDef.key === 'membership_status') {
      formulae = [`"${VALID_MEMBERSHIP_STATUSES.join(',')}"`];
    } else if (colDef.key === 'interval_type') {
      formulae = [`"${VALID_INTERVALS.join(',')}"`];
    } else if (colDef.key === 'service' && serviceIdsList && serviceIdsList.length < 240) {
      formulae = [`"${serviceIdsList}"`];
    }

    if (formulae) {
      for (let rowIdx = 2; rowIdx <= maxValidationRow; rowIdx++) {
        sheet.getCell(`${colLetter}${rowIdx}`).dataValidation = {
          type: 'list',
          allowBlank: true,
          formulae,
          showErrorMessage: false,
        };
      }
    }
  });

  // AutoFilter
  if (resolvedColumns.length > 0) {
    const lastColLetter = sheet.getColumn(resolvedColumns.length).letter;
    sheet.autoFilter = `A1:${lastColLetter}1`;
  }

  // Sheet 2: Services & Plans Guide
  const guideSheet = workbook.addWorksheet('Services & Plans Guide', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  guideSheet.columns = [
    { header: 'Service ID', key: 'serviceId', width: 22 },
    { header: 'Service Title', key: 'serviceTitle', width: 34 },
    { header: 'Plan ID', key: 'planId', width: 20 },
    { header: 'Plan Title', key: 'planTitle', width: 28 },
    { header: 'Interval', key: 'interval', width: 14 },
    { header: 'Price', key: 'price', width: 14 },
  ];

  const guideHeader = guideSheet.getRow(1);
  guideHeader.height = 24;
  guideHeader.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFF59E0B' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF18181B' } };
  });

  for (const svc of catalog.services) {
    const plans = catalog.subscriptions[svc.id] || [];
    if (plans.length === 0) {
      guideSheet.addRow({
        serviceId: svc.id,
        serviceTitle: svc.shortTitle || svc.title,
        planId: '',
        planTitle: '',
        interval: '',
        price: '',
      });
    } else {
      for (const p of plans) {
        guideSheet.addRow({
          serviceId: svc.id,
          serviceTitle: svc.shortTitle || svc.title,
          planId: p.id,
          planTitle: p.title,
          interval: (p.interval || 'MONTHLY').toUpperCase(),
          price: p.salePrice || p.basePrice || '',
        });
      }
    }
  }

  return workbook;
}

async function generateUniqueMembershipId(conn) {
  let isUnique = false;
  let membershipId = '';
  while (!isUnique) {
    const randomDigits = Math.floor(10000 + Math.random() * 90000);
    membershipId = `MG-${randomDigits}`;
    const [rows] = await conn.query('SELECT id FROM memberships WHERE membership_id = ?', [membershipId]);
    if (rows.length === 0) {
      isUnique = true;
    }
  }
  return membershipId;
}

async function loadExistingRecordsMap() {
  const [userRows] = await pool.query('SELECT id, phone, name, status FROM users');
  const [memRows] = await pool.query('SELECT membership_id, user_id, service_id FROM memberships');

  const existingMembershipIdsSet = new Set();
  const userServicesMap = new Map();

  for (const m of memRows) {
    existingMembershipIdsSet.add(String(m.membership_id).toUpperCase());
    if (!userServicesMap.has(m.user_id)) {
      userServicesMap.set(m.user_id, new Set());
    }
    userServicesMap.get(m.user_id).add(m.service_id);
  }

  const existingUsersMap = new Map();
  for (const u of userRows) {
    existingUsersMap.set(u.phone, {
      ...u,
      serviceIds: userServicesMap.get(u.id) || new Set(),
    });
  }

  return { existingUsersMap, existingMembershipIdsSet };
}

// 1. GET Import Schema & Catalog
async function getImportSchema(req, res) {
  try {
    const catalog = await loadCatalog();
    return res.status(200).json({
      success: true,
      data: {
        fields: FIELD_DEFINITIONS,
        catalog,
        validAccountStatuses: VALID_ACCOUNT_STATUSES,
        validMembershipStatuses: VALID_MEMBERSHIP_STATUSES,
        validIntervals: VALID_INTERVALS,
      },
    });
  } catch (error) {
    console.error('Error in getImportSchema:', error);
    return res.status(500).json({ success: false, message: 'Failed to load member import schema.' });
  }
}

// 2. POST Download Custom Formatted .xlsx Template
async function downloadImportTemplate(req, res) {
  try {
    const { columns, includeSampleRows = true, defaults = {} } = req.body || {};
    const catalog = await loadCatalog();
    const workbook = await buildFormattedWorkbook({
      columns,
      rowsData: [],
      catalog,
      includeSampleRows: Boolean(includeSampleRows),
      defaults,
    });

    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="MuscleGreed_Members_Template.xlsx"');
    return res.send(Buffer.from(buffer));
  } catch (error) {
    console.error('Error generating XLSX template:', error);
    return res.status(500).json({ success: false, message: 'Failed to generate XLSX template.' });
  }
}

// 3. POST Inspect Uploaded .xlsx or .csv File
async function inspectImportFile(req, res) {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Please upload an .xlsx or .csv file.' });
    }

    const fileName = req.file.originalname || 'upload.xlsx';
    const lowerName = fileName.toLowerCase();
    const requestedSheet = req.body?.sheetName;

    if (lowerName.endsWith('.xls') && !lowerName.endsWith('.xlsx')) {
      return res.status(400).json({
        success: false,
        message: 'Legacy .xls binary format is not supported. Please save your spreadsheet as .xlsx or .csv.',
      });
    }

    const workbook = new ExcelJS.Workbook();
    if (lowerName.endsWith('.csv')) {
      const stream = Readable.from(req.file.buffer);
      await workbook.csv.read(stream);
    } else {
      await workbook.xlsx.load(req.file.buffer);
    }

    const sheets = workbook.worksheets
      .filter((ws) => ws.actualRowCount > 0)
      .map((ws) => ({
        name: ws.name,
        rowCount: Math.max(0, ws.actualRowCount - 1),
      }));

    if (sheets.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'The uploaded spreadsheet has no populated rows.',
      });
    }

    const activeWs =
      (requestedSheet && workbook.getWorksheet(requestedSheet)) ||
      workbook.getWorksheet(sheets[0].name);

    const headerRow = activeWs.getRow(1);
    const colIndexToHeader = {};
    const headers = [];
    const seenHeaderCount = {};

    headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      let headerText = extractCellValue(cell.value);
      if (!headerText) headerText = `Column ${colNumber}`;
      if (seenHeaderCount[headerText]) {
        seenHeaderCount[headerText] += 1;
        headerText = `${headerText} (${seenHeaderCount[headerText]})`;
      } else {
        seenHeaderCount[headerText] = 1;
      }
      colIndexToHeader[colNumber] = headerText;
      headers.push(headerText);
    });

    if (headers.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Row 1 must contain column headers.',
      });
    }

    const rows = [];
    activeWs.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber === 1) return;
      const rowObj = {};
      let nonEmpty = false;
      for (const [colIdxStr, headerName] of Object.entries(colIndexToHeader)) {
        const val = extractCellValue(row.getCell(parseInt(colIdxStr, 10)).value);
        rowObj[headerName] = val;
        if (val !== '') nonEmpty = true;
      }
      if (nonEmpty) {
        rows.push(rowObj);
      }
    });

    return res.status(200).json({
      success: true,
      data: {
        fileName,
        sheets,
        activeSheet: activeWs.name,
        headers,
        rows,
        totalRows: rows.length,
        suggestedMapping: suggestMapping(headers),
      },
    });
  } catch (error) {
    console.error('Error inspecting import file:', error);
    return res.status(400).json({
      success: false,
      message: 'Could not read spreadsheet. Make sure it is a valid .xlsx or .csv file.',
    });
  }
}

// 4. POST Preview & Validate Mapped Rows
async function previewImportMembers(req, res) {
  try {
    const { rows, mapping = {}, defaults = {} } = req.body || {};
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ success: false, message: 'No spreadsheet rows provided to preview.' });
    }

    const [catalog, existingRecords] = await Promise.all([loadCatalog(), loadExistingRecordsMap()]);
    const result = normalizeAndValidateRows({
      rows,
      mapping,
      defaults,
      catalog,
      existingUsersMap: existingRecords.existingUsersMap,
      existingMembershipIdsSet: existingRecords.existingMembershipIdsSet,
    });

    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    console.error('Error previewing member import:', error);
    return res.status(500).json({ success: false, message: 'Failed to validate import rows.' });
  }
}

// 5. POST Format Uploaded Data into Clean Standardized .xlsx
async function formatImportXlsx(req, res) {
  try {
    const { rows, mapping = {}, defaults = {}, columns } = req.body || {};
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ success: false, message: 'No rows provided to format.' });
    }

    const catalog = await loadCatalog();
    const { rows: normalizedRows } = normalizeAndValidateRows({
      rows,
      mapping,
      defaults,
      catalog,
    });

    const formattedRows = normalizedRows.map((item) => {
      const n = item.normalized;
      const m = n.membership;
      return {
        name: n.name,
        phone: n.phone,
        password: n.password,
        account_status: n.accountStatus,
        service: m?.serviceId || '',
        plan: m?.planId || '',
        interval_type: m?.intervalType || '',
        price: m?.price || '',
        membership_status: m?.status || '',
        start_date: m?.startDate || '',
        end_date: m?.endDate || '',
        membership_id: m?.membershipId || '',
      };
    });

    const workbook = await buildFormattedWorkbook({
      columns,
      rowsData: formattedRows,
      catalog,
      includeSampleRows: false,
      defaults,
    });

    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="MuscleGreed_Formatted_Members.xlsx"');
    return res.send(Buffer.from(buffer));
  } catch (error) {
    console.error('Error formatting XLSX:', error);
    return res.status(500).json({ success: false, message: 'Failed to format XLSX workbook.' });
  }
}

// 6. POST Execute Member Import
async function executeImportMembers(req, res) {
  try {
    const { rows, mapping = {}, defaults = {} } = req.body || {};
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ success: false, message: 'No rows provided to import.' });
    }

    const [catalog, existingRecords] = await Promise.all([loadCatalog(), loadExistingRecordsMap()]);
    const validation = normalizeAndValidateRows({
      rows,
      mapping,
      defaults,
      catalog,
      existingUsersMap: existingRecords.existingUsersMap,
      existingMembershipIdsSet: existingRecords.existingMembershipIdsSet,
    });

    const actionableRows = validation.rows.filter(
      (r) => r.action === 'create_member' || r.action === 'add_pass' || r.action === 'update_pass'
    );

    if (actionableRows.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No valid rows available to import. Please review validation errors.',
        data: validation,
      });
    }

    // Pre-hash default password once so bulk imports stay fast
    const defaultPassword = String(defaults.defaultPassword || 'MuscleGreed@123').trim();
    const defaultPasswordHash = defaultPassword.length >= 6 ? await bcrypt.hash(defaultPassword, 10) : null;
    const passwordHashCache = new Map();
    if (defaultPasswordHash) {
      passwordHashCache.set(defaultPassword, defaultPasswordHash);
    }

    let importedUsers = 0;
    let addedPasses = 0;
    let updatedPasses = 0;
    let failedRows = 0;
    const rowErrors = [];

    const conn = await pool.getConnection();
    try {
      for (const item of actionableRows) {
        const { normalized, rowNumber } = item;
        await conn.beginTransaction();
        try {
          let userId = null;

          const [existingUsers] = await conn.query(
            'SELECT id, name FROM users WHERE phone = ? LIMIT 1',
            [normalized.phone]
          );

          if (existingUsers.length > 0) {
            userId = existingUsers[0].id;
          } else {
            let hashedPassword = passwordHashCache.get(normalized.password);
            if (!hashedPassword) {
              hashedPassword = await bcrypt.hash(normalized.password, 10);
              passwordHashCache.set(normalized.password, hashedPassword);
            }

            const [userInsert] = await conn.query(
              'INSERT INTO users (name, phone, password, status) VALUES (?, ?, ?, ?)',
              [normalized.name, normalized.phone, hashedPassword, normalized.accountStatus]
            );
            userId = userInsert.insertId;
            importedUsers++;
          }

          if (normalized.membership) {
            const m = normalized.membership;
            const [existingServicePasses] = await conn.query(
              'SELECT id, membership_id FROM memberships WHERE user_id = ? AND service_id = ? ORDER BY id ASC LIMIT 1',
              [userId, m.serviceId]
            );

            if (existingServicePasses.length > 0) {
              await conn.query(
                `UPDATE memberships
                 SET service_title = ?, plan_id = ?, plan_title = ?, interval_type = ?, price = ?, status = ?, start_date = ?, end_date = ?
                 WHERE id = ?`,
                [
                  m.serviceTitle,
                  m.planId,
                  m.planTitle,
                  m.intervalType,
                  m.price,
                  m.status,
                  m.startDate,
                  m.endDate,
                  existingServicePasses[0].id,
                ]
              );
              updatedPasses++;
            } else {
              const finalMembershipId = m.membershipId || (await generateUniqueMembershipId(conn));
              await conn.query(
                `INSERT INTO memberships (
                  membership_id, user_id, service_id, service_title, plan_id, plan_title, interval_type, price, status, start_date, end_date
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                  finalMembershipId,
                  userId,
                  m.serviceId,
                  m.serviceTitle,
                  m.planId,
                  m.planTitle,
                  m.intervalType,
                  m.price,
                  m.status,
                  m.startDate,
                  m.endDate,
                ]
              );
              addedPasses++;
            }
          }

          await conn.commit();
        } catch (rowErr) {
          await conn.rollback();
          failedRows++;
          rowErrors.push({
            rowNumber,
            phone: normalized.phone,
            message: rowErr.message || 'Database insert failed.',
          });
        }
      }
    } finally {
      conn.release();
    }

    return res.status(200).json({
      success: true,
      message: `Import complete: ${importedUsers} new member(s), ${addedPasses} pass(es) added, ${updatedPasses} pass(es) updated.`,
      data: {
        importedUsers,
        addedPasses,
        updatedPasses,
        skippedRows: validation.summary.skippedRows,
        invalidRows: validation.summary.invalidRows,
        failedRows,
        rowErrors,
      },
    });
  } catch (error) {
    console.error('Error executing member import:', error);
    return res.status(500).json({ success: false, message: 'Failed to import members.' });
  }
}

module.exports = {
  getImportSchema,
  downloadImportTemplate,
  inspectImportFile,
  previewImportMembers,
  formatImportXlsx,
  executeImportMembers,
};
