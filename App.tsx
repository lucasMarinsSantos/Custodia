// Custódia: gerenciador de senhas para Android
import React from 'react';
import { Linking, StatusBar, StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import AppNavigator from './src/navigation/AppNavigator';
import { AppStateProvider } from './src/context/AppState';
import { ClipboardIndicator, ToastHost } from './src/components/widgets';
import { AppController } from './src/services/AppController';
import { SessionService } from './src/services/SessionService';
import { DeepLinkService } from './src/services/DeepLinkService';
import { ErrorBoundary } from './src/components/ErrorBoundary';
import { PrivacyCover } from './src/components/PrivacyCover';

AppController.init();

// Links custodia://receber (F-05): só guardam o pedido; a tela de recebimento exige o cofre desbloqueado
Linking.getInitialURL?.()
  .then(url => url && DeepLinkService.handle(url))
  .catch(() => {});
Linking.addEventListener?.('url', ({ url }) => DeepLinkService.handle(url));

const App: React.FC = () => {
  return (
    <GestureHandlerRootView style={styles.flex}>
      <SafeAreaProvider>
        <StatusBar barStyle="dark-content" />
        <AppStateProvider>
          <View style={styles.flex} onTouchStart={() => SessionService.activity()}>
            <ErrorBoundary>
              <AppNavigator />
            </ErrorBoundary>
            <ClipboardIndicator />
            <ToastHost />
            <PrivacyCover />
          </View>
        </AppStateProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
};

const styles = StyleSheet.create({ flex: { flex: 1 } });

export default App;
