// Relatórios de segurança (US-3.07): semana atual, evolução mensal e PDF (relatório, pasta e auditoria)
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, Card, Chip, ChipRow, Input, KeyValue, Screen, Section, Sheet, ToggleRow } from '../../components/ui';
import { HBarChart } from '../../components/widgets';
import { Colors, Type } from '../../theme';
import { useVaultData } from '../../context/AppState';
import { monthlyEvolution, MIN_PDF_PASSWORD, ReportService, WeeklySnapshot } from '../../services/ReportService';
import { ExportService } from '../../services/ExportService';
import { Repo } from '../../services/Repository';
import { useReauth } from '../../components/ReauthPrompt';
import { toast } from '../../services/events';
import { Folder } from '../../types/models';

export default function ReportsScreen({ navigation }: any) {
  const [data, reload] = useVaultData(
    async () => {
      const current = await ReportService.recordWeekly();
      return { current, list: await ReportService.snapshots(), folders: await Repo.folders() };
    },
    { current: null as WeeklySnapshot | null, list: [] as WeeklySnapshot[], folders: [] as Folder[] },
  );
  const [pdf, setPdf] = useState<'folder' | 'security' | null>(null);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [withPasswords, setWithPasswords] = useState(false);
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const reauth = useReauth();
  const s = data.current;
  const evo = monthlyEvolution(data.list).slice(-6);

  const exportPdf = async () => {
    if (!(await reauth.ensure())) return;
    setBusy(true);
    try {
      const file = pdf === 'folder' ? await ReportService.folderPdf(folderId, withPasswords, pw || null) : await ReportService.securityPdf(pw || null);
      if (await ExportService.saveBinary(file)) toast('PDF salvo', 'success');
      setPdf(null);
      setPw('');
      reload();
    } catch (e: any) {
      toast(e?.message || 'Não foi possível gerar o PDF.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title="Relatórios de segurança" onBack={() => navigation.goBack()}>
      {s ? (
        <>
          <Section title={`Esta semana (${s.week})`}>
            <Card>
              <KeyValue label="Pontuação" value={`${s.score}/100`} />
              <KeyValue label="Senhas adicionadas" value={String(s.added)} />
              <KeyValue label="Precisam ser trocadas" value={String(s.needChange)} />
              <Text style={Type.caption}>
                Fracas {s.weak} • reutilizadas {s.reused} • vazadas {s.breached} • antigas ou vencidas {s.old}
              </Text>
            </Card>
          </Section>
          <Section title="Fracas e fortes">
            <Card>
              <HBarChart
                data={[
                  { label: 'Críticas', value: s.distribution.critical, color: Colors.danger },
                  { label: 'Fracas', value: s.distribution.weak, color: Colors.warning },
                  { label: 'Médias', value: s.distribution.medium, color: '#CA8A04' },
                  { label: 'Fortes', value: s.distribution.strong, color: Colors.success },
                  { label: 'Muito fortes', value: s.distribution.very_strong, color: Colors.primary },
                ]}
              />
            </Card>
          </Section>
          <Section title="Evolução mensal">
            <Card>
              {evo.length < 2 ? <Text style={Type.small}>A evolução aparece depois de pelo menos dois meses de uso.</Text> : null}
              <HBarChart data={evo.map(e => ({ label: e.month, value: e.score, color: Colors.primary }))} />
            </Card>
          </Section>
        </>
      ) : null}

      <Section title="Exportar em PDF">
        <View style={styles.gap}>
          <Button title="Relatório de segurança" icon="bar-chart-2" variant="outline" onPress={() => setPdf('security')} />
          <Button title="Credenciais de uma pasta" icon="folder" variant="outline" onPress={() => setPdf('folder')} />
          <Button title="Registro de auditoria (30 dias)" icon="list" variant="outline" onPress={() => navigation.navigate('Audit')} />
        </View>
      </Section>

      <Sheet visible={!!pdf} onClose={() => setPdf(null)} title={pdf === 'folder' ? 'PDF de uma pasta' : 'PDF do relatório'}>
        <View style={styles.gap}>
          {pdf === 'folder' ? (
            <>
              <ChipRow>
                <Chip label="Sem pasta" active={folderId === null} onPress={() => setFolderId(null)} />
                {data.folders.map(f => (
                  <Chip key={f.id} label={Repo.folderPath(data.folders, f.id)} active={folderId === f.id} onPress={() => setFolderId(f.id)} />
                ))}
              </ChipRow>
              <ToggleRow icon="key" title="Incluir as senhas" subtitle="Exige proteger o PDF com senha" value={withPasswords} onChange={setWithPasswords} last />
            </>
          ) : null}
          <Input label={withPasswords && pdf === 'folder' ? 'Senha do PDF (obrigatória)' : 'Senha do PDF (opcional)'} value={pw} onChangeText={setPw} secure hint={`Pelo menos ${MIN_PDF_PASSWORD} caracteres. A proteção depende só dela; guarde: sem ela, o PDF não abre.`} />
          <Button title="Gerar e salvar" icon="download" onPress={exportPdf} loading={busy} disabled={pdf === 'folder' && withPasswords && pw.length < MIN_PDF_PASSWORD} />
        </View>
      </Sheet>
      {reauth.element}
    </Screen>
  );
}

const styles = StyleSheet.create({ gap: { gap: 10 } });
