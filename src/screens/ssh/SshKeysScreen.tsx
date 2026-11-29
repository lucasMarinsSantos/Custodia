// Chaves SSH (US-3.10): gerar Ed25519/RSA, importar, copiar a pública (OpenSSH) e a privada (com reautenticação)
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, Card, Chip, ChipRow, EmptyState, Fab, Input, KeyValue, ListCard, Row, Screen, Sheet } from '../../components/ui';
import { Type } from '../../theme';
import { useVaultData } from '../../context/AppState';
import { SshService } from '../../services/SshService';
import { ClipboardService } from '../../services/ClipboardService';
import { useReauth } from '../../components/ReauthPrompt';
import { audit, toast } from '../../services/events';
import { SshKeyItem } from '../../types/models';
import { formatDate } from '../../utils';

export default function SshKeysScreen({ navigation }: any) {
  const [keys, reload] = useVaultData(() => SshService.list(), [] as SshKeyItem[]);
  const [mode, setMode] = useState<'generate' | 'import' | null>(null);
  const [open, setOpen] = useState<SshKeyItem | null>(null);
  const [title, setTitle] = useState('');
  const [comment, setComment] = useState('');
  const [type, setType] = useState<'ed25519' | 'rsa'>('ed25519');
  const [priv, setPriv] = useState('');
  const [pub, setPub] = useState('');
  const [busy, setBusy] = useState(false);
  const reauth = useReauth();

  const close = () => {
    setMode(null);
    setTitle('');
    setComment('');
    setPriv('');
    setPub('');
  };

  const submit = async () => {
    setBusy(true);
    try {
      if (mode === 'generate') await SshService.generate(title, type, comment);
      else await SshService.import(title, priv, pub);
      toast(mode === 'generate' ? 'Chave SSH gerada' : 'Chave SSH importada', 'success');
      close();
      reload();
    } catch (e: any) {
      toast(e?.message || 'Não foi possível salvar a chave.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const copyPrivate = async (k: SshKeyItem) => {
    // A chave privada é tratada como senha: sempre pede a identidade antes de copiar
    if (!(await reauth.ensure())) return;
    await ClipboardService.copy(k.privateKey, 'Chave privada');
    audit('credential.copy', `chave SSH ${k.id}`);
  };

  return (
    <Screen title="Chaves SSH" onBack={() => navigation.goBack()} footer={<Fab onPress={() => setMode('generate')} label="Nova chave SSH" />}>
      {keys.length === 0 ? (
        <EmptyState icon="terminal" title="Nenhuma chave SSH" message="Gere uma chave Ed25519 ou importe a que você já usa." action={<Button small title="Importar chave" icon="download" onPress={() => setMode('import')} />} />
      ) : (
        <>
          <ListCard>
            {keys.map((k, i) => (
              <Row key={k.id} icon="terminal" title={k.title} subtitle={`${k.type.toUpperCase()} • ${k.fingerprint.slice(0, 26)}…`} onPress={() => setOpen(k)} last={i === keys.length - 1} />
            ))}
          </ListCard>
          <Button small variant="outline" title="Importar chave" icon="download" onPress={() => setMode('import')} />
        </>
      )}

      <Sheet visible={!!mode} onClose={close} title={mode === 'generate' ? 'Gerar chave SSH' : 'Importar chave SSH'}>
        <View style={styles.gap}>
          <Input label="Nome" value={title} onChangeText={setTitle} maxLength={120} placeholder="Ex.: Servidor da empresa" />
          {mode === 'generate' ? (
            <>
              <ChipRow>
                <Chip label="Ed25519 (recomendado)" active={type === 'ed25519'} onPress={() => setType('ed25519')} />
                <Chip label="RSA 3072" active={type === 'rsa'} onPress={() => setType('rsa')} />
              </ChipRow>
              <Input label="Comentário (opcional)" value={comment} onChangeText={setComment} maxLength={100} placeholder="voce@computador" autoCapitalize="none" />
            </>
          ) : (
            <>
              <Input label="Chave privada (texto PEM ou OpenSSH)" value={priv} onChangeText={setPriv} multiline secure autoCapitalize="none" autoCorrect={false} />
              <Input label="Chave pública (.pub), se não for OpenSSH Ed25519" value={pub} onChangeText={setPub} multiline autoCapitalize="none" autoCorrect={false} />
            </>
          )}
          <Button title={mode === 'generate' ? 'Gerar' : 'Importar'} icon="check" onPress={submit} loading={busy} disabled={mode === 'import' && !priv.trim()} />
        </View>
      </Sheet>

      <Sheet visible={!!open} onClose={() => setOpen(null)} title={open?.title}>
        {open ? (
          <View style={styles.gap}>
            <Card>
              <KeyValue label="Tipo" value={open.type.toUpperCase()} />
              <KeyValue label="Impressão digital" value={open.fingerprint} mono />
              <KeyValue label="Criada em" value={formatDate(open.createdAt, true)} />
            </Card>
            <Text style={Type.caption} numberOfLines={3} selectable>
              {open.publicKey}
            </Text>
            <Button title="Copiar chave pública" icon="copy" onPress={() => ClipboardService.copy(open.publicKey, 'Chave pública', false)} />
            <Button title="Copiar chave privada" icon="lock" variant="outline" onPress={() => copyPrivate(open)} />
            <Button
              title="Excluir"
              icon="trash-2"
              variant="outline"
              onPress={async () => {
                if (!(await reauth.ensure())) return;
                await SshService.remove(open.id);
                setOpen(null);
                reload();
                toast('Chave SSH excluída', 'success');
              }}
            />
          </View>
        ) : null}
      </Sheet>
      {reauth.element}
    </Screen>
  );
}

const styles = StyleSheet.create({ gap: { gap: 10 } });
