// Botões do campo de usuário (US-3.06): nome de usuário aleatório e alias de e-mail (SimpleLogin/addy.io)
import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from './ui';
import { AliasProvider, AliasService, randomUsername } from '../services/AliasService';
import { SecretSettings } from '../services/SecretSettings';
import { hostnameOf } from '../utils';
import { toast } from '../services/events';

export function UsernameAliasButtons({ url, onPick }: { url: string; onPick: (v: string) => void }) {
  const [provider, setProvider] = useState<AliasProvider | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      if (await SecretSettings.has('simplelogin').catch(() => false)) setProvider('simplelogin');
      else if (await SecretSettings.has('anonaddy').catch(() => false)) setProvider('anonaddy');
    })();
  }, []);

  const alias = async () => {
    if (!provider) return toast('Cadastre a chave do SimpleLogin ou do addy.io em Ajustes → Contas de serviços.', 'info');
    setBusy(true);
    try {
      onPick(await AliasService.createEmailAlias(provider, hostnameOf(url) || ''));
      toast('Alias de e-mail criado', 'success');
    } catch (e: any) {
      toast(e?.message || 'Não foi possível criar o alias.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.row}>
      <Button small variant="outline" icon="shuffle" title="Sugerir usuário" onPress={() => onPick(randomUsername())} />
      <Button small variant="outline" icon="at-sign" title="Alias de e-mail" onPress={alias} loading={busy} />
    </View>
  );
}

const styles = StyleSheet.create({ row: { flexDirection: 'row', gap: 8, marginBottom: 12, flexWrap: 'wrap' } });
