// Capa neutra sobre o app quando ele sai de cena com o cofre aberto (G-04)
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Icon } from './ui';
import { Colors, Type } from '../theme';
import { COVER_EVENT, ScreenProtection } from '../services/ScreenProtection';
import { bus } from '../services/events';

export function PrivacyCover() {
  const [on, setOn] = useState(ScreenProtection.covered);
  useEffect(() => bus.on(COVER_EVENT, (v: boolean) => setOn(!!v)), []);
  if (!on) return null;
  return (
    <View style={styles.cover} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Icon name="shield" size={48} color={Colors.primary} />
      <Text style={[Type.h2, styles.title]}>Custódia</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { ...StyleSheet.absoluteFill, backgroundColor: Colors.background, alignItems: 'center', justifyContent: 'center' },
  title: { marginTop: 8 },
});
