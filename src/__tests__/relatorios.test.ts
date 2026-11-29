// Relatórios de segurança e PDF (US-3.07): números do PDF iguais aos da tela, retrato semanal sem senhas
import { NativeModules } from 'react-native';
import { computeSnapshot, isoWeek, monthlyEvolution, pdfText, ReportService } from '../services/ReportService';
import { newCredential, newFolder, Repo } from '../services/Repository';
import { AnalysisService } from '../services/AnalysisService';
import { Vault } from '../services/VaultService';
import { vaultDb } from '../db/Database';

jest.setTimeout(120000);
const DAY = 86400000;

describe('Métricas e retratos', () => {
  it('semana ISO', () => {
    expect(isoWeek(new Date(2026, 10, 26))).toBe('2026-W48');
    expect(isoWeek(new Date(2027, 0, 1))).toBe('2026-W53');
  });

  it('conta fracas, reutilizadas, vazadas, adicionadas e as que precisam trocar', () => {
    const now = Date.parse('2026-11-26T12:00:00Z');
    const a = newCredential({ title: 'a', password: '123456', createdAt: new Date(now - DAY).toISOString() });
    const b = newCredential({ title: 'b', password: 'Repetida#Forte2026x', createdAt: new Date(now - 30 * DAY).toISOString() });
    const c = newCredential({ title: 'c', password: 'Repetida#Forte2026x', createdAt: new Date(now - 30 * DAY).toISOString() });
    const d = newCredential({ title: 'd', password: 'Unica#Forte!2026zz', createdAt: new Date(now - 30 * DAY).toISOString() });
    const s = computeSnapshot([a, b, c, d], [], new Set([d.id]), now);
    expect(s).toMatchObject({ total: 4, weak: 1, reused: 2, breached: 1, added: 1, needChange: 4 });
    expect(s.score).toBe(AnalysisService.report([a, b, c, d]).score);
    expect(JSON.stringify(s)).not.toContain('Repetida#Forte2026x');
  });

  it('evolução mensal usa o último retrato de cada mês', () => {
    const mk = (at: string, score: number) => ({ week: 'x', at, score, total: 1, weak: 0, reused: 0, breached: 0, old: 0, added: 0, needChange: 0, distribution: {} as any });
    expect(monthlyEvolution([mk('2026-10-01', 50), mk('2026-10-28', 60), mk('2026-11-05', 70)])).toEqual([
      { month: '2026-10', score: 60, weak: 0, total: 1 },
      { month: '2026-11', score: 70, weak: 0, total: 1 },
    ]);
  });

  it('texto para o PDF sem controles e limitado', () => {
    expect(pdfText('a\nb\u0000c')).toBe('a b c');
    expect(pdfText('x'.repeat(500), 10)).toHaveLength(10);
  });
});

describe('Documentos do PDF', () => {
  beforeAll(async () => {
    await Vault.createVault({ masterPassword: 'Cofre#Seguro2026' });
    await Repo.saveCredential(newCredential({ title: 'Banco', password: 'Senha#Forte2026!', username: 'eu' }));
  });

  it('o relatório tem os mesmos números da tela e grava o retrato semanal', async () => {
    const doc = await ReportService.securityDoc();
    const snap = (await ReportService.snapshots()).slice(-1)[0];
    expect(doc.sections[0].lines!.join('\n')).toContain(`Pontuação de segurança: ${snap.score}/100`);
    expect(doc.sections[1].bars!.reduce((n, b) => n + b.value, 0)).toBe(snap.total);
    expect(JSON.stringify(doc)).not.toContain('Senha#Forte2026!');
    expect(await vaultDb.getKv('reports:snapshots')).not.toContain('Senha#Forte2026!');
  });

  it('PDF de pasta: senhas só com proteção; pasta que proíbe exportar é recusada', async () => {
    const f = newFolder('Trabalho');
    await Repo.saveFolder(f);
    await Repo.saveCredential(newCredential({ title: 'VPN', password: 'Vpn#Segura2026', folderId: f.id }));
    expect((await ReportService.folderDoc(f.id, false)).sections[0].lines!.join()).not.toContain('Vpn#Segura2026');
    expect((await ReportService.folderDoc(f.id, true)).sections[0].lines!.join()).toContain('Vpn#Segura2026');
    await expect(ReportService.folderPdf(f.id, true, null)).rejects.toThrow('Defina uma senha');
    await Repo.saveFolder({ ...f, policy: { requireReauth: false, minStrength: null, maxAgeDays: null, blockAutofill: false, blockExport: true, clipboardSeconds: null } });
    await expect(ReportService.folderDoc(f.id, false)).rejects.toThrow('não permite exportar');
  });

  it('render chama o nativo com a senha e valida o tamanho mínimo', async () => {
    const create = jest.fn(async () => 'JVBERi0=');
    (NativeModules as any).CustodiaPdf = { create };
    await expect(ReportService.render({ title: 't', sections: [] }, 'segredo1', 'x')).rejects.toThrow('12 caracteres');
    const f = await ReportService.render({ title: 't', sections: [] }, 'segredo-longo-1', 'relatório/../x');
    expect(f).toMatchObject({ mime: 'application/pdf', base64: 'JVBERi0=' });
    expect(f.name).toMatch(/^[\w.-]+\.pdf$/);
    expect(create).toHaveBeenCalledWith(expect.any(String), 'segredo-longo-1');
    delete (NativeModules as any).CustodiaPdf;
  });
});
