// Aparência (US-3.18): valores do banco/sync validados antes de virar cor ou ícone
import { FOLDER_COLORS, safeColor, safeFolderIcon } from '../utils/appearance';
import { System } from '../native';

describe('Aparência', () => {
  it('cor e ícone de pasta só de valores conhecidos', () => {
    expect(safeColor('#2563EB')).toBe('#2563EB');
    expect(safeColor('red; background:url(x)')).toBe(FOLDER_COLORS[0]);
    expect(safeColor(undefined)).toBe(FOLDER_COLORS[0]);
    expect(safeFolderIcon('briefcase')).toBe('briefcase');
    expect(safeFolderIcon('../../x')).toBe('folder');
  });

  it('ícone do launcher sem nativo devolve o padrão', async () => {
    expect(await System.getLauncherIcon()).toBe('Teal');
    expect(await System.setLauncherIcon('Night')).toBe('Night');
  });
});

describe('Ocultar da busca geral (M-06)', () => {
  it('some da busca geral e aparece filtrando pela pasta', () => {
    const { SearchService } = require('../services/SearchService');
    const { newCredential, newFolder } = require('../services/Repository');
    const f = { ...newFolder('Secreta'), policy: { requireReauth: false, minStrength: null, maxAgeDays: null, blockAutofill: false, blockExport: false, hideFromSearch: true, clipboardSeconds: null } };
    const a = newCredential({ title: 'Banco oculto', folderId: f.id });
    const b = newCredential({ title: 'Banco aberto' });
    expect(SearchService.search([a, b], 'banco', {}, [f]).map((c: any) => c.title)).toEqual(['Banco aberto']);
    expect(SearchService.search([a, b], 'banco', { folderIds: [f.id] }, [f]).map((c: any) => c.title)).toContain('Banco oculto');
    expect(SearchService.search([a, b], '', {}, [f])).toHaveLength(2);
  });
});
