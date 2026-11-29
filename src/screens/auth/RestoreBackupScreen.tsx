// Restaurar de um backup num aparelho novo (G-06): sem criar cofre antes; abre com a senha mestra do backup
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Banner, Button, Card, KeyValue, Screen } from '../../components/ui';
import { MasterPasswordInput } from '../../components/MasterPasswordInput';
import { Type } from '../../theme';
import { BackupFileV1, BackupService } from '../../services/BackupService';
import { toast } from '../../services/events';
import { formatDate } from '../../utils';

export default function RestoreBackupScreen({ navigation }: any) {
  const [file, setFile] = useState<BackupFileV1 | null>(null);
  const [secret, setSecret] = useState('');
  const [newPw, setNewPw] = useState('');
  const [needNew, setNeedNew] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const pick = async () => {
    setError(null);
    try {
      const f = await BackupService.pickFile();
      if (f) setFile(f);
    } catch (e: any) {
      setError(e?.message || 'Arquivo inválido.');
    }
  };

  const restore = async () => {
    if (!file || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await BackupService.restoreOnNewDevice(file, secret, needNew ? newPw : undefined);
      toast(`Backup restaurado: ${r.written} itens. Reative a verificação em duas etapas, se usava.`, 'success');
    } catch (e: any) {
      const msg = e?.message || 'Não foi possível restaurar.';
      if (/senha mestra nova/.test(msg)) setNeedNew(true);
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title="Restaurar de um backup" onBack={() => navigation.goBack()}>
      <Text style={[Type.small, styles.mb12]}>Escolha o arquivo .custodia do backup (do aparelho, do Google Drive ou de um pendrive) e digite a senha mestra do dia do backup ou o código de recuperação.</Text>
      {error ? <Banner tone="danger" icon="alert-circle" text={error} /> : null}
      {!file ? (
        <Button title="Escolher arquivo de backup" icon="folder" onPress={pick} />
      ) : (
        <View style={styles.gap}>
          <Card>
            <KeyValue label="Backup de" value={formatDate(file.createdAt, true)} />
          </Card>
          <MasterPasswordInput label="Senha mestra ou código de recuperação" value={secret} onChange={setSecret} secureKeyboard={false} />
          {needNew ? <MasterPasswordInput label="Nova senha mestra" value={newPw} onChange={setNewPw} secureKeyboard={false} /> : null}
          <Button title="Restaurar" icon="download" onPress={restore} loading={busy} disabled={!secret || (needNew && !newPw)} />
          <Button title="Escolher outro arquivo" variant="outline" onPress={() => setFile(null)} />
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({ mb12: { marginBottom: 12 }, gap: { gap: 10 } });
