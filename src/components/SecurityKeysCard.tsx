// Chaves físicas FIDO U2F do perfil (US-3.03): cadastrar e remover, com a senha mestra
import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Banner, Button, Input, ListCard, Row, Section, Sheet } from './ui';
import { Type } from '../theme';
import { Vault } from '../services/VaultService';
import { Fido, FidoStatus } from '../native/fido';
import { toast } from '../services/events';
import { AuditService } from '../services/AuditService';
import { formatDate } from '../utils';

export function SecurityKeysCard() {
  const [keys, setKeys] = useState<{ id: string; name: string; addedAt: string }[]>([]);
  const [status, setStatus] = useState<FidoStatus | null>(null);
  const [sheet, setSheet] = useState<{ mode: 'add' } | { mode: 'remove'; id: string; name: string } | null>(null);
  const [pw, setPw] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setKeys(await Vault.listSecurityKeys().catch(() => []));
    setStatus(await Fido.status().catch(() => null));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const close = () => {
    setSheet(null);
    setPw('');
    setName('');
  };

  const run = async () => {
    if (!sheet || busy) return;
    setBusy(true);
    try {
      if (sheet.mode === 'add') {
        toast('Encoste a chave no NFC ou conecte no USB e toque nela', 'info');
        await Vault.addSecurityKey(pw, name);
        AuditService.record('security', 'chave física cadastrada').catch(() => {});
        toast('Chave física cadastrada', 'success');
      } else {
        await Vault.removeSecurityKey(pw, sheet.id);
        AuditService.record('security', 'chave física removida').catch(() => {});
        toast('Chave física removida', 'success');
      }
      close();
      load();
    } catch (e: any) {
      toast(e?.message || 'Não foi possível concluir.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const unavailable = status && !status.nfc && !status.usb;
  return (
    <Section title="Chave física (FIDO U2F)">
      <Text style={[Type.small, styles.mb8]}>Use uma chave de segurança por NFC ou USB no lugar do código do app autenticador. Os códigos de reserva continuam valendo.</Text>
      {unavailable ? <Banner tone="warning" icon="alert-triangle" text="Este aparelho não tem NFC nem USB host: não dá para usar chave física." /> : null}
      {status && status.nfc && !status.nfcEnabled ? <Banner tone="info" icon="wifi" text="O NFC está desligado. Ligue nas configurações do Android para usar a chave por aproximação." /> : null}
      <ListCard>
        {keys.map(k => (
          <Row key={k.id} icon="key" title={k.name} subtitle={`Cadastrada em ${formatDate(k.addedAt)}`} onPress={() => setSheet({ mode: 'remove', id: k.id, name: k.name })} />
        ))}
        <Row icon="plus" title="Cadastrar chave física" onPress={() => setSheet({ mode: 'add' })} last />
      </ListCard>
      <Sheet visible={!!sheet} onClose={close} title={sheet?.mode === 'remove' ? `Remover "${sheet.name}"` : 'Cadastrar chave física'}>
        <View style={styles.gap}>
          {sheet?.mode === 'add' ? <Input label="Nome da chave" value={name} onChangeText={setName} maxLength={40} placeholder="Ex.: YubiKey azul" /> : null}
          <Input label="Senha mestra" value={pw} onChangeText={setPw} secure />
          <Button title={sheet?.mode === 'remove' ? 'Remover' : 'Cadastrar'} icon={sheet?.mode === 'remove' ? 'trash-2' : 'key'} onPress={run} loading={busy} disabled={!pw} />
        </View>
      </Sheet>
    </Section>
  );
}

const styles = StyleSheet.create({ mb8: { marginBottom: 8 }, gap: { gap: 10 } });
