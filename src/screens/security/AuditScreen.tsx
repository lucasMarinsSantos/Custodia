// Registro de auditoria (US-3.16, RF 66): leituras e escritas, cadeia de hashes assinada, último login e exportação
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Banner, Button, Card, Chip, ChipRow, EmptyState, KeyValue, ListCard, Screen, Section } from '../../components/ui';
import { Colors, Type } from '../../theme';
import { useVaultData } from '../../context/AppState';
import { AuditEntry, AuditKind, AuditService, ChainResult } from '../../services/AuditService';
import { AccessLogService, MethodLabels } from '../../services/AccessLogService';
import { Net } from '../../native/net';
import { ExportService } from '../../services/ExportService';
import { ReportService } from '../../services/ReportService';
import { toast } from '../../services/events';
import { formatDate } from '../../utils';

export const AuditLabels: Record<AuditKind, string> = {
  'vault.unlock': 'Cofre aberto',
  'vault.lock': 'Cofre bloqueado',
  'credential.view': 'Item visualizado',
  'credential.copy': 'Dado copiado',
  'credential.create': 'Item criado',
  'credential.update': 'Item salvo',
  'credential.delete': 'Item excluído',
  export: 'Exportação',
  import: 'Importação',
  backup: 'Backup',
  restore: 'Restauração',
  'share.create': 'Compartilhamento criado',
  'share.receive': 'Compartilhamento recebido',
  emergency: 'Acesso de emergência',
  settings: 'Ajuste alterado',
  security: 'Segurança',
};

const FILTERS: { label: string; kinds: AuditKind[] | null }[] = [
  { label: 'Tudo', kinds: null },
  { label: 'Leituras', kinds: ['credential.view', 'credential.copy'] },
  { label: 'Escritas', kinds: ['credential.create', 'credential.update', 'credential.delete', 'import', 'restore'] },
  { label: 'Saídas', kinds: ['export', 'backup', 'share.create', 'emergency'] },
];

export default function AuditScreen({ navigation }: any) {
  const [filter, setFilter] = useState(0);
  const [entries] = useVaultData(() => AuditService.list({ limit: 1000 }), [] as AuditEntry[]);
  const [chain, setChain] = useState<ChainResult | null>(null);
  const [last, setLast] = useState<{ at: string; method: string; device?: string; ip?: string } | null>(null);

  useEffect(() => {
    AuditService.verifyChain().then(setChain).catch(() => setChain({ ok: false, count: 0, reason: 'erro na verificação' }));
    (async () => {
      const ok = (await AccessLogService.list()).find(e => e.success);
      const ctx = await Net.contextInfo().catch(() => null);
      if (ok) setLast({ at: ok.at, method: MethodLabels[ok.method], device: ok.device, ip: ctx?.ip });
    })();
  }, []);

  const kinds = FILTERS[filter].kinds;
  const shown = kinds ? entries.filter(e => kinds.includes(e.kind)) : entries;

  const exportPdf = async () => {
    try {
      const file = await ReportService.auditPdf(30);
      if (await ExportService.saveBinary(file)) toast('Relatório de auditoria salvo', 'success');
    } catch (e: any) {
      toast(e?.message || 'Não foi possível gerar o PDF.', 'error');
    }
  };

  return (
    <Screen title="Registro de auditoria" onBack={() => navigation.goBack()}>
      {chain ? (
        chain.ok ? (
          <Banner tone="success" icon="check-circle" title="Registro íntegro" text={`${chain.count} entradas encadeadas e assinadas. Nenhuma foi alterada ou removida.`} />
        ) : (
          <Banner tone="danger" icon="alert-octagon" title="Registro adulterado" text={`A entrada ${chain.brokenAt ?? '?'} não confere (${chain.reason}).`} />
        )
      ) : null}

      <Section title="Último login">
        <Card>
          {last ? (
            <>
              <KeyValue label="Data e hora" value={formatDate(last.at, true)} />
              <KeyValue label="Método" value={last.method} />
              <KeyValue label="Aparelho" value={last.device || 'Este aparelho'} />
              <KeyValue label="IP na rede local" value={last.ip || 'indisponível'} mono />
            </>
          ) : (
            <Text style={Type.small}>Nenhum login registrado ainda.</Text>
          )}
          <Text style={[Type.caption, styles.mt8]}>O IP mostrado é o do aparelho na rede local. O Custódia não consulta serviços externos para descobrir o IP público.</Text>
        </Card>
      </Section>

      <Button title="Exportar em PDF (últimos 30 dias)" icon="file-text" variant="outline" onPress={exportPdf} />

      <ChipRow style={styles.chips}>
        {FILTERS.map((f, i) => (
          <Chip key={f.label} label={f.label} active={filter === i} onPress={() => setFilter(i)} />
        ))}
      </ChipRow>
      {shown.length === 0 ? (
        <EmptyState icon="list" title="Nada registrado" message="As próximas ações no cofre aparecem aqui." />
      ) : (
        <ListCard>
          {shown.slice(0, 300).map(e => (
            <View key={e.id} style={styles.row} accessible accessibilityLabel={`${AuditLabels[e.kind]}, ${formatDate(e.at, true)}`}>
              <Text style={[Type.caption, styles.seq]}>#{e.seq}</Text>
              <View style={styles.flex}>
                <Text style={Type.bodyStrong}>{AuditLabels[e.kind] || e.kind}</Text>
                <Text style={Type.small}>{formatDate(e.at, true)}</Text>
                {e.detail ? <Text style={Type.caption} numberOfLines={1}>{e.detail}</Text> : null}
              </View>
            </View>
          ))}
        </ListCard>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  mt8: { marginTop: 8 },
  chips: { marginVertical: 12 },
  row: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: Colors.divider },
  seq: { width: 44 },
});
