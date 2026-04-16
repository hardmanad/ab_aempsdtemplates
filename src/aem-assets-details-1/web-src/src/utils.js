/*
* <license header>
*/

/* global fetch */

/**
 *
 * Invokes a web action
 *
 * @param  {string} actionUrl
 * @param {object} headers
 * @param  {object} params
 *
 * @returns {Promise<string|object>} the response
 *
 */

async function actionWebInvoke (actionUrl, headers = {}, params = {}, options = { method: 'POST' }) {  
  const actionHeaders = {
    'Content-Type': 'application/json',
    ...headers
  }

  const fetchConfig = {
    headers: actionHeaders
  }

  if (window.location.hostname === 'localhost') {
    actionHeaders['x-ow-extra-logging'] = 'on'
  }

  fetchConfig.method = options.method.toUpperCase()

  if (fetchConfig.method === 'GET') {
    actionUrl = new URL(actionUrl)
    Object.keys(params).forEach(key => actionUrl.searchParams.append(key, params[key]))
  } else if (fetchConfig.method === 'POST') {
    fetchConfig.body = JSON.stringify(params)
  }
  
  const response = await fetch(actionUrl, fetchConfig)

  let content = await response.text()
  
  if (!response.ok) {
    return JSON.parse(content)
  }
  try {
    content = JSON.parse(content)
  } catch (e) {
    // response is not json
  }
  return content
}

const ASSET_ID_PREFIX = 'urn:aaid:aem:';

export function normalizeAssetId (idOrPath) {
  if (!idOrPath || typeof idOrPath !== 'string') return '';
  return idOrPath.startsWith(ASSET_ID_PREFIX)
    ? idOrPath.slice(ASSET_ID_PREFIX.length)
    : idOrPath;
}

/** Remove leading /content/dam from a repository path for submission. */
export function destinationPathWithoutDam(path) {
  if (!path || typeof path !== 'string') return '';
  const trimmed = path.trim();
  if (trimmed === '/content/dam') return '/';
  if (trimmed.startsWith('/content/dam/')) return trimmed.slice('/content/dam'.length);
  return trimmed;
}

export default actionWebInvoke
