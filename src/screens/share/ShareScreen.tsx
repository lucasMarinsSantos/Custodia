// Compartilhar via Custódia (US-3.01) e pelo Signal (US-3.02): link temporário cifrado para o destinatário
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Banner, Button, Card, Chip, ChipRow, Input, KeyValue, Screen, Section } from '../../components/ui';
import { Colors, Type } from '../../theme';
import { CreatedLink, Recipient, ShareService, SIGNAL_PACKAGE, signalMessage } from '../../services/ShareService';
import { ClipboardService } from '../../services/ClipboardService';
import { System } from '../../native';
import { toast } from '../../services/events';
import { useVaultData } from '../../context/AppState';
import { Repo } from '../../services/Repository';

const HOURS = [1, 6, 12, 24];

export default function ShareScreen({ navigation, route }: any) {
  const id: string = route.params?.id;
  const [cred] = useVaultData(() => Repo.credential(id), null);
  const [code, setCode] = useState('');
  const [recipient, setRecipient] = useState<Recipient | null>(null);
  const [hours, setHours] = useState(1);
  const [link, setLink] = useState<CreatedLink | null>(null);
  const [busy, setBusy] = useState(false);

  const lookup = async () => {
    setBusy(true);
    try {
      setRecipient(await ShareService.lookup(code));
    } catch (e: any) {
      toast(e?.message || 'Não foi possível achar o destinatário.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    if (!recipient) return;
    setBusy(true);
    try {
      const l = await ShareService.createLink(id, recipient, hours);
      setLink(l);
      // Texto do cenário BDD
      await ClipboardService.copy(l.url, 'Link', true, 120);
      toast('Um link seguro foi gerado e copiado para a área de transferência', 'success');
    } catch (e: any) {
      toast(e?.message || 'Não foi possível criar o link.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const toSignal = async () => {
    if (!link) return;
    const text = signalMessage(link, cred?.title || 'credencial');
    try {
      await System.shareText(text, SIGNAL_PACKAGE, 'Compartilhar para Signal');
    } catch (e: any) {
      if (e?.code === 'E_NOT_INSTALLED') {
        toast('O Signal não está instalado. Use outro app.', 'info');
        await System.shareText(text, null, 'Enviar link').catch(() => {});
      } else toast(e?.message || 'Não foi possível abrir o Signal.', 'error');
    }
  };

  return (
    <Screen title="Compartilhar via Custódia" subtitle={cred?.title} onBack={() => navigation.goBack()}>
      <Text style={[Type.small, styles.mb12]}>
        O conteúdo é cifrado para o destinatário e para um segredo que só existe no link. O servidor guarda só o bloco cifrado e apaga quando vence.
      </Text>
      {!recipient ? (
        <Section title="1. Destinatário">
          <Input label="Código de compartilhamento do destinatário" value={code} onChangeText={setCode} autoCapitalize="characters" mono hint="O destinatário vê o código em Ajustes → Receber compartilhamento." />
          <Button title="Buscar destinatário" icon="search" onPress={lookup} loading={busy} disabled={!code.trim()} />
          <Button title="Enviar por proximidade (Bluetooth)" icon="bluetooth" variant="outline" onPress={() => navigation.navigate('Proximity', { id, mode: 'send' })} />
        </Section>
      ) : !link ? (
        <>
          <Section title="2. Confira a impressão digital">
            <Card>
              <Text style={styles.fp} accessibilityLabel={`Impressão digital ${recipient.fingerprint}`}>{recipient.fingerprint}</Text>
              <Text style={Type.caption}>Peça ao destinatário para ler a impressão digital dele (por telefone ou pessoalmente). Se for diferente, não envie.</Text>
            </Card>
          </Section>
          <Section title="3. Validade">
            <ChipRow>
              {HOURS.map(h => (
                <Chip key={h} label={h === 1 ? '1 hora' : `${h} horas`} active={hours === h} onPress={() => setHours(h)} />
              ))}
            </ChipRow>
          </Section>
          <Button title="A impressão digital confere: gerar link" icon="link" onPress={create} loading={busy} />
          <Button title="Trocar destinatário" variant="outline" onPress={() => setRecipient(null)} />
        </>
      ) : (
        <>
          <Banner tone="success" icon="check-circle" text="Um link seguro foi gerado e copiado para a área de transferência" />
          <Card>
            <KeyValue label="Válido até" value={new Date(link.expiresAt).toLocaleString('pt-BR')} />
            <KeyValue label="Aberturas" value="1 (depois o link expira)" />
          </Card>
          <Button title="Compartilhar para Signal" icon="send" onPress={toSignal} />
          <Button title="Revogar agora" icon="x-circle" variant="outline" onPress={async () => {
            try {
              await ShareService.revoke(link.id);
              toast('Compartilhamento revogado', 'success');
              navigation.goBack();
            } catch (e: any) {
              toast(e?.message || 'Não foi possível revogar.', 'error');
            }
          }} />
        </>
      )}
      <View style={styles.mb12} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  mb12: { marginBottom: 12 },
  fp: { fontSize: 22, fontWeight: '800', letterSpacing: 2, color: Colors.primaryDark, textAlign: 'center', marginVertical: 8, fontVariant: ['tabular-nums'] },
});
