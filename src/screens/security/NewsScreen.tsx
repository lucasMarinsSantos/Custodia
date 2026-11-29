// Dicas e notícias de segurança (US-3.13): dica do dia e avisos por RSS (links abertos só após confirmação)
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Linking, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Banner, Button, Card, EmptyState, Input, ListCard, Loading, Row, Screen, Section, ToggleRow } from '../../components/ui';
import { Colors, Type } from '../../theme';
import { NewsConfig, NewsItem, NewsService, randomTip } from '../../services/NewsService';
import { toast } from '../../services/events';
import { formatDate } from '../../utils';

export default function NewsScreen({ navigation }: any) {
  const [tip, setTip] = useState(randomTip());
  const [cfg, setCfg] = useState<NewsConfig | null>(null);
  const [items, setItems] = useState<NewsItem[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [newUrl, setNewUrl] = useState('');
  const [editing, setEditing] = useState(false);

  const refresh = useCallback(async (c?: NewsConfig) => {
    const conf = c || (await NewsService.config());
    setCfg(conf);
    if (!conf.enabled) return setItems([]);
    setLoading(true);
    const r = await NewsService.fetchAll(conf).catch(() => ({ items: [], errors: ['Sem conexão'] }));
    setItems(r.items);
    setErrors(r.errors);
    setLoading(false);
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh]);

  const open = (it: NewsItem) => {
    if (!it.link) return;
    Alert.alert('Abrir no navegador?', it.link, [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Abrir', onPress: () => Linking.openURL(it.link!).catch(() => toast('Não foi possível abrir.', 'error')) },
    ]);
  };

  const save = async (next: NewsConfig) => {
    const saved = await NewsService.save(next);
    refresh(saved);
  };

  return (
    <Screen title="Dicas e notícias" onBack={() => navigation.goBack()}>
      <Card>
        <Text style={Type.caption}>Dica de segurança</Text>
        <Text style={[Type.body, styles.tip]}>{tip}</Text>
        <TouchableOpacity accessibilityRole="button" onPress={() => setTip(randomTip())}>
          <Text style={styles.link}>Outra dica</Text>
        </TouchableOpacity>
      </Card>

      <Section title="Avisos de segurança (RSS)" right={<TouchableOpacity accessibilityRole="button" onPress={() => setEditing(e => !e)}><Text style={styles.link}>{editing ? 'Fechar' : 'Fontes'}</Text></TouchableOpacity>}>
        {editing && cfg ? (
          <Card>
            <ToggleRow icon="rss" title="Buscar avisos" subtitle="Só quando esta tela está aberta" value={cfg.enabled} onChange={v => save({ ...cfg, enabled: v })} />
            <ListCard>
              {cfg.feeds.map(f => (
                <Row key={f.url} icon="rss" title={f.name} subtitle="Toque para remover" onPress={() => save({ ...cfg, feeds: cfg.feeds.filter(x => x.url !== f.url) })} />
              ))}
            </ListCard>
            <Input label="Novo feed (HTTPS)" value={newUrl} onChangeText={setNewUrl} autoCapitalize="none" keyboardType="url" />
            <Button small title="Adicionar fonte" icon="plus" disabled={!newUrl.trim()} onPress={() => {
              try {
                const url = NewsService.validateUrl(newUrl);
                save({ ...cfg, feeds: [...cfg.feeds, { name: url.replace(/^https:\/\//, '').split('/')[0], url }] });
                setNewUrl('');
              } catch (e: any) {
                toast(e.message, 'error');
              }
            }} />
          </Card>
        ) : null}
        {loading ? <Loading text="Buscando avisos…" /> : null}
        {errors.length ? <Banner tone="info" icon="wifi-off" text={`Algumas fontes não responderam: ${errors.join('; ')}`} /> : null}
        {!loading && cfg && !cfg.enabled ? <Text style={Type.small}>A busca de avisos está desligada.</Text> : null}
        {!loading && cfg?.enabled && !items.length && !errors.length ? <EmptyState icon="rss" title="Nenhum aviso" message="Confira a conexão ou as fontes." /> : null}
        <ListCard>
          {items.slice(0, 60).map((it, i) => (
            <TouchableOpacity key={`${it.feed}${i}`} onPress={() => open(it)} accessibilityRole="link" style={styles.item}>
              <Text style={Type.bodyStrong}>{it.title}</Text>
              {it.summary ? <Text style={Type.small} numberOfLines={3}>{it.summary}</Text> : null}
              <Text style={Type.caption}>
                {it.feed}
                {it.date ? ` • ${formatDate(it.date)}` : ''}
              </Text>
            </TouchableOpacity>
          ))}
        </ListCard>
      </Section>
      <View style={styles.gap} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  tip: { marginVertical: 8 },
  link: { color: Colors.primary, fontWeight: '700' },
  item: { padding: 14, gap: 4, borderBottomWidth: 1, borderBottomColor: Colors.divider },
  gap: { height: 12 },
});
