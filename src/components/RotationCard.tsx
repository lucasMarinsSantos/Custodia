// Rotação assistida (US-3.05): gera a senha nova, abre a página oficial de troca e confirma depois
import React, { useCallback, useEffect, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { Banner, Button, Section } from './ui';
import { Type } from '../theme';
import { PendingRotation, RotationService } from '../services/RotationService';
import { ClipboardService } from '../services/ClipboardService';
import { Credential } from '../types/models';
import { bus, Events, toast } from '../services/events';

export function RotationCard({ credential, allow }: { credential: Credential; allow: () => Promise<boolean> }) {
  const [pending, setPending] = useState<PendingRotation | null>(null);
  const target = RotationService.targetFor(credential.url);

  const load = useCallback(() => {
    RotationService.pending(credential.id).then(setPending).catch(() => setPending(null));
  }, [credential.id]);
  useEffect(() => {
    load();
    return bus.on(Events.DATA_CHANGED, load);
  }, [load]);

  const start = async () => {
    if (!(await allow())) return;
    try {
      const r = await RotationService.start(credential.id);
      setPending(r.pending);
      await ClipboardService.copy(r.pending.newPassword, 'Senha nova', true, 120);
      if (r.target) await Linking.openURL(r.target.changeUrl).catch(() => toast('Não foi possível abrir o navegador.', 'error'));
    } catch (e: any) {
      toast(e?.message || 'Não foi possível iniciar a troca.', 'error');
    }
  };

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast(ok, 'success');
      load();
    } catch (e: any) {
      toast(e?.message || 'Não foi possível concluir.', 'error');
    }
  };

  return (
    <Section title="Trocar a senha">
      {!pending ? (
        <>
          <Text style={[Type.small, styles.mb8]}>
            {target
              ? `O Custódia gera uma senha nova, copia e abre a página oficial de troca do ${target.name}. Depois de trocar lá, confirme aqui.`
              : 'O Custódia gera uma senha nova e copia. Troque no site do serviço e confirme aqui.'}
          </Text>
          <Button title="Iniciar troca assistida" icon="refresh-cw" variant="outline" onPress={start} />
        </>
      ) : (
        <View style={styles.gap}>
          <Banner tone="warning" icon="clock" title="Troca de senha pendente" text="A senha nova está guardada no cofre. A credencial só muda quando você confirmar a troca (ou quando o preenchimento automático detectar a troca no site)." />
          <Button small variant="outline" icon="copy" title="Copiar senha nova" onPress={async () => (await allow()) && ClipboardService.copy(pending.newPassword, 'Senha nova', true, 120)} />
          {target ? <Button small variant="outline" icon="external-link" title={`Abrir página do ${target.name}`} onPress={() => Linking.openURL(target.changeUrl).catch(() => {})} /> : null}
          <Button small icon="check" title="Concluí a troca" onPress={() => run(() => RotationService.confirm(credential.id), 'Senha atualizada. A anterior foi para o histórico.')} />
          <Button small variant="outline" icon="x" title="Cancelar troca" onPress={() => run(() => RotationService.cancel(credential.id), 'Troca cancelada')} />
        </View>
      )}
    </Section>
  );
}

const styles = StyleSheet.create({ mb8: { marginBottom: 8 }, gap: { gap: 8 } });
