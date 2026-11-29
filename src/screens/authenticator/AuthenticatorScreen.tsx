// Autenticador (US-3.03): códigos TOTP de todas as credenciais, com cópia rápida (limpeza da área de transferência)
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { EmptyState, ListCard, Screen } from '../../components/ui';
import { ServiceIcon } from '../../components/widgets';
import { TotpCodeRow } from '../../components/TotpWidgets';
import { Colors, Type } from '../../theme';
import { useVaultData } from '../../context/AppState';
import { Repo } from '../../services/Repository';
import { AuthenticatorService } from '../../services/AuthenticatorService';
import { ClipboardService } from '../../services/ClipboardService';
import { PolicyService } from '../../services/PolicyService';
import { FolderRulesService } from '../../services/FolderRulesService';
import { Vault } from '../../services/VaultService';
import { AuditService } from '../../services/AuditService';
import { toast } from '../../services/events';
import { Credential, Folder } from '../../types/models';

export default function AuthenticatorScreen({ navigation }: any) {
  const [data] = useVaultData(async () => ({ creds: await Repo.credentials(), folders: await Repo.folders() }), { creds: [] as Credential[], folders: [] as Folder[] });
  const list = AuthenticatorService.list(data.creds);

  const copy = async (c: Credential, code: string) => {
    const policy = PolicyService.forCredential(data.folders, c);
    // Pasta que exige reautenticação: o código só sai pelo detalhe da credencial (onde a regra é aplicada)
    if (policy.requireReauth) {
      navigation.navigate('CredentialDetail', { id: c.id });
      return;
    }
    try {
      await ClipboardService.copy(code, 'Código', true, FolderRulesService.clipboardSeconds(policy, Vault.settings.clipboardSeconds));
      AuditService.record('credential.copy', `TOTP ${c.id}`).catch(() => {});
    } catch (e: any) {
      toast(e?.message || 'Não foi possível copiar.', 'error');
    }
  };

  return (
    <Screen title="Autenticador" onBack={() => navigation.goBack()}>
      <Text style={[Type.small, styles.intro]}>Códigos de verificação em duas etapas das suas contas. Para adicionar, edite a credencial e toque em "Adicionar TOTP".</Text>
      {list.length === 0 ? (
        <EmptyState icon="smartphone" title="Nenhum código TOTP" message='Edite uma credencial e use "Adicionar TOTP" para ler o QR Code do serviço.' />
      ) : (
        <ListCard>
          {list.map(c => {
            const locked = PolicyService.forCredential(data.folders, c).requireReauth;
            return (
              <View key={c.id} style={styles.item}>
                <ServiceIcon credential={c} size={36} />
                <View style={styles.flex}>
                  <Text style={Type.bodyStrong} numberOfLines={1}>
                    {c.title}
                  </Text>
                  {locked ? (
                    <Text style={Type.caption} onPress={() => navigation.navigate('CredentialDetail', { id: c.id })}>
                      Pasta protegida: abra a credencial para ver o código
                    </Text>
                  ) : (
                    <TotpCodeRow credential={c} onCopy={code => copy(c, code)} title={c.username || 'Código'} />
                  )}
                </View>
              </View>
            );
          })}
        </ListCard>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  intro: { marginBottom: 12 },
  item: { flexDirection: 'row', gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: Colors.divider, alignItems: 'flex-start' },
});
