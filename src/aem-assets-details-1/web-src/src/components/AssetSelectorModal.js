/*
 * <license header>
 */

import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { attach } from '@adobe/uix-guest';
import {
  Provider,
  defaultTheme,
  View,
  Button,
  Flex,
  Text,
} from '@adobe/react-spectrum';
import { extensionId } from './Constants';
import { normalizeAssetId } from '../utils';

const MODAL_OPEN_KEY = 'aempsdtemplates_modal_open';
const ASSET_RESULT_PREFIX = 'aempsdtemplates_asset_';

/** Root/path for Asset Selector per field (opens to this folder). */
const ASSET_FOLDERS = {
  hero: '/content/dam/Josh PSD Templates/Heros',
  background: '/content/dam/Josh PSD Templates/Backgrounds',
  logo: '/content/dam/Josh PSD Templates/Logos',
};

function AssetSelectorModal() {
  const [searchParams] = useSearchParams();
  const field = searchParams.get('field') || 'hero';
  const [guestConnection, setGuestConnection] = useState(null);
  const [colorScheme, setColorScheme] = useState('light');
  const [imsOrg, setImsOrg] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [repositoryId, setRepositoryId] = useState('');
  const [currentSelection, setCurrentSelection] = useState([]);
  const [isReady, setIsReady] = useState(false);
  const selectorContainerRef = useRef(null);

  const title = field === 'hero' ? 'Hero asset' : field === 'background' ? 'Background asset' : 'Logo asset';

  useEffect(() => {
    let cancelled = false;

    async function init() {
      try {
        const connection = await attach({ id: extensionId });
        if (cancelled) return;
        setGuestConnection(connection);

        const { colorScheme: scheme } = await connection.host.theme.getThemeInfo();
        if (!cancelled) setColorScheme(scheme);

        try {
          const aemHost = await connection.host.discovery.getAemHost();
          if (!cancelled && aemHost) setRepositoryId(new URL(aemHost).hostname);
        } catch (_) {}

        const imsInfo = await connection.host.auth.getIMSInfo();
        if (!cancelled && imsInfo) {
          if (imsInfo.accessToken) setAccessToken(imsInfo.accessToken);
          if (imsInfo.imsOrg) setImsOrg(imsInfo.imsOrg);
        }
        if (!cancelled) {
          try {
            const key = await connection.host.auth.getApiKey();
            if (key) setApiKey(key);
          } catch (_) {}
        }
        if (!cancelled) setIsReady(true);
      } catch (e) {
        if (!cancelled) setIsReady(true);
      }
    }

    sessionStorage.setItem(MODAL_OPEN_KEY, field);
    init();
    return () => {
      cancelled = true;
      sessionStorage.removeItem(MODAL_OPEN_KEY);
    };
  }, [field]);

  useEffect(() => {
    if (!isReady || !selectorContainerRef.current || !imsOrg || !accessToken || !apiKey) return;
    const PureJSSelectors = window.PureJSSelectors;
    if (!PureJSSelectors?.renderAssetSelector) return;

    const handleAssetSelection = (assets) => {
      setCurrentSelection(assets && assets.length ? assets : []);
    };

    // rail: true = left rail view; noWrap: true = render in side panel. In rail view,
    // handleSelection and onClose are not invoked — we use handleAssetSelection + our Choose/Close buttons.
    const folderPath = ASSET_FOLDERS[field];
    const props = {
      imsOrg,
      imsToken: accessToken,
      apiKey,
      selectionType: 'single',
      rail: true,
      noWrap: true,
      path: folderPath,
      rootPath: folderPath,
      handleSelection: () => {},
      handleAssetSelection,
      onClose: () => {},
      onRepoSelection: () => {},
    };
    if (repositoryId) props.repositoryId = repositoryId;

    PureJSSelectors.renderAssetSelector(selectorContainerRef.current, props);

    return () => {
      if (selectorContainerRef.current) selectorContainerRef.current.innerHTML = '';
    };
  }, [isReady, imsOrg, accessToken, apiKey, repositoryId]);

  function closeModal(selectedId) {
    sessionStorage.removeItem(MODAL_OPEN_KEY);
    if (selectedId != null) sessionStorage.setItem(`${ASSET_RESULT_PREFIX}${field}`, selectedId);
    if (guestConnection?.host?.modal?.closeDialog) guestConnection.host.modal.closeDialog();
  }

  function handleChoose() {
    const asset = currentSelection && currentSelection[0];
    const rawId = asset?.id ?? asset?.urn ?? asset?.assetId ?? '';
    const normalized = normalizeAssetId(rawId);
    closeModal(normalized);
  }

  function handleClose() {
    closeModal();
  }

  if (!isReady) {
    return (
      <Provider theme={defaultTheme} colorScheme={colorScheme}>
        <View padding="size-200"><Text>Loading…</Text></View>
      </Provider>
    );
  }

  return (
    <Provider theme={defaultTheme} colorScheme={colorScheme}>
      <View padding="size-0" height="100vh" width="100%">
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
          <div style={{ flex: '0 0 auto', padding: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: 'var(--spectrum-global-color-gray-50, #fff)' }}>
            <Text UNSAFE_style={{ fontWeight: 600 }}>{title}</Text>
            <Flex gap="size-100">
              <Button onPress={handleChoose} variant="cta" isDisabled={!currentSelection?.length}>Choose</Button>
              <Button onPress={handleClose} variant="secondary">Close</Button>
            </Flex>
          </div>
          <div
            ref={selectorContainerRef}
            style={{ flex: 1, minHeight: 0 }}
            data-asset-selector-container
          />
        </div>
      </View>
    </Provider>
  );
}

export default AssetSelectorModal;
