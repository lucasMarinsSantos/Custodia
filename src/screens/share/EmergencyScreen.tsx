// Acesso de emergência (US-3.12, RF 20): contatos de confiança (dono) e pedidos recebidos (contato)
import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Banner, Button, Card, EmptyState, Input, KeyValue, ListCard, Row, Screen, Section, Sheet } from '../../components/ui';
import { Colors, Type } from '../../theme';
import { EmergencyContact, EmergencyPackage, EmergencyService, GrantView, MSG_PROTECTED_OUT } from '../../services/EmergencyService';
import { Recipient, ShareService } from '../../services/ShareService';
import { Vault } from '../../services/VaultService';
import { ClipboardService } from '../../services/ClipboardService';
import { toast } from '../../services/events';

const STATUS: Record<GrantView['status'], string> = {
  idle: 'Sem pedido',
  waiting: 'Pedido em andamento: você pode negar',
  available: 'Acesso liberado',
  denied: 'Pedido negado',
};

export default function EmergencyScreen({ navigation }: any) {
  const [contacts, setContacts] = useState<EmergencyContact[]>([]);
  const [outgoing, setOutgoing] = useState<GrantView[]>([]);
  const [incoming, setIncoming] = useState<GrantView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [found, setFound] = useState<Recipient | null>(null);
  const [pkg, setPkg] = useState<EmergencyPackage | null>(null);

  const load = useCallback(async () => {
    setError(null);
    setContacts(await EmergencyService.contacts());
    try {
      setOutgoing(await EmergencyService.outgoing());
      setIncoming(await EmergencyService.incoming());
    } catch (e: any) {
      setError(e?.message || 'Conecte a sincronização para usar o acesso de emergência.');
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast(ok, 'success');
      load();
    } catch (e: any) {
      toast(e?.message || 'Não foi possível concluir.', 'error');
    }
  };

  const grantOf = (c: EmergencyContact) => outgoing.find(g => g.granteeId === c.accountId);

  return (
    <Screen title="Acesso de emergência" onBack={() => navigation.goBack()}>
      <Text style={[Type.small, styles.mb12]}>
        Um contato de confiança pode pedir acesso de leitura ao seu cofre. Você tem 24 horas para negar. Se não negar, ele recebe as credenciais e as notas (sem anexos), cifradas só para ele, por 7 dias. {MSG_PROTECTED_OUT}
      </Text>
      {error ? <Banner tone="warning" icon="alert-triangle" text={error} /> : null}

      <Section title="Meus contatos de confiança">
        {contacts.length === 0 ? <Text style={Type.small}>Nenhum contato ainda.</Text> : null}
        <ListCard>
          {contacts.map(c => {
            const g = grantOf(c);
            return (
              <View key={c.accountId} style={styles.item}>
                <Text style={Type.bodyStrong}>{c.name}</Text>
                <Text style={Type.caption}>Impressão digital {c.fingerprint}</Text>
                <Text style={[Type.small, g?.status === 'waiting' && styles.warn]}>
                  {g ? STATUS[g.status] : 'Pacote ainda não enviado'}
                  {g?.status === 'waiting' && g.availableAt ? ` (libera em ${new Date(g.availableAt).toLocaleString('pt-BR')})` : ''}
                </Text>
                <View style={styles.actions}>
                  {g && (g.status === 'waiting' || g.status === 'available') ? <Button small title="Negar" icon="x-octagon" onPress={() => act(() => EmergencyService.deny(g.id), 'Pedido negado')} /> : null}
                  <Button small variant="outline" title="Remover" icon="trash-2" onPress={() => act(() => EmergencyService.removeContact(c.accountId), 'Contato removido')} />
                </View>
              </View>
            );
          })}
          <Row icon="user-plus" title="Adicionar contato de confiança" onPress={() => setAdding(true)} last />
        </ListCard>
        {contacts.length ? (
          <Button small variant="outline" icon="refresh-cw" title="Atualizar pacote agora" onPress={() => act(() => EmergencyService.publish(true, Vault.currentProfile?.name ?? ''), 'Pacote de emergência atualizado')} />
        ) : null}
      </Section>

      <Section title="Pedidos que eu posso fazer">
        {incoming.length === 0 ? (
          <EmptyState icon="life-buoy" title="Ninguém indicou você" message="Quando alguém escolher você como contato de confiança, aparece aqui." />
        ) : (
          <ListCard>
            {incoming.map(g => (
              <View key={g.id} style={styles.item}>
                <Text style={Type.bodyStrong}>Cofre {g.grantorId.slice(0, 4).toUpperCase()}…</Text>
                <Text style={Type.small}>{STATUS[g.status]}</Text>
                <View style={styles.actions}>
                  {g.status === 'idle' || g.status === 'denied' ? <Button small title="Pedir acesso" icon="send" onPress={() => act(() => EmergencyService.request(g.id), 'Pedido enviado. O dono tem 24 horas para negar.')} /> : null}
                  {g.status === 'available' ? (
                    <Button small title="Abrir cofre (leitura)" icon="unlock" onPress={async () => {
                      try {
                        setPkg(await EmergencyService.openPackage(g.id));
                      } catch (e: any) {
                        toast(e?.message || 'Não foi possível abrir.', 'error');
                      }
                    }} />
                  ) : null}
                </View>
              </View>
            ))}
          </ListCard>
        )}
      </Section>

      <Sheet visible={adding} onClose={() => { setAdding(false); setFound(null); }} title="Adicionar contato de confiança">
        {!found ? (
          <>
            <Input label="Código de compartilhamento do contato" value={code} onChangeText={setCode} autoCapitalize="characters" mono />
            <Input label="Nome do contato" value={name} onChangeText={setName} maxLength={40} />
            <Button title="Buscar" icon="search" disabled={!code.trim()} onPress={async () => {
              try {
                setFound(await ShareService.lookup(code));
              } catch (e: any) {
                toast(e?.message || 'Contato não encontrado.', 'error');
              }
            }} />
          </>
        ) : (
          <>
            <Text style={styles.fp}>{found.fingerprint}</Text>
            <Text style={[Type.caption, styles.mb12]}>Confirme com o contato que a impressão digital dele é esta.</Text>
            <Button title="Confere: adicionar" icon="check" onPress={() => act(async () => {
              await EmergencyService.addContact(code, name, found.fingerprint);
              setAdding(false);
              setFound(null);
              setCode('');
              setName('');
            }, 'Contato adicionado e pacote enviado')} />
          </>
        )}
      </Sheet>

      <Sheet visible={!!pkg} onClose={() => setPkg(null)} title={`Cofre de ${pkg?.owner || 'contato'} (somente leitura)`}>
        <Text style={[Type.caption, styles.mb12]}>Retrato de {pkg ? new Date(pkg.createdAt).toLocaleString('pt-BR') : ''}. Nada disso fica salvo neste aparelho.</Text>
        {pkg?.credentials.slice(0, 200).map((c, i) => (
          <Card key={i}>
            <Text style={Type.bodyStrong}>{c.title}</Text>
            {c.username ? <KeyValue label="Usuário" value={c.username} /> : null}
            <Button small variant="outline" icon="copy" title="Copiar senha" onPress={() => ClipboardService.copy(c.password, 'Senha')} />
          </Card>
        ))}
        {pkg?.notes.slice(0, 100).map((n, i) => (
          <Card key={`n${i}`}>
            <Text style={Type.bodyStrong}>{n.title}</Text>
            <Text style={Type.small}>{n.content}</Text>
          </Card>
        ))}
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  mb12: { marginBottom: 12 },
  item: { padding: 14, gap: 4, borderBottomWidth: 1, borderBottomColor: Colors.divider },
  actions: { flexDirection: 'row', gap: 8, marginTop: 6 },
  warn: { color: Colors.danger, fontWeight: '700' },
  fp: { fontSize: 22, fontWeight: '800', letterSpacing: 2, color: Colors.primaryDark, textAlign: 'center', marginVertical: 8 },
});
