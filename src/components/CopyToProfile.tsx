// Copiar credencial para outro perfil (M-02): cópia independente, exige a senha mestra do outro perfil
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, Chip, ChipRow, Input, Sheet } from './ui';
import { Type } from '../theme';
import { Vault } from '../services/VaultService';
import { audit, toast } from '../services/events';
import { Credential, Profile } from '../types/models';

export function CopyToProfileSheet({ credential, visible, onClose }: { credential: Credential; visible: boolean; onClose: () => void }) {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [target, setTarget] = useState<string | null>(null);
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!visible) return;
    Vault.listProfiles()
      .then(list => setProfiles(list.filter(p => p.id !== Vault.currentProfile?.id)))
      .catch(() => setProfiles([]));
  }, [visible]);

  const run = async () => {
    if (!target) return;
    setBusy(true);
    try {
      await Vault.copyToProfile(target, pw, [{ collection: 'credentials', doc: credential }]);
      audit('export', `credencial ${credential.id} copiada para outro perfil`);
      toast('Credencial copiada para o outro perfil', 'success');
      setPw('');
      onClose();
    } catch (e: any) {
      toast(e?.message || 'Não foi possível copiar.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible={visible} onClose={onClose} title="Copiar para outro perfil">
      <View style={styles.gap}>
        {profiles.length === 0 ? <Text style={Type.small}>Crie outro perfil em Ajustes → Perfis para copiar credenciais entre eles.</Text> : null}
        <ChipRow>
          {profiles.map(p => (
            <Chip key={p.id} label={p.name} active={target === p.id} onPress={() => setTarget(p.id)} />
          ))}
        </ChipRow>
        <Text style={Type.caption}>Cada perfil tem o próprio cofre: a cópia fica independente (editar uma não muda a outra).</Text>
        <Input label="Senha mestra do outro perfil" value={pw} onChangeText={setPw} secure />
        <Button title="Copiar" icon="copy" onPress={run} loading={busy} disabled={!target || !pw} />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({ gap: { gap: 10 } });
