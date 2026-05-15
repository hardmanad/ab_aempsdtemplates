/*
 * <license header>
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  attach
} from '@adobe/uix-guest';
import {
  Provider,
  defaultTheme,
  View,
  Form,
  TextField,
  Button,
  Flex,
  Text,
  ProgressCircle,
} from '@adobe/react-spectrum';
import { extensionId } from './Constants';
import actionWebInvoke, { normalizeAssetId, destinationPathWithoutDam } from '../utils';

const CHECK_GROUP_ACTION_URL = 'https://27200-aempsdtemplates-stage.adobeioruntime.net/api/v1/web/aempsdtemplates/check-group';

const SUBMIT_URL = 'https://hook.fusion.adobe.com/pvnwf5siujmtfo8n9qtcdum0abbn7ral';

/** Root/path for Asset Selector per field (opens to this folder). */
const ASSET_FOLDERS = {
  hero: '/content/dam/Josh PSD Templates/Heros',
  background: '/content/dam/Josh PSD Templates/Backgrounds',
  logo: '/content/dam/Josh PSD Templates/Logos',
};

/** Default output destination path; used as placeholder and when user does not enter a custom value. */
const DEFAULT_OUTPUT_DESTINATION = '/Josh PSD Templates/Outputs';

/** Pick a display name from an asset item (name/title/path basename). */
function getAssetDisplayName(asset) {
  if (!asset) return '';
  return asset.name ?? asset.title ?? asset['dc:title'] ?? asset['repo:name']
    ?? (typeof asset.path === 'string' && asset.path ? asset.path.replace(/.*\//, '') : '')
    ?? '';
}

/** Returns true only if metadata has xmp:TemplateUse === "psd_template". */
function isPsdTemplateFromMetadata(metadata) {
  if (!metadata || typeof metadata !== 'object') return false;
  const templateUse = metadata['xmp:TemplateUse'];
  return templateUse === 'psd_template';
}

const GROUP_CACHE_KEY = 'aempsdtemplates_group_check';
const GROUP_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

function getCachedGroupCheck() {
  try {
    const raw = localStorage.getItem(GROUP_CACHE_KEY);
    if (!raw) return null;
    const cached = JSON.parse(raw);
    if (Date.now() - cached.cachedAt > GROUP_CACHE_TTL_MS) {
      localStorage.removeItem(GROUP_CACHE_KEY);
      return null;
    }
    return cached;
  } catch {
    return null;
  }
}

function setCachedGroupCheck(result) {
  try {
    localStorage.setItem(GROUP_CACHE_KEY, JSON.stringify({ ...result, cachedAt: Date.now() }));
  } catch {}
}

function formatRetryAfter(seconds) {
  if (seconds > 3600) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.ceil((seconds % 3600) / 60);
    const hourStr = `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
    if (minutes === 0) return hourStr;
    return `${hourStr} ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  }
  if (seconds > 60) return `${Math.ceil(seconds / 60)} minutes`;
  return `${seconds} seconds`;
}

function Panel() {
  const [guestConnection, setGuestConnection] = useState(null);
  const [colorScheme, setColorScheme] = useState('light');
  const [heroAsset, setHeroAsset] = useState('');
  const [backgroundAsset, setBackgroundAsset] = useState('');
  const [logoAsset, setLogoAsset] = useState('');
  const [heroAssetName, setHeroAssetName] = useState('');
  const [backgroundAssetName, setBackgroundAssetName] = useState('');
  const [logoAssetName, setLogoAssetName] = useState('');
  const [outputFileName, setOutputFileName] = useState('');
  const [outputDestination, setOutputDestination] = useState('');
  const [assetId, setAssetId] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [imsOrg, setImsOrg] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [repositoryId, setRepositoryId] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [hasAccess, setHasAccess] = useState(null);
  const [retryAfter, setRetryAfter] = useState(null);
  const [isPsdTemplate, setIsPsdTemplate] = useState(null);
  const [selectorOpenFor, setSelectorOpenFor] = useState(null);
  const [selectorCurrentSelection, setSelectorCurrentSelection] = useState([]);
  const selectorContainerRef = useRef(null);
  const [submittedSummary, setSubmittedSummary] = useState(null);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      try {
        const connection = await attach({ id: extensionId });
        if (cancelled) return;
        setGuestConnection(connection);

        const { colorScheme: scheme } = await connection.host.theme.getThemeInfo();
        if (!cancelled) setColorScheme(scheme);

        const { id, path } = await connection.host.details.getCurrentResourceInfo();
        const rawAssetId = id || path || '';
        if (!cancelled) setAssetId(normalizeAssetId(rawAssetId));

        let aemHost = null;
        try {
          aemHost = await connection.host.discovery.getAemHost();
          if (!cancelled && aemHost) {
            const hostname = new URL(aemHost).hostname;
            setRepositoryId(hostname);
          }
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

        // Group access check — use cached result if available, otherwise call UMAPI
        if (!cancelled && imsInfo?.accessToken) {
          const cached = getCachedGroupCheck();
          if (cached) {
            console.log('[aempsdtemplates] UMAPI group check (cached):', cached);
            if (!cancelled) setHasAccess(cached.hasAccess === true);
          } else {
            try {
              const result = await actionWebInvoke(
                CHECK_GROUP_ACTION_URL,
                {},
                { userToken: imsInfo.accessToken }
              );
              console.log('[aempsdtemplates] UMAPI group check result:', result);
              if (!cancelled) {
                if (result?.rateLimited === true) {
                  setRetryAfter(result.retryAfter ?? 60);
                  setHasAccess(false);
                } else {
                  setCachedGroupCheck(result);
                  setHasAccess(result?.hasAccess === true);
                }
              }
            } catch (err) {
              console.log('[aempsdtemplates] UMAPI group check error:', err);
              if (!cancelled) setHasAccess(false);
            }
          }
        } else {
          if (!cancelled) setHasAccess(false);
        }

        // PSD template check: POST to Fusion webhook; response is either [{ response: "<JSON string>" }] or direct { "urn:aaid:aem:...": { "xmp:TemplateUse": "psd_template", ... } }
        if (!cancelled && imsInfo?.accessToken && rawAssetId) {
          try {
            const metadataRes = await fetch('https://hook.fusion.adobe.com/j71k5vo6a5oe8f791pypwdo3wi655vkl', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${imsInfo.accessToken}`,
              },
              body: JSON.stringify({ assetID: rawAssetId }),
            });
            if (metadataRes.ok) {
              const data = await metadataRes.json();
              let metadata = null;
              if (Array.isArray(data) && data[0]) {
                const responsePayload = data[0].response;
                const inner = typeof responsePayload === 'string' ? JSON.parse(responsePayload) : responsePayload;
                metadata = (inner && typeof inner === 'object') ? (inner[rawAssetId] ?? Object.values(inner)[0]) : null;
              } else if (data && typeof data === 'object' && !Array.isArray(data)) {
                metadata = data[rawAssetId] ?? Object.values(data)[0];
              }
              if (!cancelled) setIsPsdTemplate(metadata ? isPsdTemplateFromMetadata(metadata) : false);
            } else {
              if (!cancelled) setIsPsdTemplate(false);
            }
          } catch (_) {
            if (!cancelled) setIsPsdTemplate(false);
          }
        } else {
          if (!cancelled) setIsPsdTemplate(false);
        }
        } catch (e) {
        // Connection or host APIs failed; panel will show form with empty hidden fields
        if (!cancelled) setIsPsdTemplate(false);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }

    init();
    return () => { cancelled = true; };
  }, []);

  function closeSelectorOverlay() {
    if (selectorContainerRef.current) selectorContainerRef.current.innerHTML = '';
    setSelectorOpenFor(null);
    setSelectorCurrentSelection([]);
  }

  function applySelectionAndClose() {
    const assets = selectorCurrentSelection;
    const field = selectorOpenFor;
    if (!assets?.length || !field) return;
    const asset = assets[0];
    const rawId = asset?.id ?? asset?.urn ?? asset?.assetId ?? '';
    const normalized = normalizeAssetId(rawId);
    const displayName = getAssetDisplayName(asset);
    if (field === 'hero') {
      setHeroAsset(normalized);
      setHeroAssetName(displayName);
    } else if (field === 'background') {
      setBackgroundAsset(normalized);
      setBackgroundAssetName(displayName);
    } else if (field === 'logo') {
      setLogoAsset(normalized);
      setLogoAssetName(displayName);
    }
    closeSelectorOverlay();
  }

  useEffect(() => {
    if (!selectorOpenFor || !selectorContainerRef.current || !imsOrg || !accessToken || !apiKey) return;
    const PureJSSelectors = window.PureJSSelectors;
    if (!PureJSSelectors?.renderAssetSelector) return;

    const field = selectorOpenFor;
    const handleSelection = (assets) => {
      const asset = assets && assets[0];
      const rawId = asset?.id ?? asset?.urn ?? asset?.assetId ?? '';
      const normalized = normalizeAssetId(rawId);
      const displayName = getAssetDisplayName(asset);
      if (field === 'hero') {
        setHeroAsset(normalized);
        setHeroAssetName(displayName);
      } else if (field === 'background') {
        setBackgroundAsset(normalized);
        setBackgroundAssetName(displayName);
      } else if (field === 'logo') {
        setLogoAsset(normalized);
        setLogoAssetName(displayName);
      }
      closeSelectorOverlay();
    };

    const onClose = () => closeSelectorOverlay();
    const handleAssetSelection = (assets) => {
      setSelectorCurrentSelection(assets && assets.length ? assets : []);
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
      handleSelection,
      handleAssetSelection,
      onClose,
      onRepoSelection: () => {},
    };
    if (repositoryId) props.repositoryId = repositoryId;

    const container = selectorContainerRef.current;
    const timer = setTimeout(() => {
      PureJSSelectors.renderAssetSelector(container, props);
    }, 100);

    return () => {
      clearTimeout(timer);
      if (selectorContainerRef.current) selectorContainerRef.current.innerHTML = '';
    };
  }, [selectorOpenFor, imsOrg, accessToken, apiKey, repositoryId]);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!guestConnection) return;
    setIsSubmitting(true);
    try {
      const destinationFolder = outputDestination.trim() || DEFAULT_OUTPUT_DESTINATION;
      const payload = {
        targetName: outputFileName,
        destinationFolder: destinationPathWithoutDam(destinationFolder),
        psdTemplateUUID: assetId,
        accessToken,
        images: {
          backgroundImageUUID: backgroundAsset,
          heroImageUUID: heroAsset,
          logoImageUUID: logoAsset,
        },
      };
      const res = await fetch(SUBMIT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        guestConnection.host.toast.display({ variant: 'positive', message: 'Template Rendition Submitted' });
        const destinationDisplay = outputDestination.trim() || DEFAULT_OUTPUT_DESTINATION;
        setSubmittedSummary({
          heroAssetName: heroAssetName || heroAsset || '—',
          backgroundAssetName: backgroundAssetName || backgroundAsset || '—',
          logoAssetName: logoAssetName || logoAsset || '—',
          outputDestination: destinationDisplay,
          outputFileName: outputFileName || '—',
        });
      } else {
        guestConnection.host.toast.display({ variant: 'negative', message: `Submit failed (${res.status}).` });
      }
    } catch (err) {
      guestConnection.host.toast.display({ variant: 'negative', message: 'Submit failed.' });
    } finally {
      setIsSubmitting(false);
    }
  }

  function handleSubmitAnother() {
    setSubmittedSummary(null);
    setHeroAsset('');
    setBackgroundAsset('');
    setLogoAsset('');
    setHeroAssetName('');
    setBackgroundAssetName('');
    setLogoAssetName('');
    setOutputFileName('');
    setOutputDestination('');
    setSelectorOpenFor(null);
    setSelectorCurrentSelection([]);
    if (selectorContainerRef.current) selectorContainerRef.current.innerHTML = '';
  }

  if (isLoading || hasAccess === null || isPsdTemplate === null) {
    return (
      <Provider theme={defaultTheme} colorScheme={colorScheme}>
        <View padding="size-200" alignItems="center" justifyContent="center" minHeight="size-2000">
          <ProgressCircle aria-label="Checking asset…" isIndeterminate size="L" />
        </View>
      </Provider>
    );
  }

  if (retryAfter !== null) {
    return (
      <Provider theme={defaultTheme} colorScheme={colorScheme}>
        <View padding="size-200">
          <Text>The User Management API request was rate limited. Please refresh the page and try again in {formatRetryAfter(retryAfter)}.</Text>
        </View>
      </Provider>
    );
  }

  if (hasAccess === false) {
    return (
      <Provider theme={defaultTheme} colorScheme={colorScheme}>
        <View padding="size-200">
          <Text>You do not have access to this extension. Please contact your administrator to be added to the PSD_Templates group.</Text>
        </View>
      </Provider>
    );
  }

  if (isPsdTemplate === false) {
    return (
      <Provider theme={defaultTheme} colorScheme={colorScheme}>
        <View padding="size-200">
          <Text>Current Asset is not a PSD Template</Text>
        </View>
      </Provider>
    );
  }

  if (submittedSummary) {
    const s = submittedSummary;
    return (
      <Provider theme={defaultTheme} colorScheme={colorScheme}>
        <View padding="size-200">
          <View maxWidth="size-3600">
            <View marginBottom="size-150">
              <Text UNSAFE_style={{ display: 'block', marginBottom: 4, fontWeight: 600 }}>Hero asset</Text>
              <Text marginTop="size-50">{s.heroAssetName}</Text>
            </View>
            <View marginBottom="size-150">
              <Text UNSAFE_style={{ display: 'block', marginBottom: 4, fontWeight: 600 }}>Background asset</Text>
              <Text marginTop="size-50">{s.backgroundAssetName}</Text>
            </View>
            <View marginBottom="size-150">
              <Text UNSAFE_style={{ display: 'block', marginBottom: 4, fontWeight: 600 }}>Logo asset</Text>
              <Text marginTop="size-50">{s.logoAssetName}</Text>
            </View>
            <View marginBottom="size-150">
              <Text UNSAFE_style={{ display: 'block', marginBottom: 4, fontWeight: 600 }}>Output Destination</Text>
              <Text marginTop="size-50">{s.outputDestination}</Text>
            </View>
            <View marginBottom="size-200">
              <Text UNSAFE_style={{ display: 'block', marginBottom: 4, fontWeight: 600 }}>Output File Name</Text>
              <Text marginTop="size-50">{s.outputFileName}</Text>
            </View>
            <Flex justifyContent="end" marginTop="size-200">
              <Button onPress={handleSubmitAnother} variant="cta">Submit Another Template</Button>
            </Flex>
          </View>
        </View>
      </Provider>
    );
  }

  return (
    <Provider theme={defaultTheme} colorScheme={colorScheme}>
      <View padding="size-200">
        <Form onSubmit={handleSubmit} maxWidth="size-3600">
          <View marginBottom="size-150">
            <Text UNSAFE_style={{ display: 'block', marginBottom: 4, fontWeight: 600 }}>Hero asset</Text>
            <Flex gap="size-100" alignItems="center" marginTop="size-50">
              <Button onPress={() => { setSelectorCurrentSelection([]); setSelectorOpenFor('hero'); }} variant="secondary">Select</Button>
              <Text>{heroAssetName || heroAsset || 'No asset selected'}</Text>
            </Flex>
          </View>
          <View marginBottom="size-150">
            <Text UNSAFE_style={{ display: 'block', marginBottom: 4, fontWeight: 600 }}>Background asset</Text>
            <Flex gap="size-100" alignItems="center" marginTop="size-50">
              <Button onPress={() => { setSelectorCurrentSelection([]); setSelectorOpenFor('background'); }} variant="secondary">Select</Button>
              <Text>{backgroundAssetName || backgroundAsset || 'No asset selected'}</Text>
            </Flex>
          </View>
          <View marginBottom="size-150">
            <Text UNSAFE_style={{ display: 'block', marginBottom: 4, fontWeight: 600 }}>Logo asset</Text>
            <Flex gap="size-100" alignItems="center" marginTop="size-50">
              <Button onPress={() => { setSelectorCurrentSelection([]); setSelectorOpenFor('logo'); }} variant="secondary">Select</Button>
              <Text>{logoAssetName || logoAsset || 'No asset selected'}</Text>
            </Flex>
          </View>
          <View marginBottom="size-150">
            <Text UNSAFE_style={{ display: 'block', marginBottom: 4, fontWeight: 600 }}>Output Destination</Text>
            <TextField
              aria-label="Output Destination"
              value={outputDestination}
              onChange={setOutputDestination}
              description={`Default: ${DEFAULT_OUTPUT_DESTINATION}`}
              width="100%"
              marginTop="size-50"
            />
          </View>
          <View marginBottom="size-200">
            <Text UNSAFE_style={{ display: 'block', marginBottom: 4, fontWeight: 600 }}>Output File Name</Text>
            <TextField
              aria-label="Output File Name"
              value={outputFileName}
              onChange={setOutputFileName}
              width="100%"
              marginTop="size-50"
            />
          </View>
          <Flex justifyContent="end" marginTop="size-200">
            <Button type="submit" variant="cta" isDisabled={isSubmitting}>
              {isSubmitting ? 'Submitting…' : 'Submit'}
            </Button>
          </Flex>
        </Form>
        {selectorOpenFor && (
          <div
            style={{
              position: 'fixed',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              zIndex: 10000,
              backgroundColor: 'rgba(0,0,0,0.5)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'stretch',
            }}
          >
            <div style={{ flex: '0 0 auto', padding: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: 'var(--spectrum-global-color-gray-50, #fff)' }}>
              <Text UNSAFE_style={{ fontWeight: 600 }}>
                {selectorOpenFor === 'hero' && 'Hero asset'}
                {selectorOpenFor === 'background' && 'Background asset'}
                {selectorOpenFor === 'logo' && 'Logo asset'}
              </Text>
              <Flex gap="size-100">
                <Button onPress={applySelectionAndClose} variant="cta" isDisabled={!selectorCurrentSelection?.length}>Choose</Button>
                <Button onPress={closeSelectorOverlay} variant="secondary">Close</Button>
              </Flex>
            </div>
            <div
              ref={selectorContainerRef}
              style={{
                flex: 1,
                minHeight: 400,
                backgroundColor: 'var(--spectrum-global-color-gray-50, #fff)',
              }}
              data-asset-selector-container
            />
          </div>
        )}
      </View>
    </Provider>
  );
}

export default Panel;
