// Receber compartilhamento (US-3.01): meu código e impressão digital; abre o link recebido (com o cofre aberto)
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { Banner, Button, Card, KeyValue, Loading, Screen, Section } from '../../components/ui';
import { Colors, Type } from '../../theme';
import { SharedItem, ShareService } from '../../services/ShareService';
import { DeepLinkService } from '../../services/DeepLinkService';
import { ClipboardService } from '../../services/ClipboardService';
import { toast } from '../../services/events';

export default function ReceiveScreen({ navigation }: any) {
  const [me, setMe] = useState<{ code: string; fingerprint: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [item, setItem] = useState<SharedItem | null>(null);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    ShareService.myIdentity()
      .then(setMe)
      .catch(e => setError(e?.message || 'Conecte a sincronização para receber compartilhamentos.'));
    const req = DeepLinkService.take();
    if (req) {
      setOpening(true);
      ShareService.openLink(req.id, req.key)
        .then(setItem)
        .catch(e => setError(e?.message || 'Não foi possível abrir o link.'))
        .finally(() => setOpening(false));
    }
  }, []);

  const save = async () => {
    if (!item) return;
    try {
      const c = await ShareService.saveReceived(item);
      toast('Credencial salva no cofre', 'success');
      navigation.replace('CredentialDetail', { id: c.id });
    } catch (e: any) {
      toast(e?.message || 'Não foi possível salvar.', 'error');
    }
  };

  return (
    <Screen title="Receber compartilhamento" onBack={() => navigation.goBack()}>
      {error ? <Banner tone="danger" icon="alert-circle" text={error} /> : null}
      {opening ? <Loading text="Abrindo o link…" /> : null}
      {item ? (
        <Section title="Recebido">
          <Card>
            <KeyValue label="Título" value={item.title} />
            {item.username ? <KeyValue label="Usuário" value={item.username} /> : null}
            {item.url ? <KeyValue label="Site" value={item.url} /> : null}
            <KeyValue label="Senha" value="••••••••" />
          </Card>
          <Text style={[Type.caption, styles.mb8]}>O link já foi usado e expirou. Salve agora para não perder.</Text>
          <Button title="Salvar no meu cofre" icon="download" onPress={save} />
          <Button title="Copiar senha" icon="copy" variant="outline" onPress={() => ClipboardService.copy(item.password, 'Senha')} />
        </Section>
      ) : null}
      <Section title="Meu código de compartilhamento">
        {me ? (
          <Card>
            <Text style={styles.code} selectable accessibilityLabel={`Código ${me.code}`}>{me.code}</Text>
            <KeyValue label="Impressão digital" value={me.fingerprint} mono />
            <Text style={Type.caption}>Passe o código para quem vai compartilhar com você e confirme a impressão digital por telefone ou pessoalmente.</Text>
          </Card>
        ) : !error ? (
          <Loading />
        ) : null}
        {me ? <Button title="Copiar código" icon="copy" variant="outline" onPress={() => ClipboardService.copy(me.code.replace(/\s/g, ''), 'Código', false)} /> : null}
        <Button title="Receber por proximidade (Bluetooth)" icon="bluetooth" variant="outline" onPress={() => navigation.navigate('Proximity', { mode: 'receive' })} />
      </Section>
    </Screen>
  );
}

const styles = StyleSheet.create({
  mb8: { marginBottom: 8 },
  code: { fontSize: 18, fontWeight: '700', letterSpacing: 1, color: Colors.primaryDark, textAlign: 'center', marginVertical: 8, fontVariant: ['tabular-nums'] },
});
