// Vazamento por e-mail e nome de usuário (G-05): com a chave paga do HIBP, avisa antes e consulta uma conta por vez
import React, { useEffect, useState } from 'react';
import { Alert, Linking, StyleSheet, Text } from 'react-native';
import { Banner, Button, Card, Section } from './ui';
import { Type } from '../theme';
import { AccountResult, BreachEmailService } from '../services/BreachEmailService';
import { SecretSettings } from '../services/SecretSettings';
import { Repo } from '../services/Repository';
import { toast } from '../services/events';

export function EmailBreachCard({ onConfigure }: { onConfigure: () => void }) {
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const [results, setResults] = useState<AccountResult[]>([]);
  const [progress, setProgress] = useState<string | null>(null);

  useEffect(() => {
    SecretSettings.has('hibp').then(setHasKey).catch(() => setHasKey(false));
    BreachEmailService.lastResults().then(setResults).catch(() => {});
  }, []);

  const run = async () => {
    if (!(await BreachEmailService.hasConsent())) {
      return Alert.alert(
        'Enviar seus e-mails ao Have I Been Pwned?',
        'Diferente da verificação de senhas, a API de e-mail não tem anonimato: cada e-mail ou usuário do cofre vai em claro (por HTTPS) para o haveibeenpwned.com. As senhas não são enviadas.',
        [
          { text: 'Cancelar', style: 'cancel' },
          { text: 'Concordo', onPress: () => BreachEmailService.giveConsent().then(run) },
        ],
      );
    }
    try {
      setProgress('Consultando…');
      const r = await BreachEmailService.checkAll(await Repo.credentials(), { onProgress: (d, t) => setProgress(`Consultando ${d} de ${t}…`) });
      setResults(r);
      const found = r.filter(x => x.breaches.length).length;
      toast(found ? `${found} conta(s) apareceram em vazamentos` : 'Nenhuma conta apareceu em vazamentos', found ? 'error' : 'success');
    } catch (e: any) {
      toast(e?.message || 'Não foi possível consultar.', 'error');
    } finally {
      setProgress(null);
    }
  };

  return (
    <Section title="E-mails e usuários vazados">
      {hasKey === false ? (
        <Card>
          <Text style={[Type.small, styles.mb8]}>A consulta por e-mail exige uma chave paga da API do Have I Been Pwned. Sem ela, confira manualmente no site.</Text>
          <Button small title="Cadastrar chave" icon="key" onPress={onConfigure} />
          <Button small variant="outline" title="Abrir haveibeenpwned.com" icon="external-link" onPress={() => Linking.openURL('https://haveibeenpwned.com').catch(() => {})} />
        </Card>
      ) : (
        <>
          {progress ? <Banner tone="info" icon="loader" text={progress} /> : null}
          <Button title="Verificar meus e-mails" icon="at-sign" variant="outline" onPress={run} disabled={!!progress} />
          {results.map(r => (
            <Card key={r.account}>
              <Text style={Type.bodyStrong}>{r.account}</Text>
              <Text style={Type.small}>{r.breaches.length ? r.breaches.map(b => `${b.title} (${b.date})`).join(', ') : 'Nenhum vazamento conhecido'}</Text>
            </Card>
          ))}
        </>
      )}
    </Section>
  );
}

const styles = StyleSheet.create({ mb8: { marginBottom: 8 } });
