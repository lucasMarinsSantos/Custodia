// Autenticador TOTP por credencial (US-3.03): código ao vivo e editor com leitura de QR Code
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Button, Card, Icon, Input, ProgressBar } from './ui';
import { Colors, Type } from '../theme';
import { AuthenticatorService } from '../services/AuthenticatorService';
import { TOTP_PERIOD } from '../services/TotpService';
import { Credential, CustomField } from '../types/models';
import { Qr } from '../native/qr';
import { toast } from '../services/events';

/** Relógio de 1 s para os códigos. */
export function useSecondTick(): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** Linha com o código atual, a contagem e o botão de copiar. */
export function TotpCodeRow({ credential, onCopy, title }: { credential: Pick<Credential, 'customFields' | 'title'>; onCopy: (code: string) => void; title?: string }) {
  const now = useSecondTick();
  const c = AuthenticatorService.code(credential, now);
  if (!c) return null;
  const label = title ?? 'Código de verificação (TOTP)';
  return (
    <View style={styles.row}>
      <View style={styles.flex}>
        <Text style={Type.caption}>{label}</Text>
        <Text style={styles.code} accessibilityLabel={`${label}: ${c.code.split('').join(' ')}, expira em ${c.remaining} segundos`}>
          {AuthenticatorService.format(c.code)}
        </Text>
        <ProgressBar value={c.remaining / TOTP_PERIOD} color={c.remaining <= 5 ? Colors.danger : Colors.primary} height={4} />
      </View>
      <Text style={[Type.small, styles.secs]}>{c.remaining}s</Text>
      <TouchableOpacity onPress={() => onCopy(c.code)} style={styles.copy} accessibilityRole="button" accessibilityLabel={`Copiar código de ${credential.title}`}>
        <Icon name="copy" size={18} color={Colors.primaryDark} />
      </TouchableOpacity>
    </View>
  );
}

/** Editor do TOTP na edição da credencial: ler QR (câmera ou imagem), colar a URI/segredo ou remover. */
export function TotpEditor({ fields, onChange }: { fields: CustomField[]; onChange: (f: CustomField[]) => void }) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const has = AuthenticatorService.has({ customFields: fields });

  const apply = (value: string) => {
    try {
      onChange(AuthenticatorService.withTotp(fields, value));
      setText('');
      setOpen(false);
      toast('TOTP adicionado: códigos de 6 dígitos a cada 30 s', 'success');
    } catch (e: any) {
      toast(e?.message || 'QR Code inválido.', 'error');
    }
  };

  const scan = async (source: 'camera' | 'gallery') => {
    try {
      const qr = await Qr.scan(source);
      if (qr === null) return toast('Nenhum QR Code encontrado na imagem.', 'info');
      apply(qr);
    } catch (e: any) {
      toast(e?.message || 'Não foi possível ler o QR Code.', 'error');
    }
  };

  return (
    <Card style={styles.card}>
      {has ? (
        <>
          <TotpCodeRow credential={{ customFields: fields, title: 'esta credencial' }} onCopy={() => {}} title="Código atual" />
          <Button title="Remover TOTP" icon="trash-2" variant="outline" small onPress={() => onChange(AuthenticatorService.withoutTotp(fields))} />
        </>
      ) : !open ? (
        <Button title="Adicionar TOTP" icon="smartphone" variant="outline" onPress={() => setOpen(true)} />
      ) : (
        <>
          <Text style={[Type.small, styles.mb8]}>Leia o QR Code de verificação em duas etapas do serviço, ou cole a chave.</Text>
          <View style={styles.buttons}>
            <Button title="Câmera" icon="camera" small variant="outline" onPress={() => scan('camera')} />
            <Button title="Imagem" icon="image" small variant="outline" onPress={() => scan('gallery')} />
          </View>
          <Input label="otpauth://… ou chave secreta" value={text} onChangeText={setText} secure autoCapitalize="none" autoCorrect={false} containerStyle={styles.mb8} />
          <Button title="Salvar TOTP" icon="check" small onPress={() => apply(text)} disabled={!text.trim()} />
        </>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  code: { fontSize: 26, fontWeight: '800', letterSpacing: 2, color: Colors.text, fontVariant: ['tabular-nums'], marginBottom: 4 },
  secs: { width: 32, textAlign: 'right' },
  copy: { width: 48, height: 48, borderRadius: 24, backgroundColor: Colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  card: { gap: 8 },
  buttons: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  mb8: { marginBottom: 8 },
});
