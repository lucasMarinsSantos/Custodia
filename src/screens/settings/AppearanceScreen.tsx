// Aparência (US-3.18): ícone do launcher. As cores e os ícones das pastas ficam no editor de pastas.
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Banner, Icon, Screen, Section } from '../../components/ui';
import { Colors, Type } from '../../theme';
import { LAUNCHER_ICONS } from '../../components/Appearance';
import { System } from '../../native';
import { audit, toast } from '../../services/events';

export default function AppearanceScreen({ navigation }: any) {
  const [icon, setIcon] = useState('Teal');
  useEffect(() => {
    System.getLauncherIcon().then(setIcon).catch(() => {});
  }, []);

  const choose = async (id: string) => {
    try {
      setIcon(await System.setLauncherIcon(id));
      audit('settings', `ícone do app: ${id}`);
      toast('Ícone trocado. O launcher pode levar alguns segundos para atualizar.', 'success');
    } catch (e: any) {
      toast(e?.message || 'Não foi possível trocar o ícone.', 'error');
    }
  };

  return (
    <Screen title="Aparência" onBack={() => navigation.goBack()}>
      <Section title="Ícone do app">
        <View style={styles.grid}>
          {LAUNCHER_ICONS.map(i => (
            <TouchableOpacity key={i.id} onPress={() => choose(i.id)} style={[styles.item, icon === i.id && styles.on]} accessibilityRole="radio" accessibilityState={{ selected: icon === i.id }} accessibilityLabel={i.label}>
              <View style={[styles.preview, { backgroundColor: i.color }]}>
                <Icon name="shield" size={28} color="#fff" />
              </View>
              <Text style={[Type.caption, styles.center]}>{i.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <Banner tone="info" icon="info" text="Atalhos fixados na tela inicial podem sumir ao trocar o ícone: fixe de novo." />
      </Section>
      <Section title="Pastas">
        <Text style={Type.small}>Para mudar a cor e o ícone de uma pasta, abra Pastas e toque na pasta.</Text>
      </Section>
    </Screen>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 12 },
  item: { width: 140, padding: 10, borderRadius: 14, borderWidth: 2, borderColor: Colors.divider, alignItems: 'center', gap: 6 },
  on: { borderColor: Colors.primary },
  preview: { width: 56, height: 56, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  center: { textAlign: 'center' },
});
