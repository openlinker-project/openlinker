import {
  missingPermissionErrorText,
  parseMissingPermissionErrorText,
  buildPermissionReport,
  isPermissionReportClean,
  selectRequiredPermissions,
  type RequiredPermission,
} from '../connection-permission.types';
import { withPermissionReport } from '../connection-test.types';

const REQUIRED: RequiredPermission[] = [
  { code: 'orders', label: 'Zamówienia', access: 'read', capabilities: ['OrderSource'] },
  { code: 'payments', label: 'Płatności', access: 'read', capabilities: ['OrderSource'] },
  { code: 'products', label: 'Produkty', access: 'read', capabilities: ['ProductMaster'] },
  { code: 'all_orders', label: 'Wszystkie zamówienia', access: 'read', capabilities: ['OrderSource'], optional: true },
  { code: 'config', label: 'Konfiguracja', access: 'read', capabilities: [] },
];

describe('selectRequiredPermissions', () => {
  it('should keep only permissions of enabled capabilities plus the always-needed ones when capabilities are enabled', () => {
    const codes = selectRequiredPermissions(REQUIRED, ['ProductMaster']).map((p) => p.code);
    expect(codes).toEqual(['products', 'config']);
  });

  it('should keep every permission when the connection records no enabled capabilities', () => {
    expect(selectRequiredPermissions(REQUIRED, undefined)).toHaveLength(REQUIRED.length);
    expect(selectRequiredPermissions(REQUIRED, [])).toHaveLength(REQUIRED.length);
  });
});

describe('buildPermissionReport', () => {
  it('should name every missing permission at once when several are withheld', () => {
    const granted = new Set(['orders', 'config']);
    const report = buildPermissionReport(REQUIRED, ['OrderSource'], (p) => granted.has(p.code));
    expect(report.missing.map((m) => m.code)).toEqual(['payments']);
    expect(report.optional.map((m) => m.code)).toEqual(['all_orders']);
    expect(report.missing[0]).toEqual({ code: 'payments', label: 'Płatności', access: 'read', capability: 'OrderSource' });
  });

  it('should never ask about a permission of a disabled capability when it does not apply', () => {
    const asked: string[] = [];
    buildPermissionReport(REQUIRED, ['ProductMaster'], (p) => {
      asked.push(p.code);
      return true;
    });
    expect(asked).toEqual(['products', 'config']);
  });

  it('should report capability-scoped permissions as optional when the connection records no capabilities', () => {
    for (const enabled of [undefined, []]) {
      const report = buildPermissionReport(REQUIRED, enabled, () => false);
      expect(report.missing.map((m) => m.code)).toEqual(['config']);
      expect(report.optional.map((m) => m.code)).toEqual(['orders', 'payments', 'products', 'all_orders']);
    }
  });

  it('should carry the unchecked list through when the platform cannot check something', () => {
    const report = buildPermissionReport(REQUIRED, ['OrderSource'], () => true, [{ kind: 'write-access' }]);
    expect(report.unchecked).toEqual([{ kind: 'write-access' }]);
    expect(isPermissionReportClean(report)).toBe(true);
  });
});

describe('withPermissionReport', () => {
  const passed = { success: true, status: 200, message: 'OK', latencyMs: 12, outcome: 'ok' as const };

  it('should fail with missing-permissions and name each one when something is missing', () => {
    const result = withPermissionReport(passed, {
      missing: [{ code: 'payments', label: 'Płatności', access: 'read' }],
      optional: [],
      unchecked: [],
    });
    expect(result.success).toBe(false);
    expect(result.outcome).toBe('missing-permissions');
    expect(result.message).toContain('payments (read)');
    expect(result.permissions?.missing).toHaveLength(1);
  });

  it('should stay a pass and keep optional and unchecked findings when nothing required is missing', () => {
    const report = { missing: [], optional: [{ code: 'x', label: 'X', access: 'read' as const }], unchecked: [{ kind: 'account-balance' as const }] };
    const result = withPermissionReport(passed, report);
    expect(result.success).toBe(true);
    expect(result.outcome).toBe('ok');
    expect(result.permissions).toEqual(report);
  });
});

describe('missingPermissionErrorText', () => {
  it('should round-trip the label and code when a runtime error names a withheld permission', () => {
    const text = missingPermissionErrorText({ label: 'Płatności', code: 'payments' }, 'Shoper API returned HTTP 403');
    expect(text).toBe('Missing permission: Płatności (payments). Shoper API returned HTTP 403');
    expect(parseMissingPermissionErrorText(`job failed: ${text}`)).toEqual({ label: 'Płatności', code: 'payments' });
  });

  it('should return null when the message names no permission', () => {
    expect(parseMissingPermissionErrorText('HTTP 403 forbidden')).toBeNull();
  });
});
