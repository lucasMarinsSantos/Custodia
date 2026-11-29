// Compartilhar por proximidade (US-3.01, RF 50): Bluetooth com X25519 efêmero e código de conferência
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { Banner, Button, Card, EmptyState, ListCard, Loading, Row, Screen } from '../../components/ui';
import { Colors, Type } from '../../theme';
import { Bluetooth, BtDevice } from '../../native/bluetooth';
import { ProximitySession, SharedItem, ShareService } from '../../services/ShareService';
import { toast } from '../../services/events';

type Step = 'start' | 'devices' | 'waiting' | 'code' | 'done';

function DeviceList({ devices, onPick }: { devices: BtDevice[]; onPick: (d: BtDevice) => void }) {
  if (!devices.length) return <EmptyState icon="bluetooth" title="Nenhum aparelho pareado" message="Pareie os dois celulares nas configurações de Bluetooth do Android." />;
  return (
    <ListCard>
      {devices.map((d, i) => (
        <Row key={d.address} icon="smartphone" title={d.name} subtitle={d.address} onPress={() => onPick(d)} last={i === devices.length - 1} />
      ))}
    </ListCard>
  );
}

function CodeCard({ code, mode, onSend, onCancel }: { code: string; mode: 'send' | 'receive'; onSend: () => void; onCancel: () => void }) {
  return (
    <Card>
      <Text style={Type.small}>Código de conferência</Text>
      <Text style={styles.code} accessibilityLabel={`Código ${code.split('').join(' ')}`}>
        {code.slice(0, 3)} {code.slice(3)}
      </Text>
      <Text style={Type.caption}>{mode === 'send' ? 'O outro aparelho mostra o mesmo código? Só então envie.' : 'Confira se o outro aparelho mostra o mesmo código. A credencial chega em seguida.'}</Text>
      {mode === 'send' ? <Button title="O código é igual: enviar" icon="send" onPress={onSend} /> : null}
      <Button title="O código é diferente: cancelar" variant="outline" onPress={onCancel} />
    </Card>
  );
}

function DoneCard({ item, navigation }: { item: SharedItem | null; navigation: any }) {
  if (!item) return <Banner tone="success" icon="check-circle" text="Credencial enviada." />;
  const save = async () => {
    const c = await ShareService.saveReceived(item);
    toast('Credencial salva no cofre', 'success');
    navigation.replace('CredentialDetail', { id: c.id });
  };
  return (
    <Card>
      <Text style={Type.bodyStrong}>{item.title}</Text>
      {item.username ? <Text style={Type.small}>{item.username}</Text> : null}
      <Button title="Salvar no meu cofre" icon="download" onPress={save} />
    </Card>
  );
}

export default function ProximityScreen({ navigation, route }: any) {
  const mode: 'send' | 'receive' = route.params?.mode === 'send' ? 'send' : 'receive';
  const credId: string | undefined = route.params?.id;
  const [step, setStep] = useState<Step>('start');
  const [devices, setDevices] = useState<BtDevice[]>([]);
  const [code, setCode] = useState('');
  const [item, setItem] = useState<SharedItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const session = useRef<ProximitySession | null>(null);

  useEffect(() => {
    const ref = session;
    return () => {
      ref.current?.close();
    };
  }, []);

  const fail = (e: any) => {
    setError(e?.message || 'Falha na proximidade.');
    setStep('start');
    session.current?.close();
    session.current = null;
  };

  const begin = async () => {
    setError(null);
    const st = await Bluetooth.status();
    if (!st.available) return setError('Este aparelho não tem Bluetooth.');
    if (!st.enabled) return setError('Ligue o Bluetooth nas configurações do Android.');
    if (!(await Bluetooth.requestPermission())) return setError('Sem a permissão de dispositivos próximos não dá para usar a proximidade.');
    if (mode === 'send') {
      setDevices(await Bluetooth.pairedDevices().catch(() => []));
      setStep('devices');
      return;
    }
    setStep('waiting');
    try {
      await Bluetooth.listen();
      await handshake();
      const got = await session.current!.receive();
      setItem(got);
      setStep('done');
    } catch (e) {
      fail(e);
    }
  };

  const handshake = async () => {
    session.current = new ProximitySession(Bluetooth.channel());
    setCode(await session.current.handshake());
    setStep('code');
  };

  const connect = async (d: BtDevice) => {
    setStep('waiting');
    try {
      await Bluetooth.connect(d.address);
      await handshake();
    } catch (e) {
      fail(e);
    }
  };

  const confirmAndSend = async () => {
    try {
      await session.current!.sendCredential(credId!);
      toast('Enviado por proximidade', 'success');
      setStep('done');
    } catch (e) {
      fail(e);
    }
  };

  return (
    <Screen title={mode === 'send' ? 'Enviar por proximidade' : 'Receber por proximidade'} onBack={() => navigation.goBack()}>
      <Text style={[Type.small, styles.mb12]}>Os dois aparelhos precisam estar pareados por Bluetooth. Cada lado gera uma chave nova e os dois mostram o mesmo código: confira antes de enviar.</Text>
      {error ? <Banner tone="danger" icon="alert-circle" text={error} /> : null}
      {step === 'start' ? <Button title={mode === 'send' ? 'Escolher aparelho' : 'Esperar o outro aparelho'} icon="bluetooth" onPress={begin} /> : null}
      {step === 'devices' ? <DeviceList devices={devices} onPick={connect} /> : null}
      {step === 'waiting' ? <Loading text={mode === 'send' ? 'Conectando…' : 'Esperando o outro aparelho (até 2 minutos)…'} /> : null}
      {step === 'code' ? <CodeCard code={code} mode={mode} onSend={confirmAndSend} onCancel={() => fail({ message: 'Cancelado: os códigos não conferem.' })} /> : null}
      {step === 'done' ? <DoneCard item={item} navigation={navigation} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  mb12: { marginBottom: 12 },
  code: { fontSize: 40, fontWeight: '800', letterSpacing: 6, color: Colors.primary, textAlign: 'center', marginVertical: 12, fontVariant: ['tabular-nums'] },
});
