// Bloqueio por local (US-3.11): Wi-Fi confiáveis e áreas (ponto + raio). Pede a localização só aqui, com explicação.
import React, { useCallback, useEffect, useState } from 'react';
import { PermissionsAndroid, Platform, StyleSheet, Text, View } from 'react-native';
import { Banner, Button, Chip, ChipRow, Input, KeyValue, ListCard, Row, Screen, Section, Sheet, ToggleRow } from '../../components/ui';
import { Spacing, Type } from '../../theme';
import { distanceM, EmptyConfig, LocationLockConfig, LocationLockService, TrustedPlace } from '../../services/LocationLockService';
import { ContextInfo, Net } from '../../native/net';
import { audit, toast } from '../../services/events';

const RADII = [100, 200, 500, 1000];

export async function requestLocationPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  const r = await PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION, PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION]);
  return Object.values(r).some(v => v === PermissionsAndroid.RESULTS.GRANTED);
}

type SheetState =
  | { kind: 'wifi'; ssid: string }
  | { kind: 'place'; index: number }
  | { kind: 'addWifi' }
  | { kind: 'addPlace' }
  | { kind: 'confirm'; what: 'wifi' | 'place'; label: string; remove: () => Promise<void> }
  | null;

/** Explica por que o nome do Wi-Fi não foi lido, em vez de só dizer "não". */
export function wifiHint(ctx: ContextInfo | null): string {
  if (!ctx) return 'Não foi possível ler o estado da rede agora.';
  if (!ctx.locationPermission) return 'Falta a permissão de localização: o Android só mostra o nome do Wi-Fi com ela.';
  if (ctx.locationFine === false) return 'O Android só libera o nome do Wi-Fi com a localização precisa. Nas permissões do app, escolha "Precisa".';
  if (ctx.locationEnabled === false) return 'A localização do aparelho está desligada. Ligue-a nas configurações rápidas para ler o nome do Wi-Fi.';
  if (ctx.wifiConnected === false) return 'O aparelho não está em uma rede Wi-Fi agora (dados móveis ou sem rede).';
  return 'O Android não informou o nome da rede. Você pode digitar o nome do Wi-Fi manualmente.';
}

function RadiusChips({ radius, onRadius }: { radius: number; onRadius: (r: number) => void }) {
  return (
    <>
      <Text style={Type.label}>Raio</Text>
      <ChipRow>
        {RADII.map(r => (
          <Chip key={r} label={r >= 1000 ? `${r / 1000} km` : `${r} m`} active={radius === r} onPress={() => onRadius(r)} />
        ))}
      </ChipRow>
    </>
  );
}

function WifiSheet({ sheet, ctx, onClose, onRemove }: { sheet: SheetState; ctx: ContextInfo | null; onClose: () => void; onRemove: (ssid: string) => void }) {
  const ssid = sheet?.kind === 'wifi' ? sheet.ssid : '';
  return (
    <Sheet visible={sheet?.kind === 'wifi'} onClose={onClose} title="Rede Wi-Fi confiável">
      <View style={styles.sheetBody}>
        <KeyValue label="Nome da rede" value={ssid} />
        <KeyValue label="Estado" value={ctx?.ssid === ssid ? 'Conectada agora' : 'Fora de alcance ou desconectada'} />
        <Text style={[Type.small, styles.note]}>O nome vem do roteador e não pode ser trocado aqui. Para usar outro nome, adicione a nova rede e remova esta.</Text>
        <Button title="Remover esta rede" variant="danger" icon="trash-2" onPress={() => onRemove(ssid)} />
      </View>
    </Sheet>
  );
}

function AddWifiSheet({ visible, ctx, value, onChange, onAsk, onAdd, onClose }: { visible: boolean; ctx: ContextInfo | null; value: string; onChange: (v: string) => void; onAsk: () => void; onAdd: () => void; onClose: () => void }) {
  return (
    <Sheet visible={visible} onClose={onClose} title="Adicionar rede Wi-Fi">
      <View style={styles.sheetBody}>
        {ctx?.ssid ? <Banner tone="info" icon="wifi" text={`Conectado em "${ctx.ssid}". Confirme o nome abaixo.`} /> : <Banner tone="warning" icon="wifi-off" text={wifiHint(ctx)} />}
        {ctx?.locationPermission ? null : <Button title="Permitir localização" icon="map-pin" variant="outline" onPress={onAsk} />}
        <Input label="Nome da rede (SSID)" value={value} onChangeText={onChange} autoCapitalize="none" autoCorrect={false} maxLength={32} />
        <Button title="Adicionar rede" icon="check" onPress={onAdd} />
      </View>
    </Sheet>
  );
}

interface PlaceSheetProps {
  mode: 'add' | 'edit' | null;
  place: TrustedPlace | null;
  name: string;
  radius: number;
  distance: string | null;
  onName: (v: string) => void;
  onRadius: (r: number) => void;
  onSubmit: () => void;
  onRemove: () => void;
  onClose: () => void;
}

function PlaceSheet({ mode, place, name, radius, distance, onName, onRadius, onSubmit, onRemove, onClose }: PlaceSheetProps) {
  const edit = mode === 'edit' && !!place;
  return (
    <Sheet visible={mode !== null} onClose={onClose} title={edit ? 'Local confiável' : 'Adicionar o local atual'}>
      <View style={styles.sheetBody}>
        <Input label="Nome do local" value={name} onChangeText={onName} maxLength={40} />
        <RadiusChips radius={radius} onRadius={onRadius} />
        {edit && place ? <KeyValue label="Coordenadas" value={`${place.lat.toFixed(5)}, ${place.lon.toFixed(5)}`} mono /> : null}
        {edit ? <KeyValue label="Distância daqui" value={distance || 'Posição atual indisponível'} /> : null}
        <Button title={edit ? 'Salvar alterações' : 'Adicionar local'} icon="check" onPress={onSubmit} />
        {edit ? <Button title="Remover este local" variant="danger" icon="trash-2" onPress={onRemove} /> : null}
      </View>
    </Sheet>
  );
}

function ConfirmSheet({ sheet, onClose }: { sheet: SheetState; onClose: () => void }) {
  const c = sheet?.kind === 'confirm' ? sheet : null;
  const subject = c?.what === 'wifi' ? 'A rede' : 'O local';
  return (
    <Sheet visible={!!c} onClose={onClose} title="Remover?">
      <View style={styles.sheetBody}>
        <Text style={Type.body}>{`${subject} "${c?.label ?? ''}" deixa de ser confiável. Se for o último, o bloqueio por local será desligado.`}</Text>
        <Button
          title="Sim, remover"
          variant="danger"
          icon="trash-2"
          onPress={async () => {
            onClose();
            await c?.remove();
          }}
        />
        <Button title="Cancelar" variant="outline" onPress={onClose} />
      </View>
    </Sheet>
  );
}

export default function LocationLockScreen({ navigation }: any) {
  const [cfg, setCfg] = useState<LocationLockConfig>(EmptyConfig);
  const [ctx, setCtx] = useState<ContextInfo | null>(null);
  const [radius, setRadius] = useState(200);
  const [sheet, setSheet] = useState<SheetState>(null);
  const [name, setName] = useState('');
  const [typedWifi, setTypedWifi] = useState('');

  const load = useCallback(async () => {
    setCfg(await LocationLockService.config());
    setCtx(await Net.contextInfo().catch(() => null));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const save = async (next: LocationLockConfig, msg?: string) => {
    // Sem nenhum item a regra não faz sentido: desliga junto
    const fixed = next.trustedWifi.length || next.places.length ? next : { ...next, enabled: false };
    setCfg(await LocationLockService.save(fixed));
    audit('settings', 'bloqueio por local alterado');
    if (msg) toast(msg, 'success');
  };

  const ask = async () => {
    if (await requestLocationPermission()) await load();
    else toast('Sem a permissão, o bloqueio por local bloqueia o cofre sempre (por segurança).', 'info');
  };

  const openAddWifi = async () => {
    await load();
    const c = await Net.contextInfo().catch(() => null);
    setCtx(c);
    setTypedWifi(c?.ssid || '');
    setSheet({ kind: 'addWifi' });
  };

  const addWifi = async () => {
    const ssid = typedWifi.trim();
    if (!ssid) return toast('Digite o nome da rede Wi-Fi.', 'info');
    if (ssid.length > 32) return toast('O nome de uma rede Wi-Fi tem no máximo 32 caracteres.', 'info');
    if (cfg.trustedWifi.includes(ssid)) return toast('Essa rede já é confiável.', 'info');
    setSheet(null);
    await save({ ...cfg, trustedWifi: [...cfg.trustedWifi, ssid] }, `Wi-Fi "${ssid}" adicionado`);
  };

  const openAddPlace = async () => {
    const c = await Net.contextInfo().catch(() => null);
    setCtx(c);
    if (!c || typeof c.lat !== 'number' || typeof c.lon !== 'number') {
      return toast('Posição atual indisponível. Ligue a localização e abra um app de mapas uma vez.', 'info');
    }
    setName(`Local ${cfg.places.length + 1}`);
    setSheet({ kind: 'addPlace' });
  };

  const addPlace = async () => {
    if (!ctx || typeof ctx.lat !== 'number' || typeof ctx.lon !== 'number') return;
    const label = name.trim() || `Local ${cfg.places.length + 1}`;
    setSheet(null);
    await save({ ...cfg, places: [...cfg.places, { name: label.slice(0, 40), lat: ctx.lat, lon: ctx.lon, radiusM: radius }] }, `Local "${label}" adicionado`);
  };

  const openPlace = (index: number) => {
    setName(cfg.places[index].name);
    setRadius(cfg.places[index].radiusM);
    setSheet({ kind: 'place', index });
  };

  const savePlace = async (index: number) => {
    const places = cfg.places.map((p, i) => (i === index ? { ...p, name: (name.trim() || p.name).slice(0, 40), radiusM: radius } : p));
    setSheet(null);
    await save({ ...cfg, places }, 'Local atualizado');
  };

  const confirmRemove = (what: 'wifi' | 'place', label: string, remove: () => Promise<void>) => setSheet({ kind: 'confirm', what, label, remove });

  const distanceTo = (p: TrustedPlace): string | null => {
    if (!ctx || typeof ctx.lat !== 'number' || typeof ctx.lon !== 'number') return null;
    const d = distanceM(ctx.lat, ctx.lon, p.lat, p.lon);
    return d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d)} m`;
  };

  const canEnable = cfg.trustedWifi.length > 0 || cfg.places.length > 0;
  const place = sheet?.kind === 'place' ? cfg.places[sheet.index] : null;

  return (
    <Screen title="Bloqueio por local" onBack={() => navigation.goBack()}>
      <Text style={[Type.small, styles.intro]}>
        O cofre só abre nos locais confiáveis e bloqueia na hora quando você sai deles. Vale com o app em uso. O nome de uma rede Wi-Fi pode ser imitado: use como camada extra, não como proteção principal.
      </Text>
      {ctx && !ctx.locationPermission ? (
        <View style={styles.block}>
          <Banner tone="warning" icon="map-pin" title="Precisa da localização" text="O Android só informa o nome do Wi-Fi e a posição com a permissão de localização. Sem ela, a regra bloqueia o cofre." onPress={ask} />
          <View style={styles.gap} />
          <Button title="Permitir localização" icon="map-pin" onPress={ask} />
        </View>
      ) : null}

      <View style={styles.block}>
        <ListCard>
          <ToggleRow
            icon="map-pin"
            title="Bloquear fora dos locais confiáveis"
            subtitle={canEnable ? 'Confere ao abrir, ao voltar para o app e a cada minuto' : 'Adicione um Wi-Fi ou um local primeiro'}
            value={cfg.enabled}
            disabled={!canEnable}
            onChange={v => save({ ...cfg, enabled: v }, v ? 'Bloqueio por local ativado' : 'Bloqueio por local desativado')}
            last
          />
        </ListCard>
      </View>

      <Section title="Redes Wi-Fi confiáveis" style={styles.section}>
        <ListCard>
          {cfg.trustedWifi.map(w => (
            <Row key={w} icon="wifi" title={w} subtitle={ctx?.ssid === w ? 'Conectada agora • toque para ver' : 'Toque para ver os detalhes'} chevron onPress={() => setSheet({ kind: 'wifi', ssid: w })} />
          ))}
          <Row icon="plus" title="Adicionar uma rede Wi-Fi" subtitle={ctx?.ssid ? `Conectado em "${ctx.ssid}"` : 'Nome não lido: dá para digitar'} onPress={openAddWifi} last />
        </ListCard>
      </Section>

      <Section title="Locais confiáveis" style={styles.section}>
        <ListCard>
          {cfg.places.map((p, i) => (
            <Row key={`${p.lat},${p.lon},${i}`} icon="navigation" title={p.name} subtitle={`Raio de ${p.radiusM} m • toque para ver`} chevron onPress={() => openPlace(i)} />
          ))}
          <Row icon="plus" title="Adicionar o local atual" subtitle="Usa a posição de agora com o raio escolhido" onPress={openAddPlace} last />
        </ListCard>
      </Section>
      <View style={styles.end} />

      <WifiSheet sheet={sheet} ctx={ctx} onClose={() => setSheet(null)} onRemove={ssid => confirmRemove('wifi', ssid, () => save({ ...cfg, trustedWifi: cfg.trustedWifi.filter(x => x !== ssid) }, 'Rede removida'))} />
      <AddWifiSheet visible={sheet?.kind === 'addWifi'} ctx={ctx} value={typedWifi} onChange={setTypedWifi} onAsk={ask} onAdd={addWifi} onClose={() => setSheet(null)} />
      <PlaceSheet
        mode={sheet?.kind === 'addPlace' ? 'add' : sheet?.kind === 'place' && place ? 'edit' : null}
        place={place}
        name={name}
        radius={radius}
        distance={place ? distanceTo(place) : null}
        onName={setName}
        onRadius={setRadius}
        onSubmit={() => (sheet?.kind === 'place' ? savePlace(sheet.index) : addPlace())}
        onRemove={() => place && sheet?.kind === 'place' && confirmRemove('place', place.name, () => save({ ...cfg, places: cfg.places.filter((_, j) => j !== sheet.index) }, 'Local removido'))}
        onClose={() => setSheet(null)}
      />
      <ConfirmSheet sheet={sheet} onClose={() => setSheet(null)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  intro: { marginBottom: Spacing.xl, lineHeight: 20 },
  block: { marginBottom: Spacing.xl },
  section: { marginBottom: Spacing.xl },
  gap: { height: Spacing.md },
  end: { height: Spacing.xxl },
  sheetBody: { gap: Spacing.lg, paddingBottom: Spacing.md },
  note: { lineHeight: 19 },
});
