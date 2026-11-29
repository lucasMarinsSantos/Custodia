// Contas de serviços (US-3.06, G-05): chaves de API do SimpleLogin, do addy.io e do Have I Been Pwned.
// As chaves ficam no banco cifrado do perfil e nunca aparecem de novo na tela (só "cadastrada").
import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, Card, Input, Screen, Section } from '../../components/ui';
import { Type } from '../../theme';
import { SecretName, SecretSettings } from '../../services/SecretSettings';
import { audit, toast } from '../../services/events';

const ITEMS: { name: SecretName; title: string; help: string }[] = [
  { name: 'simplelogin', title: 'SimpleLogin', help: 'Em app.simplelogin.io → API Keys. Usada para criar alias de e-mail.' },
  { name: 'anonaddy', title: 'addy.io (AnonAddy)', help: 'Em app.addy.io → Settings → API. Usada para criar alias de e-mail.' },
  { name: 'hibp', title: 'Have I Been Pwned', help: 'Chave paga de haveibeenpwned.com/API/Key. Usada para verificar se seus e-mails apareceram em vazamentos.' },
];

export default function ServiceAccountsScreen({ navigation }: any) {
  const [has, setHas] = useState<Record<string, boolean>>({});
  const [values, setValues] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const r: Record<string, boolean> = {};
    for (const i of ITEMS) r[i.name] = await SecretSettings.has(i.name).catch(() => false);
    setHas(r);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const save = async (n: SecretName, remove = false) => {
    try {
      await SecretSettings.set(n, remove ? '' : values[n] || '');
      setValues(v => ({ ...v, [n]: '' }));
      audit('settings', `chave de API ${remove ? 'removida' : 'cadastrada'}: ${n}`);
      toast(remove ? 'Chave removida' : 'Chave cadastrada', 'success');
      load();
    } catch (e: any) {
      toast(e?.message || 'Chave inválida.', 'error');
    }
  };

  return (
    <Screen title="Contas de serviços" onBack={() => navigation.goBack()}>
      <Text style={[Type.small, styles.mb12]}>As chaves ficam cifradas dentro do cofre deste perfil e não entram na sincronização nem no backup.</Text>
      {ITEMS.map(i => (
        <Section key={i.name} title={i.title}>
          <Card>
            <Text style={[Type.caption, styles.mb8]}>{i.help}</Text>
            {has[i.name] ? (
              <View style={styles.row}>
                <Text style={[Type.bodyStrong, styles.flex]}>Chave cadastrada</Text>
                <Button small variant="outline" title="Remover" icon="trash-2" onPress={() => save(i.name, true)} />
              </View>
            ) : (
              <>
                <Input label="Chave de API" value={values[i.name] || ''} onChangeText={t => setValues(v => ({ ...v, [i.name]: t }))} secure autoCapitalize="none" autoCorrect={false} />
                <Button small title="Salvar chave" icon="check" onPress={() => save(i.name)} disabled={!values[i.name]?.trim()} />
              </>
            )}
          </Card>
        </Section>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({ mb12: { marginBottom: 12 }, mb8: { marginBottom: 8 }, row: { flexDirection: 'row', alignItems: 'center', gap: 8 }, flex: { flex: 1 } });
