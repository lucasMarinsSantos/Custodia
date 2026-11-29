// Aparência (US-3.18, RF 56): cores e ícones das pastas e ícone do launcher
import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Icon } from './ui';
import { Colors } from '../theme';

import { FOLDER_COLORS, FOLDER_ICONS } from '../utils/appearance';

export { FOLDER_COLORS, FOLDER_ICONS, LAUNCHER_ICONS, safeColor, safeFolderIcon } from '../utils/appearance';

export function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <View style={styles.row} accessibilityLabel="Cor da pasta">
      {FOLDER_COLORS.map(c => (
        <TouchableOpacity key={c} onPress={() => onChange(c)} style={[styles.color, { backgroundColor: c }, value === c && styles.on]} accessibilityRole="radio" accessibilityState={{ selected: value === c }} accessibilityLabel={`Cor ${c}`} />
      ))}
    </View>
  );
}

export function IconPicker({ value, color, onChange }: { value: string; color: string; onChange: (i: string) => void }) {
  return (
    <View style={styles.row} accessibilityLabel="Ícone da pasta">
      {FOLDER_ICONS.map(i => (
        <TouchableOpacity key={i} onPress={() => onChange(i)} style={[styles.icon, value === i && styles.on]} accessibilityRole="radio" accessibilityState={{ selected: value === i }} accessibilityLabel={`Ícone ${i}`}>
          <Icon name={i} size={20} color={color} />
        </TouchableOpacity>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 14 },
  color: { width: 36, height: 36, borderRadius: 18, borderWidth: 3, borderColor: 'transparent' },
  icon: { width: 48, height: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: Colors.divider },
  on: { borderColor: Colors.text },
});
